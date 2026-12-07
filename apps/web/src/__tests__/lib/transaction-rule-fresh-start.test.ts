import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode } from "@/lib/contracts/common";
import type { CreateTransactionRuleInput } from "@/lib/contracts/transaction-rules";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { PayeeService } from "@/lib/services/payee-service";
import { TagService } from "@/lib/services/tag-service";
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

	function freshStart(mode: BudgetMode) {
		return budgets.freshStart("owner", sourceId, {
			name: "Next year",
			month: "2027-01",
			mode,
		}).id;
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
			expect(broken.warningMessage).toContain('Category "Chase Visa"');
		}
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

	it("disables a Convert to Transfer rule whose target Account was closed, and a rule whose Reviewer is not carried over", () => {
		db.insert(schema.user)
			.values({ id: "partner", name: "Partner", email: "partner@example.com" })
			.run();
		db.insert(schema.budgetMember)
			.values({
				id: "pm",
				budgetId: sourceId,
				userId: "partner",
				role: "editor",
			})
			.run();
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
		addRule("Partner reviews", {
			conditions: [{ field: "memo", operator: "contains", value: "gift" }],
			actions: {
				setReviewStatus: { status: "needs_review", reviewerId: "partner" },
			},
		});
		accounts.update(sourceId, oldSavingsId, { closed: true }, "owner");

		const targetId = freshStart("zero_based");

		const [sweep, partner] = rules.list(targetId);
		expect(sweep).toMatchObject({
			enabled: false,
			hasWarning: true,
			actions: { classification: { type: "unchanged" } },
		});
		expect(sweep.warningMessage).toContain('Account "Old Savings"');
		expect(partner).toMatchObject({
			enabled: false,
			hasWarning: true,
			actions: {
				setReviewStatus: { status: "needs_review", reviewerId: null },
			},
		});
		expect(partner.warningMessage).toContain('Reviewer "Partner"');
	});

	it("leaves the original Budget's rules unchanged", () => {
		addWorkedExampleRules();
		const before = rules.list(sourceId);

		freshStart("forecast");

		expect(rules.list(sourceId)).toEqual(before);
	});

	it("keeps a broken Auto-Split off until its lost line Category is replaced, and clears the warning once the rule is fixed", () => {
		addWorkedExampleRules();
		const targetId = freshStart("forecast");
		const [, cardPayments, split] = rules.list(targetId);
		const newGroceriesId = categoryNamed(targetId, "Groceries");

		expect(() =>
			rules.update(targetId, split.id, { enabled: true }, "owner"),
		).toThrow("Category not found");
		const stillWarned = rules.update(
			targetId,
			cardPayments.id,
			{ enabled: true },
			"owner",
		);
		expect(stillWarned.hasWarning).toBe(true);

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
});
