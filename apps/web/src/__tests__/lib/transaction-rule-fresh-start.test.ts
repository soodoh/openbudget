import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode, BudgetRole } from "@/lib/contracts/common";
import { BACKUP_FORMAT_VERSION } from "@/lib/contracts/export";
import type { CreateTransactionRuleInput } from "@/lib/contracts/transaction-rules";
import { MigrationImportService } from "@/lib/migration/migration-import-service";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { ExportService } from "@/lib/services/export-service";
import { PayeeService } from "@/lib/services/payee-service";
import { TagService } from "@/lib/services/tag-service";
import { TransactionRuleApplyService } from "@/lib/services/transaction-rule-apply-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { ruleMatchesFilter } from "@/lib/transaction-rule-summary";
import { createTestDb } from "../test-utils";

/**
 * Fresh Start carries Transaction Rules into the new Budget, built around the
 * worked example: a Zero-Based Budget with a Chase Visa credit card (and so a
 * "Chase Visa" Credit Card Payment Category) and three rules:
 *   (a) IF Original Statement contains "NETFLIX" THEN set Payee Netflix
 *   (b) IF Account is Chase Visa THEN set Category "Chase Visa"
 *   (c) Auto-Split 50% Groceries / 50% "Chase Visa"
 */
describe("Fresh Start Transaction Rules", () => {
	let db: ReturnType<typeof createTestDb>;
	let budgets: BudgetService;
	let rules: TransactionRuleService;
	let sourceId: string;
	let chaseVisaId: string;
	let chaseVisaCategoryId: string;
	let groceriesId: string;
	let netflixId: string;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		budgets = new BudgetService(db);
		rules = new TransactionRuleService(db);
		sourceId = budgets.create("owner", {
			name: "Household",
			mode: "zero_based",
		}).id;
		chaseVisaId = new AccountService(db).create(
			sourceId,
			{ name: "Chase Visa", type: "credit_card" },
			"owner",
		).id;
		chaseVisaCategoryId = categoryNamed(sourceId, "Chase Visa");
		const categories = new CategoryService(db);
		const group = categories.createGroup(sourceId, { name: "Everyday" });
		groceriesId = categories.createCategory(sourceId, group.id, {
			name: "Groceries",
		}).id;
		netflixId = new PayeeService(db).create(
			sourceId,
			{ name: "Netflix" },
			"owner",
		).id;
	});

	function categoryNamed(budgetId: string, name: string): string {
		const row = db
			.select({ id: schema.category.id })
			.from(schema.category)
			.innerJoin(
				schema.categoryGroup,
				eq(schema.category.groupId, schema.categoryGroup.id),
			)
			.where(
				and(
					eq(schema.categoryGroup.budgetId, budgetId),
					eq(schema.category.name, name),
				),
			)
			.get();
		if (!row) throw new Error(`No Category ${name}`);
		return row.id;
	}

	function addRule(
		name: string,
		input: Omit<CreateTransactionRuleInput, "name">,
	) {
		return rules.create(sourceId, { name, ...input }, "owner");
	}

	function addWorkedExampleRules() {
		addRule("Netflix", {
			conditions: [
				{ field: "originalStatement", operator: "contains", value: "NETFLIX" },
			],
			actions: { setPayeeId: netflixId },
		});
		addRule("Card payments", {
			conditions: [
				{ field: "account", operator: "is", accountIds: [chaseVisaId] },
			],
			actions: {
				classification: {
					type: "setCategory",
					categoryId: chaseVisaCategoryId,
				},
			},
		});
		addRule("Split groceries", {
			conditions: [
				{ field: "originalStatement", operator: "contains", value: "COSTCO" },
			],
			actions: {
				classification: {
					type: "autoSplit",
					mode: "percent",
					lines: [
						{
							categoryId: groceriesId,
							share: { type: "percent", basisPoints: 5000 },
						},
						{
							categoryId: chaseVisaCategoryId,
							share: { type: "percent", basisPoints: 5000 },
						},
					],
				},
			},
		});
	}

	function freshStart(mode: BudgetMode, resetMemberAttribution?: boolean) {
		return budgets.freshStart("owner", sourceId, {
			name: "Next year",
			month: "2027-01",
			mode,
			resetMemberAttribution,
		}).id;
	}

	/** Every row id of the source Budget a cloned rule could have kept. */
	function sourceRowIds(): string[] {
		return [
			...new AccountService(db).list(sourceId).map(({ id }) => id),
			...new PayeeService(db).list(sourceId).map(({ id }) => id),
			...new TagService(db).list(sourceId).map(({ id }) => id),
			...db
				.select({ id: schema.category.id })
				.from(schema.category)
				.innerJoin(
					schema.categoryGroup,
					eq(schema.category.groupId, schema.categoryGroup.id),
				)
				.where(eq(schema.categoryGroup.budgetId, sourceId))
				.all()
				.map(({ id }) => id),
		];
	}

	function expectNoSourceIds(cloned: readonly object[]) {
		const serialized = JSON.stringify(cloned);
		for (const id of sourceRowIds()) expect(serialized).not.toContain(id);
	}

	it("clones the worked example into Forecast Mode, disabling the rules that lost the Credit Card Payment Category", () => {
		addWorkedExampleRules();

		const targetId = freshStart("forecast");

		const cloned = rules.list(targetId);
		expect(cloned.map((rule) => rule.name)).toEqual([
			"Netflix",
			"Card payments",
			"Split groceries",
		]);
		const [netflix, cardPayments, split] = cloned;
		const [newNetflix] = new PayeeService(db)
			.list(targetId)
			.filter((payee) => payee.name === "Netflix");
		expect(netflix).toMatchObject({
			enabled: true,
			hasWarning: false,
			warningMessage: null,
			actions: { setPayeeId: newNetflix.id },
		});
		for (const broken of [cardPayments, split]) {
			expect(broken.enabled).toBe(false);
			expect(broken.hasWarning).toBe(true);
			expect(broken.warningMessage).toBe(
				'Not carried over by Fresh Start: Category "Chase Visa".',
			);
		}
		expect(cardPayments.actions.classification).toEqual({ type: "unchanged" });
		expect(split.actions.classification).toMatchObject({
			type: "autoSplit",
			lines: [
				{ categoryId: categoryNamed(targetId, "Groceries") },
				{ categoryId: "" },
			],
		});
		expectNoSourceIds(cloned);
		expect(
			cloned
				.filter((rule) => ruleMatchesFilter(rule, "needs_attention"))
				.map((rule) => rule.name),
		).toEqual(["Card payments", "Split groceries"]);
	});

	it("clones every rule enabled and unwarned within the same Budget Mode, remapping each reference to the new Budget", () => {
		const accounts = new AccountService(db);
		const checkingId = accounts.create(
			sourceId,
			{ name: "Checking", type: "checking" },
			"owner",
		).id;
		const savingsId = accounts.create(
			sourceId,
			{ name: "Savings", type: "savings" },
			"owner",
		).id;
		const tags = new TagService(db);
		const travelId = tags.create(sourceId, { name: "Travel" }, "owner").id;
		const sharedId = tags.create(sourceId, { name: "Shared" }, "owner").id;
		addWorkedExampleRules();
		addRule("Transfers", {
			conditions: [
				{ field: "payee", operator: "is", payeeIds: [netflixId] },
				{ field: "account", operator: "is_not", accountIds: [checkingId] },
				{ field: "category", operator: "is", categoryIds: [groceriesId] },
				{ field: "tags", operator: "has_any", tagIds: [travelId] },
			],
			actions: {
				classification: {
					type: "convertToTransfer",
					targetAccountId: savingsId,
				},
				addTagIds: [travelId],
				removeTagIds: [sharedId],
				setReviewStatus: { status: "needs_review", reviewerId: "owner" },
			},
		});
		addRule("Split with tags", {
			conditions: [{ field: "memo", operator: "contains", value: "dinner" }],
			actions: {
				classification: {
					type: "autoSplit",
					mode: "percent",
					lines: [
						{
							categoryId: groceriesId,
							payeeId: netflixId,
							tagIds: [sharedId],
							share: { type: "percent", basisPoints: 6000 },
						},
						{
							categoryId: chaseVisaCategoryId,
							share: { type: "percent", basisPoints: 4000 },
						},
					],
				},
			},
		});
		const paused = addRule("Paused gate", {
			conditions: [{ field: "memo", operator: "is_empty" }],
			actions: { setHidden: true },
		});
		rules.update(
			sourceId,
			paused.id,
			{ enabled: false, stopProcessing: true },
			"owner",
		);

		const targetId = freshStart("zero_based");

		const cloned = rules.list(targetId);
		expect(cloned.map((rule) => rule.name)).toEqual([
			"Netflix",
			"Card payments",
			"Split groceries",
			"Transfers",
			"Split with tags",
			"Paused gate",
		]);
		expect(
			cloned.map((rule) => [
				rule.enabled,
				rule.stopProcessing,
				rule.hasWarning,
			]),
		).toEqual([
			[true, false, false],
			[true, false, false],
			[true, false, false],
			[true, false, false],
			[true, false, false],
			[false, true, false],
		]);
		const payeeId = (name: string) =>
			new PayeeService(db).list(targetId).find((p) => p.name === name)?.id;
		const tagId = (name: string) =>
			new TagService(db).list(targetId).find((t) => t.name === name)?.id;
		const accountId = (name: string) =>
			new AccountService(db).list(targetId).find((a) => a.name === name)?.id;
		const transfers = cloned[3];
		expect(transfers.conditions).toEqual([
			{
				field: "payee",
				enabled: true,
				operator: "is",
				payeeIds: [payeeId("Netflix")],
			},
			{
				field: "account",
				enabled: true,
				operator: "is_not",
				accountIds: [accountId("Checking")],
			},
			{
				field: "category",
				enabled: true,
				operator: "is",
				categoryIds: [categoryNamed(targetId, "Groceries")],
			},
			{
				field: "tags",
				enabled: true,
				operator: "has_any",
				tagIds: [tagId("Travel")],
			},
		]);
		expect(transfers.actions).toMatchObject({
			classification: {
				type: "convertToTransfer",
				targetAccountId: accountId("Savings"),
			},
			addTagIds: [tagId("Travel")],
			removeTagIds: [tagId("Shared")],
			setReviewStatus: { status: "needs_review", reviewerId: "owner" },
		});
		expect(cloned[1].conditions).toMatchObject([
			{ accountIds: [accountId("Chase Visa")] },
		]);
		expect(cloned[4].actions.classification).toMatchObject({
			type: "autoSplit",
			lines: [
				{
					categoryId: categoryNamed(targetId, "Groceries"),
					payeeId: payeeId("Netflix"),
					tagIds: [tagId("Shared")],
				},
				{ categoryId: categoryNamed(targetId, "Chase Visa"), tagIds: [] },
			],
		});
	});

	function addPartner(role: BudgetRole = "editor") {
		db.insert(schema.user)
			.values({ id: "partner", name: "Partner", email: "partner@example.com" })
			.run();
		db.insert(schema.budgetMember)
			.values({
				id: "pm",
				budgetId: sourceId,
				userId: "partner",
				role,
			})
			.run();
	}

	it("disables a Convert to Transfer rule whose target Account was closed", () => {
		const accounts = new AccountService(db);
		const oldSavingsId = accounts.create(
			sourceId,
			{ name: "Old Savings", type: "savings" },
			"owner",
		).id;
		addRule("Sweep", {
			conditions: [{ field: "memo", operator: "contains", value: "sweep" }],
			actions: {
				classification: {
					type: "convertToTransfer",
					targetAccountId: oldSavingsId,
				},
			},
		});
		accounts.update(sourceId, oldSavingsId, { closed: true }, "owner");

		const targetId = freshStart("zero_based");

		const [sweep] = rules.list(targetId);
		expect(sweep).toMatchObject({
			enabled: false,
			hasWarning: true,
			actions: { classification: { type: "unchanged" } },
		});
		expect(sweep.warningMessage).toContain('Account "Old Savings"');
	});

	it("keeps a rule's Reviewer when the member is carried over", () => {
		addPartner();
		addRule("Partner reviews", {
			conditions: [{ field: "memo", operator: "contains", value: "gift" }],
			actions: {
				setReviewStatus: { status: "needs_review", reviewerId: "partner" },
			},
		});

		const targetId = freshStart("zero_based");

		expect(rules.list(targetId)).toMatchObject([
			{
				name: "Partner reviews",
				enabled: true,
				hasWarning: false,
				actions: {
					setReviewStatus: { status: "needs_review", reviewerId: "partner" },
				},
			},
		]);
	});

	it("keeps a rule enabled and unwarned when its Reviewer cannot review in the new Budget, assigning Anyone instead", () => {
		addPartner();
		addRule("Partner reviews", {
			conditions: [{ field: "memo", operator: "contains", value: "gift" }],
			actions: {
				setReviewStatus: { status: "needs_review", reviewerId: "partner" },
			},
		});
		// Demoted after the rule was saved, so the stale rule still names them.
		db.update(schema.budgetMember)
			.set({ role: "viewer" })
			.where(eq(schema.budgetMember.id, "pm"))
			.run();

		const targetId = freshStart("zero_based");

		expect(rules.list(targetId)).toMatchObject([
			{
				name: "Partner reviews",
				enabled: true,
				hasWarning: false,
				warningMessage: null,
				actions: {
					setReviewStatus: { status: "needs_review", reviewerId: null },
				},
			},
		]);
	});

	it("disables and flags a rule whose Member Attribution is reset by the opt-out", () => {
		addPartner();
		db.insert(schema.transactionRule)
			.values({
				id: "attributed",
				budgetId: sourceId,
				name: "Partner's card",
				priority: 0,
				conditions: [
					{
						field: "memberAttribution",
						enabled: true,
						operator: "is",
						userIds: ["partner"],
					},
				],
				actions: {
					classification: { type: "unchanged" },
					addTagIds: [],
					removeTagIds: [],
				},
			})
			.run();

		const targetId = freshStart("zero_based", true);

		const [attributed] = rules.list(targetId);
		expect(attributed).toMatchObject({ enabled: false, hasWarning: true });
		expect(attributed.warningMessage).toBe(
			'Not carried over by Fresh Start: Member Attribution "Partner".',
		);
		expect(attributed.conditions).toEqual([
			{
				field: "memberAttribution",
				enabled: true,
				operator: "is",
				userIds: [],
			},
		]);
	});

	it("keeps a rule running but warns when its Auto-Split line attribution is reset by the opt-out", () => {
		addPartner();
		db.insert(schema.transactionRule)
			.values({
				id: "attributed-split",
				budgetId: sourceId,
				name: "Partner's split",
				priority: 0,
				conditions: [
					{
						field: "originalStatement",
						enabled: true,
						operator: "contains",
						value: "COSTCO",
					},
				],
				actions: {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: groceriesId,
								payeeId: null,
								memo: null,
								tagIds: [],
								attributedUserId: "partner",
								share: { type: "percent", basisPoints: 5000 },
							},
							{
								categoryId: groceriesId,
								payeeId: null,
								memo: null,
								tagIds: [],
								share: { type: "percent", basisPoints: 5000 },
							},
						],
					},
					addTagIds: [],
					removeTagIds: [],
				},
			})
			.run();

		const targetId = freshStart("zero_based", true);

		const [cloned] = rules.list(targetId);
		expect(cloned).toMatchObject({ enabled: true, hasWarning: true });
		expect(cloned.warningMessage).toBe(
			'Reset to Shared by Fresh Start: Member Attribution "Partner".',
		);
		const { classification } = cloned.actions;
		if (classification.type !== "autoSplit") throw new Error("Expected split");
		expect(classification.lines[0].attributedUserId).toBeNull();
		expect(classification.lines[1].attributedUserId).toBeUndefined();
	});

	it("blanks a criterion whose records were all lost, keeping the row so the flagged rule never matches more rows than before", () => {
		const tags = new TagService(db);
		const travelId = tags.create(sourceId, { name: "Travel" }, "owner").id;
		addRule("Card spending", {
			conditions: [
				{
					field: "category",
					operator: "is",
					categoryIds: [chaseVisaCategoryId],
				},
				{ field: "tags", operator: "has_any", tagIds: [travelId] },
			],
			actions: { setHidden: true },
		});

		const targetId = freshStart("forecast");

		const [cardSpending] = rules.list(targetId);
		const newTravelId = new TagService(db)
			.list(targetId)
			.find((t) => t.name === "Travel")?.id;
		expect(cardSpending).toMatchObject({ enabled: false, hasWarning: true });
		expect(cardSpending.conditions).toEqual([
			{
				field: "category",
				enabled: true,
				operator: "is",
				categoryIds: [],
			},
			{
				field: "tags",
				enabled: true,
				operator: "has_any",
				tagIds: [newTravelId],
			},
		]);
	});

	it("names a legacy raw dead Tag or Category reference generically, never by its row id, and strips it", () => {
		db.insert(schema.transactionRule)
			.values({
				id: "legacy",
				budgetId: sourceId,
				name: "Trips",
				priority: 0,
				conditions: [
					{
						field: "tags",
						enabled: true,
						operator: "has_any",
						tagIds: ["dead-tag"],
					},
					{
						field: "category",
						enabled: true,
						operator: "is_not",
						categoryIds: ["dead-category", groceriesId],
					},
				],
				actions: {
					classification: { type: "unchanged" },
					addTagIds: [],
					removeTagIds: [],
				},
			})
			.run();

		const targetId = freshStart("zero_based");

		const [trips] = rules.list(targetId);
		expect(trips).toMatchObject({
			enabled: false,
			hasWarning: true,
			warningMessage:
				"Not carried over by Fresh Start: a deleted Tag, a deleted Category.",
			conditions: [
				{ field: "tags", operator: "has_any", tagIds: [] },
				{
					field: "category",
					operator: "is_not",
					categoryIds: [categoryNamed(targetId, "Groceries")],
				},
			],
		});
		expect(JSON.stringify(trips)).not.toContain("dead-");
	});

	it("preserves already-blank unresolved slots and appends the Fresh Start warning to the earlier reason", () => {
		const travelId = new TagService(db).create(
			sourceId,
			{ name: "Travel" },
			"owner",
		).id;
		const trips = addRule("Trips", {
			conditions: [
				{ field: "tags", operator: "has_any", tagIds: [travelId] },
				{
					field: "category",
					operator: "is",
					categoryIds: [chaseVisaCategoryId],
				},
			],
			actions: { setHidden: true },
		});
		addRule("Unrelated", {
			conditions: [{ field: "tags", operator: "has_none", tagIds: [travelId] }],
			actions: { setHidden: true },
		});
		new TagService(db).delete(sourceId, travelId);
		expect(rules.list(sourceId)[0].id).toBe(trips.id);

		const zeroBasedId = freshStart("zero_based");
		const forecastId = freshStart("forecast");

		// Same mode: the blank slot and the earlier warning carry over unchanged.
		expect(rules.list(zeroBasedId)).toMatchObject([
			{
				enabled: false,
				hasWarning: true,
				warningMessage: 'Tag "Travel" was deleted.',
				conditions: [
					{ field: "tags", tagIds: [] },
					{
						field: "category",
						categoryIds: [categoryNamed(zeroBasedId, "Chase Visa")],
					},
				],
			},
			{
				enabled: false,
				hasWarning: true,
				warningMessage: 'Tag "Travel" was deleted.',
				conditions: [{ field: "tags", tagIds: [] }],
			},
		]);
		// Forecast also loses Chase Visa, so its warning is appended.
		expect(rules.list(forecastId)[0]).toMatchObject({
			enabled: false,
			hasWarning: true,
			warningMessage:
				'Tag "Travel" was deleted. Not carried over by Fresh Start: Category "Chase Visa".',
			conditions: [
				{ field: "tags", tagIds: [] },
				{ field: "category", categoryIds: [] },
			],
		});
	});

	it("keeps a rule enabled and unwarned when it only loses an ID from an is criterion that still names a carried-over record", () => {
		const accounts = new AccountService(db);
		const checkingId = accounts.create(
			sourceId,
			{ name: "Checking", type: "checking" },
			"owner",
		).id;
		const oldSavingsId = accounts.create(
			sourceId,
			{ name: "Old Savings", type: "savings" },
			"owner",
		).id;
		addRule("Everyday", {
			conditions: [
				{
					field: "account",
					operator: "is",
					accountIds: [checkingId, oldSavingsId],
				},
			],
			actions: {
				classification: { type: "setCategory", categoryId: groceriesId },
			},
		});
		accounts.update(sourceId, oldSavingsId, { closed: true }, "owner");

		const targetId = freshStart("zero_based");

		const newCheckingId = accounts
			.list(targetId)
			.find((a) => a.name === "Checking")?.id;
		expect(rules.list(targetId)).toMatchObject([
			{
				enabled: true,
				hasWarning: false,
				warningMessage: null,
				conditions: [{ field: "account", accountIds: [newCheckingId] }],
			},
		]);
	});

	it("names a lost Member Attribution to a deleted user generically", () => {
		db.insert(schema.transactionRule)
			.values({
				id: "attributed",
				budgetId: sourceId,
				name: "Gone",
				priority: 0,
				conditions: [
					{
						field: "memberAttribution",
						enabled: true,
						operator: "is",
						userIds: ["ghost"],
					},
				],
				actions: {
					classification: { type: "unchanged" },
					addTagIds: [],
					removeTagIds: [],
				},
			})
			.run();

		const targetId = freshStart("zero_based");

		const [gone] = rules.list(targetId);
		expect(gone.warningMessage).toBe(
			"Not carried over by Fresh Start: Member Attribution to a deleted user.",
		);
	});

	it("leaves the original Budget's rules unchanged", () => {
		addWorkedExampleRules();
		const before = rules.list(sourceId);

		freshStart("forecast");

		expect(rules.list(sourceId)).toEqual(before);
	});

	it("keeps a flagged rule off until it is fixed and saved, and clears the warning once it is", () => {
		addWorkedExampleRules();
		const targetId = freshStart("forecast");
		const [, cardPayments, split] = rules.list(targetId);
		const newGroceriesId = categoryNamed(targetId, "Groceries");

		for (const flagged of [cardPayments, split]) {
			expect(() =>
				rules.update(targetId, flagged.id, { enabled: true }, "owner"),
			).toThrow(
				expect.objectContaining({
					status: 422,
					message: expect.stringContaining(
						"Fix and save this rule before turning it on",
					),
				}),
			);
			expect(() =>
				new TransactionRuleApplyService(db).preview(
					targetId,
					{ ruleId: flagged.id },
					"owner",
				),
			).toThrow(expect.objectContaining({ status: 422 }));
		}
		expect(() =>
			rules.update(
				targetId,
				split.id,
				{ enabled: true, actions: split.actions },
				"owner",
			),
		).toThrow("actions.classification.lines.1.categoryId");
		expect(rules.list(targetId)[1]).toMatchObject({
			enabled: false,
			hasWarning: true,
		});
		const renamed = rules.update(
			targetId,
			cardPayments.id,
			{ name: "Card payments (old)" },
			"owner",
		);
		expect(renamed).toMatchObject({ enabled: false, hasWarning: true });

		const fixed = rules.update(
			targetId,
			split.id,
			{
				enabled: true,
				actions: {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: newGroceriesId,
								share: { type: "percent", basisPoints: 5000 },
							},
							{
								categoryId: newGroceriesId,
								share: { type: "percent", basisPoints: 5000 },
							},
						],
					},
				},
			},
			"owner",
		);
		expect(fixed).toMatchObject({
			enabled: true,
			hasWarning: false,
			warningMessage: null,
		});
	});

	it("satisfies the worked acceptance example: Tag delete, then Fresh Start into Forecast Mode, then Budget Backup export and Migration Import restore", async () => {
		const accounts = new AccountService(db);
		const checkingId = accounts.create(
			sourceId,
			{ name: "Checking", type: "checking" },
			"owner",
		).id;
		const oldSavingsId = accounts.create(
			sourceId,
			{ name: "Old Savings", type: "savings" },
			"owner",
		).id;
		accounts.update(sourceId, oldSavingsId, { closed: true }, "owner");
		const tags = new TagService(db);
		const travelId = tags.create(sourceId, { name: "Travel" }, "owner").id;
		addRule("Rule 1", {
			conditions: [
				{
					field: "account",
					operator: "is",
					accountIds: [checkingId, oldSavingsId],
				},
			],
			actions: {
				classification: { type: "setCategory", categoryId: groceriesId },
			},
		});
		addRule("Rule 2", {
			conditions: [
				{
					field: "category",
					operator: "is",
					categoryIds: [chaseVisaCategoryId],
				},
				{ field: "tags", operator: "has_any", tagIds: [travelId] },
			],
			actions: {
				classification: {
					type: "autoSplit",
					mode: "percent",
					lines: [
						{
							categoryId: groceriesId,
							share: { type: "percent", basisPoints: 5000 },
						},
						{
							categoryId: chaseVisaCategoryId,
							share: { type: "percent", basisPoints: 5000 },
						},
					],
				},
			},
		});

		// 1. Deleting Tag "Travel" disables Rule 2 with a blank Tags criterion.
		tags.delete(sourceId, travelId, "owner");
		const [sourceRule1, sourceRule2] = rules.list(sourceId);
		expect(sourceRule1).toMatchObject({ enabled: true, hasWarning: false });
		expect(sourceRule2).toMatchObject({
			enabled: false,
			hasWarning: true,
			warningMessage: 'Tag "Travel" was deleted.',
			conditions: [
				{ field: "category", categoryIds: [chaseVisaCategoryId] },
				{ field: "tags", tagIds: [] },
			],
		});
		expect(JSON.stringify(sourceRule2)).not.toContain(travelId);

		// 2. Fresh Start into Forecast Mode.
		const sourceIds = sourceRowIds();
		const targetId = freshStart("forecast");
		const newGroceriesId = categoryNamed(targetId, "Groceries");
		const newCheckingId = accounts
			.list(targetId)
			.find((a) => a.name === "Checking")?.id;
		if (!newCheckingId) throw new Error("Checking was not carried over");
		const cloned = rules.list(targetId);
		expect(cloned).toMatchObject([
			{
				name: "Rule 1",
				enabled: true,
				hasWarning: false,
				warningMessage: null,
				conditions: [{ field: "account", accountIds: [newCheckingId] }],
				actions: {
					classification: { type: "setCategory", categoryId: newGroceriesId },
				},
			},
			{
				name: "Rule 2",
				enabled: false,
				hasWarning: true,
				warningMessage:
					'Tag "Travel" was deleted. Not carried over by Fresh Start: Category "Chase Visa".',
				conditions: [
					{ field: "category", operator: "is", categoryIds: [] },
					{ field: "tags", operator: "has_any", tagIds: [] },
				],
				actions: {
					classification: {
						type: "autoSplit",
						lines: [{ categoryId: newGroceriesId }, { categoryId: "" }],
					},
				},
			},
		]);
		const clonedJson = JSON.stringify(cloned);
		for (const id of [...sourceIds, travelId]) {
			expect(clonedJson).not.toContain(id);
		}
		expect(
			cloned
				.filter((rule) => ruleMatchesFilter(rule, "needs_attention"))
				.map((rule) => rule.name),
		).toEqual(["Rule 2"]);

		// 3. Export (formatVersion 8) and restore via Migration Import.
		const backup = new ExportService(db).exportBackup(targetId, "owner");
		expect(backup.formatVersion).toBe(BACKUP_FORMAT_VERSION);
		const contents = JSON.stringify(backup);
		const migration = new MigrationImportService(db);
		const preview = await migration.preview({
			source: "openbudget_json",
			contents,
		});
		expect(preview.canCommit).toBe(true);
		expect(
			preview.warnings.filter(({ code }) =>
				code.startsWith("transaction_rules"),
			),
		).toEqual([]);
		const restored = await migration.commit("owner", {
			source: "openbudget_json",
			contents,
			name: "Restored",
		});

		const restoredGroceriesId = categoryNamed(restored.id, "Groceries");
		const restoredCheckingId = accounts
			.list(restored.id)
			.find((a) => a.name === "Checking")?.id;
		const restoredRules = rules.list(restored.id);
		expect(restoredRules).toMatchObject([
			{
				name: "Rule 1",
				enabled: true,
				hasWarning: false,
				conditions: [{ field: "account", accountIds: [restoredCheckingId] }],
				actions: {
					classification: {
						type: "setCategory",
						categoryId: restoredGroceriesId,
					},
				},
			},
			{
				name: "Rule 2",
				enabled: false,
				hasWarning: true,
				warningMessage: cloned[1].warningMessage,
				conditions: [
					{ field: "category", categoryIds: [] },
					{ field: "tags", tagIds: [] },
				],
				actions: {
					classification: {
						type: "autoSplit",
						lines: [{ categoryId: restoredGroceriesId }, { categoryId: "" }],
					},
				},
			},
		]);
		const restoredJson = JSON.stringify(restoredRules);
		for (const id of [
			...sourceIds,
			travelId,
			targetId,
			newGroceriesId,
			newCheckingId,
		]) {
			expect(restoredJson).not.toContain(id);
		}
	});
});
