import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { BACKUP_FORMAT_VERSION } from "@/lib/contracts/export";
import { generateId } from "@/lib/id";
import { MigrationImportService } from "@/lib/migration/migration-import-service";
import { CategoryService } from "@/lib/services/category-service";
import { ExportService } from "@/lib/services/export-service";
import { FocusedViewService } from "@/lib/services/focused-view-service";
import { ImportService } from "@/lib/services/import-service";
import { MemberService } from "@/lib/services/member-service";
import { TagService } from "@/lib/services/tag-service";
import { TransactionRuleApplyService } from "@/lib/services/transaction-rule-apply-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { createTestDb } from "../test-utils";
import { backupAtVersion } from "./backup-format-contract";

type Db = BunSQLiteDatabase<typeof schema> & {
	$client: { query(sql: string): { all(): unknown[] } };
};

const SOURCE = "openbudget_json" as const;

function insertUser(db: Db, name: string): string {
	const id = generateId();
	db.insert(schema.user)
		.values({
			id,
			name,
			email: `${id}@example.com`,
			emailVerified: false,
		})
		.run();
	return id;
}

describe("Migration Import: Transaction Rules, Focused Views and Import Mappings", () => {
	let db: Db;
	let ownerId: string;
	let restorerId: string;
	let service: MigrationImportService;
	let rules: TransactionRuleService;

	beforeEach(() => {
		db = createTestDb() as Db;
		ownerId = insertUser(db, "Source Owner");
		restorerId = insertUser(db, "Restorer");
		service = new MigrationImportService(db);
		rules = new TransactionRuleService(db);
	});

	function backupOf(budgetId: string): string {
		return JSON.stringify(
			new ExportService(db).exportBackup(budgetId, ownerId),
		);
	}

	function restore(contents: string) {
		return service.commit(restorerId, {
			source: SOURCE,
			contents,
			name: "Restored",
		});
	}

	/** A Budget with the rows a rule or view can name. */
	function seedBudget() {
		const budgetId = generateId();
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: "Source",
				currency: "USD",
				createdBy: ownerId,
			})
			.run();
		db.insert(schema.budgetMember)
			.values({ id: generateId(), budgetId, userId: ownerId, role: "owner" })
			.run();
		const add = {
			account(name: string) {
				const id = generateId();
				db.insert(schema.financialAccount)
					.values({ id, budgetId, name, type: "checking", onBudget: true })
					.run();
				return id;
			},
			category(name: string) {
				const groupId = generateId();
				const id = generateId();
				db.insert(schema.categoryGroup)
					.values({ id: groupId, budgetId, name: `${name} group` })
					.run();
				db.insert(schema.category).values({ id, groupId, name }).run();
				return id;
			},
			payee(name: string) {
				const id = generateId();
				db.insert(schema.payee).values({ id, budgetId, name }).run();
				return id;
			},
			tag(name: string) {
				const id = generateId();
				db.insert(schema.tag).values({ id, budgetId, name }).run();
				return id;
			},
			transaction(accountId: string, originalStatement: string) {
				const id = generateId();
				db.insert(schema.transaction)
					.values({
						id,
						accountId,
						date: "2026-03-05",
						amount: -2599,
						originalStatement,
					})
					.run();
				return id;
			},
		};
		return { budgetId, add };
	}

	function idByName<T extends { id: string; name: string }>(rows: T[]) {
		return (name: string) => {
			const row = rows.find((r) => r.name === name);
			if (!row) throw new Error(`No row named ${name}`);
			return row.id;
		};
	}

	function restoredNames(budgetId: string) {
		const categories = db
			.select({ id: schema.category.id, name: schema.category.name })
			.from(schema.category)
			.innerJoin(
				schema.categoryGroup,
				eq(schema.category.groupId, schema.categoryGroup.id),
			)
			.where(eq(schema.categoryGroup.budgetId, budgetId))
			.all();
		const payees = db
			.select()
			.from(schema.payee)
			.where(eq(schema.payee.budgetId, budgetId))
			.all();
		const tags = db
			.select()
			.from(schema.tag)
			.where(eq(schema.tag.budgetId, budgetId))
			.all();
		const accounts = db
			.select()
			.from(schema.financialAccount)
			.where(eq(schema.financialAccount.budgetId, budgetId))
			.all();
		return {
			category: idByName(categories),
			payee: idByName(payees),
			tag: idByName(tags),
			account: idByName(accounts),
		};
	}

	it("restores the AMZN rule and the Shopping Focused View so they work on the restored rows", async () => {
		const { budgetId, add } = seedBudget();
		const checking = add.account("Checking");
		const amazon = add.payee("Amazon");
		const shopping = add.category("Shopping");
		add.category("Groceries");
		const online = add.tag("Online");
		add.transaction(checking, "AMZN MKTP US*1A2B3C");
		rules.create(
			budgetId,
			{
				name: "Amazon",
				conditions: [
					{ field: "originalStatement", operator: "contains", value: "AMZN" },
				],
				actions: {
					setPayeeId: amazon,
					classification: { type: "setCategory", categoryId: shopping },
					addTagIds: [online],
				},
			},
			"owner",
		);
		new FocusedViewService(db).create(
			budgetId,
			{ name: "Shopping only", categoryIds: [shopping] },
			"owner",
		);

		const restored = await restore(backupOf(budgetId));

		const ids = restoredNames(restored.id);
		const [rule, ...otherRules] = rules.list(restored.id);
		expect(otherRules).toEqual([]);
		expect(rule).toMatchObject({
			name: "Amazon",
			enabled: true,
			hasWarning: false,
			warningMessage: null,
		});
		const [restoredTx] = db
			.select({ id: schema.transaction.id })
			.from(schema.transaction)
			.where(eq(schema.transaction.accountId, ids.account("Checking")))
			.all();
		const xray = rules.xray(restored.id, {
			source: "transaction",
			transactionId: restoredTx.id,
		});
		expect(xray.after).toMatchObject({
			payeeName: "Amazon",
			categoryId: ids.category("Shopping"),
			tagIds: [ids.tag("Online")],
		});
		expect(rule.actions).toMatchObject({
			setPayeeId: ids.payee("Amazon"),
			classification: {
				type: "setCategory",
				categoryId: ids.category("Shopping"),
			},
			addTagIds: [ids.tag("Online")],
		});
		expect(new FocusedViewService(db).list(restored.id)).toEqual([
			{
				id: expect.any(String),
				name: "Shopping only",
				categoryIds: [ids.category("Shopping")],
			},
		]);
	});

	/** Every reference kind a rule can carry, plus views and mappings. */
	function seedEverything() {
		const { budgetId, add } = seedBudget();
		add.account("Checking");
		const savings = add.account("Savings");
		const amazon = add.payee("Amazon");
		const costco = add.payee("Costco");
		const shopping = add.category("Shopping");
		const groceries = add.category("Groceries");
		const online = add.tag("Online");
		const bulk = add.tag("Bulk");
		const split = rules.create(
			budgetId,
			{
				name: "Costco split",
				stopProcessing: true,
				conditions: [
					{ field: "payee", operator: "is", payeeIds: [costco] },
					{ field: "account", operator: "is_not", accountIds: [savings] },
					{ field: "category", operator: "is", categoryIds: [groceries] },
					{ field: "tags", operator: "has_any", tagIds: [bulk] },
				],
				actions: {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: groceries,
								payeeId: costco,
								tagIds: [bulk],
								share: { type: "percent", basisPoints: 6000 },
							},
							{
								categoryId: shopping,
								share: { type: "percent", basisPoints: 4000 },
							},
						],
					},
					removeTagIds: [online],
					setReviewStatus: { status: "needs_review", reviewerId: ownerId },
				},
			},
			"owner",
		);
		const sweep = rules.create(
			budgetId,
			{
				name: "Savings sweep",
				enabled: false,
				conditions: [{ field: "memo", operator: "contains", value: "SWEEP" }],
				actions: {
					classification: {
						type: "convertToTransfer",
						targetAccountId: savings,
					},
				},
			},
			"owner",
		);
		const amazonRule = rules.create(
			budgetId,
			{
				name: "Amazon",
				conditions: [
					{ field: "originalStatement", operator: "contains", value: "AMZN" },
				],
				actions: {
					setPayeeId: amazon,
					classification: { type: "setCategory", categoryId: shopping },
					addTagIds: [online],
				},
			},
			"owner",
		);
		rules.reorder(
			budgetId,
			{ orderedIds: [amazonRule.id, split.id, sweep.id] },
			"owner",
		);
		db.update(schema.transactionRule)
			.set({
				hasWarning: true,
				warningMessage: "Not carried over by Fresh Start.",
			})
			.where(eq(schema.transactionRule.id, sweep.id))
			.run();
		const views = new FocusedViewService(db);
		const both = views.create(
			budgetId,
			{ name: "Both", categoryIds: [shopping, groceries] },
			"owner",
		);
		const food = views.create(
			budgetId,
			{ name: "Food", categoryIds: [groceries] },
			"owner",
		);
		views.reorder(budgetId, [food.id, both.id], "owner");
		const imports = new ImportService(db);
		imports.createMapping(budgetId, {
			name: "Bank CSV",
			fileType: "csv",
			columnMap: { date: "Posted", amount: "Amount", payee: "Description" },
		});
		imports.createMapping(budgetId, {
			name: "Card OFX",
			fileType: "ofx",
			// OFX needs no columns; empty entries aren't stored.
			columnMap: { date: "" },
		});
		return { budgetId };
	}

	/** Every id the source Budget's rows carry. */
	function sourceIds(budgetId: string): string[] {
		const json = JSON.parse(backupOf(budgetId));
		return [
			budgetId,
			ownerId,
			...[
				"accounts",
				"groups",
				"categories",
				"payees",
				"tags",
				"transactionRules",
				"focusedViews",
				"importMappings",
			].flatMap((section) =>
				(json[section] as Array<{ id: string }>).map(({ id }) => id),
			),
		];
	}

	it("keeps the cascade order, flags and every reference kind, mapped to the restored rows", async () => {
		const { budgetId } = seedEverything();

		const restored = await restore(backupOf(budgetId));

		const ids = restoredNames(restored.id);
		const restoredRules = rules.list(restored.id);
		expect(
			restoredRules.map(
				({
					name,
					priority,
					enabled,
					stopProcessing,
					hasWarning,
					warningMessage,
				}) => ({
					name,
					priority,
					enabled,
					stopProcessing,
					hasWarning,
					warningMessage,
				}),
			),
		).toEqual([
			{
				name: "Amazon",
				priority: 0,
				enabled: true,
				stopProcessing: false,
				hasWarning: false,
				warningMessage: null,
			},
			{
				name: "Costco split",
				priority: 1,
				enabled: true,
				stopProcessing: true,
				hasWarning: false,
				warningMessage: null,
			},
			{
				name: "Savings sweep",
				priority: 2,
				enabled: false,
				stopProcessing: false,
				hasWarning: true,
				warningMessage: "Not carried over by Fresh Start.",
			},
		]);
		const [, split, sweep] = restoredRules;
		expect(split.conditions).toEqual([
			{
				field: "payee",
				enabled: true,
				operator: "is",
				payeeIds: [ids.payee("Costco")],
			},
			{
				field: "account",
				enabled: true,
				operator: "is_not",
				accountIds: [ids.account("Savings")],
			},
			{
				field: "category",
				enabled: true,
				operator: "is",
				categoryIds: [ids.category("Groceries")],
			},
			{
				field: "tags",
				enabled: true,
				operator: "has_any",
				tagIds: [ids.tag("Bulk")],
			},
		]);
		expect(split.actions).toEqual({
			classification: {
				type: "autoSplit",
				mode: "percent",
				lines: [
					{
						categoryId: ids.category("Groceries"),
						payeeId: ids.payee("Costco"),
						memo: null,
						tagIds: [ids.tag("Bulk")],
						share: { type: "percent", basisPoints: 6000 },
					},
					{
						categoryId: ids.category("Shopping"),
						payeeId: null,
						memo: null,
						tagIds: [],
						share: { type: "percent", basisPoints: 4000 },
					},
				],
			},
			addTagIds: [],
			removeTagIds: [ids.tag("Online")],
			// The Reviewer is a user of the source instance, so it becomes Anyone.
			setReviewStatus: { status: "needs_review", reviewerId: null },
		});
		expect(sweep.actions.classification).toEqual({
			type: "convertToTransfer",
			targetAccountId: ids.account("Savings"),
		});
		expect(
			new FocusedViewService(db)
				.list(restored.id)
				.map(({ name, categoryIds }) => ({
					name,
					categoryIds: [...categoryIds].sort(),
				})),
		).toEqual([
			{ name: "Food", categoryIds: [ids.category("Groceries")] },
			{
				name: "Both",
				categoryIds: [
					ids.category("Groceries"),
					ids.category("Shopping"),
				].sort(),
			},
		]);
		expect(
			new ImportService(db)
				.listMappings(restored.id)
				.map(({ id: _id, budgetId: _b, ...m }) => m),
		).toEqual([
			{
				name: "Bank CSV",
				fileType: "csv",
				columnMap: { date: "Posted", amount: "Amount", payee: "Description" },
			},
			{ name: "Card OFX", fileType: "ofx", columnMap: {} },
		]);

		const restoredJson = JSON.stringify({
			rules: restoredRules,
			views: new FocusedViewService(db).list(restored.id),
			mappings: new ImportService(db).listMappings(restored.id),
		});
		for (const id of sourceIds(budgetId))
			expect(restoredJson).not.toContain(id);
	});

	it("leaves the Reviewer out of the exported rule", () => {
		const { budgetId } = seedEverything();

		const backup = backupOf(budgetId);

		expect(backup).not.toContain(ownerId);
	});

	it("strips removed-member warnings and clears Needs Attention unless other warnings remain", async () => {
		const { budgetId } = seedBudget();
		const removedName = "Removed Partner";
		const partnerId = insertUser(db, removedName);
		const members = new MemberService(db);
		const partnerMember = members.addByEmail(budgetId, {
			email: `${partnerId}@example.com`,
			role: "editor",
		});

		rules.create(
			budgetId,
			{
				name: "Partner review only",
				conditions: [{ field: "memo", operator: "contains", value: "GIFT" }],
				actions: {
					setReviewStatus: { status: "needs_review", reviewerId: partnerId },
				},
			},
			"owner",
		);
		const mixedRule = rules.create(
			budgetId,
			{
				name: "Fresh Start and partner review",
				enabled: false,
				conditions: [{ field: "memo", operator: "contains", value: "TRIP" }],
				actions: {
					setReviewStatus: { status: "needs_review", reviewerId: partnerId },
				},
			},
			"owner",
		);
		db.update(schema.transactionRule)
			.set({
				hasWarning: true,
				warningMessage: "Not carried over by Fresh Start.",
			})
			.where(eq(schema.transactionRule.id, mixedRule.id))
			.run();

		members.remove(budgetId, partnerMember.id);

		const backup = backupOf(budgetId);
		expect(backup).not.toContain(partnerId);
		expect(backup).not.toContain(removedName);

		const restored = await restore(backup);
		expect(
			rules.list(restored.id).map((rule) => ({
				name: rule.name,
				reviewerId:
					rule.actions.setReviewStatus?.status === "needs_review"
						? rule.actions.setReviewStatus.reviewerId
						: undefined,
				hasWarning: rule.hasWarning,
				warningMessage: rule.warningMessage,
			})),
		).toEqual([
			{
				name: "Partner review only",
				reviewerId: null,
				hasWarning: false,
				warningMessage: null,
			},
			{
				name: "Fresh Start and partner review",
				reviewerId: null,
				hasWarning: true,
				warningMessage: "Not carried over by Fresh Start.",
			},
		]);

		// Even if an older or un-scrubbed backup file still carries a
		// removed-member warning, commit strips it when mapping Reviewer to Anyone.
		const unscrubbed = JSON.parse(backup);
		unscrubbed.transactionRules[0].hasWarning = true;
		unscrubbed.transactionRules[0].warningMessage =
			'Member "Legacy Member" was removed from this Budget.';
		const restoredUnscrubbed = await restore(JSON.stringify(unscrubbed));
		expect(rules.list(restoredUnscrubbed.id)[0]).toMatchObject({
			name: "Partner review only",
			hasWarning: false,
			warningMessage: null,
		});
	});

	it("counts rules, Focused Views and import mappings in the preview", async () => {
		const { budgetId } = seedEverything();

		const preview = await service.preview({
			source: SOURCE,
			contents: backupOf(budgetId),
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.counts).toMatchObject({
			transactionRules: 3,
			focusedViews: 2,
			importMappings: 2,
		});
	});

	it("converts a rule naming a Category deleted before the backup into a disabled+warned unresolved rule instead of dropping it", async () => {
		const { budgetId, add } = seedBudget();
		const shopping = add.category("Shopping");
		const gone = add.category("Gone");
		const ruleFor = (name: string, categoryId: string) =>
			rules.create(
				budgetId,
				{
					name,
					conditions: [{ field: "memo", operator: "contains", value: name }],
					actions: { classification: { type: "setCategory", categoryId } },
				},
				"owner",
			);
		ruleFor("Kept", shopping);
		ruleFor("Stale", gone);
		// A legacy database from before deletes transitioned rules: the row is
		// gone but the rule still names it.
		db.delete(schema.category).where(eq(schema.category.id, gone)).run();
		const contents = backupOf(budgetId);

		const preview = await service.preview({ source: SOURCE, contents });
		const restored = await restore(contents);

		expect(preview.canCommit).toBe(true);
		expect(preview.warnings).toEqual([
			{
				code: "transaction_rules_disabled",
				message:
					'A Transaction Rule was restored disabled in Needs Attention: "Stale" named a Payee, Category, Tag, account or Goal missing from the backup. Review and fix it in Settings > Rules.',
			},
		]);
		expect(preview.counts?.transactionRules).toBe(2);
		const restoredRules = rules.list(restored.id);
		expect(restoredRules.map(({ name }) => name)).toEqual(["Kept", "Stale"]);
		expect(restoredRules[1]).toMatchObject({
			name: "Stale",
			enabled: false,
			hasWarning: true,
			warningMessage: "A referenced Category wasn't in the backup.",
			actions: {
				classification: { type: "unchanged" },
				addTagIds: [],
				removeTagIds: [],
			},
		});
		expect(JSON.stringify(restoredRules)).not.toContain(gone);
	});

	it("restores a rule that links to a Goal disabled and unlinked, since backups hold no Goals", async () => {
		const { budgetId } = seedBudget();
		db.insert(schema.goal)
			.values({
				id: "japan-trip",
				budgetId,
				kind: "save_up",
				name: "Japan Trip",
				targetAmount: 800_000,
			})
			.run();
		db.insert(schema.transactionRule)
			.values({
				id: "ana-rule",
				budgetId,
				name: "ANA",
				priority: 0,
				conditions: [
					{ field: "memo", enabled: true, operator: "contains", value: "ANA" },
				],
				actions: {
					classification: { type: "unchanged" },
					addTagIds: [],
					removeTagIds: [],
					setHidden: true,
					linkGoalId: "japan-trip",
					goalLinkKind: "spend_from_goal",
				},
			})
			.run();

		const restored = await restore(backupOf(budgetId));

		expect(rules.list(restored.id)).toMatchObject([
			{
				name: "ANA",
				enabled: false,
				hasWarning: true,
				warningMessage: "A referenced Goal wasn't in the backup.",
			},
		]);
		expect(rules.list(restored.id)[0].actions).toEqual({
			classification: { type: "unchanged" },
			addTagIds: [],
			removeTagIds: [],
			setHidden: true,
		});
	});

	it("safe-prunes semantically lossless dead references and restores rules enabled with no source IDs surviving", async () => {
		const { budgetId, add } = seedBudget();
		const checking = add.account("Checking");
		const goneAccount = add.account("Gone Account");
		const shopping = add.category("Shopping");
		const groceries = add.category("Groceries");
		const goneCategory = add.category("Gone Category");
		const amazon = add.payee("Amazon");
		const costco = add.payee("Costco");
		const gonePayee = add.payee("Gone Payee");
		const online = add.tag("Online");
		const bulk = add.tag("Bulk");
		const goneTag = add.tag("Gone Tag");

		rules.create(
			budgetId,
			{
				name: "Safe criteria and removeTag actions",
				conditions: [
					{ field: "payee", operator: "is", payeeIds: [amazon, gonePayee] },
					{
						field: "account",
						operator: "is",
						accountIds: [checking, goneAccount],
					},
					{
						field: "category",
						operator: "is",
						categoryIds: [shopping, goneCategory],
					},
					{ field: "tags", operator: "has_any", tagIds: [online, goneTag] },
				],
				actions: {
					addTagIds: [online],
					removeTagIds: [bulk, goneTag],
				},
			},
			"owner",
		);
		rules.create(
			budgetId,
			{
				name: "Safe emptied removeTag action",
				conditions: [{ field: "memo", operator: "contains", value: "TAG" }],
				actions: {
					removeTagIds: [goneTag],
				},
			},
			"owner",
		);
		rules.create(
			budgetId,
			{
				name: "Safe Auto-Split pruning",
				conditions: [{ field: "memo", operator: "contains", value: "SPLIT" }],
				actions: {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: groceries,
								payeeId: gonePayee,
								tagIds: [bulk, goneTag],
								share: { type: "percent", basisPoints: 6000 },
							},
							{
								categoryId: shopping,
								payeeId: costco,
								tagIds: [goneTag],
								share: { type: "percent", basisPoints: 4000 },
							},
						],
					},
				},
			},
			"owner",
		);

		db.delete(schema.financialAccount)
			.where(eq(schema.financialAccount.id, goneAccount))
			.run();
		new CategoryService(db).deleteCategory(budgetId, goneCategory);
		db.delete(schema.payee).where(eq(schema.payee.id, gonePayee)).run();
		db.delete(schema.tag).where(eq(schema.tag.id, goneTag)).run();

		const contents = backupOf(budgetId);
		const preview = await service.preview({ source: SOURCE, contents });
		const restored = await restore(contents);

		expect(preview.canCommit).toBe(true);
		expect(preview.warnings).toEqual([]);
		expect(preview.counts?.transactionRules).toBe(3);

		const ids = restoredNames(restored.id);
		const restoredRules = rules.list(restored.id);
		expect(restoredRules.map(({ name }) => name)).toEqual([
			"Safe criteria and removeTag actions",
			"Safe emptied removeTag action",
			"Safe Auto-Split pruning",
		]);
		expect(restoredRules.every((r) => r.enabled && !r.hasWarning)).toBe(true);
		expect(restoredRules[0]).toMatchObject({
			conditions: [
				{
					field: "payee",
					enabled: true,
					operator: "is",
					payeeIds: [ids.payee("Amazon")],
				},
				{
					field: "account",
					enabled: true,
					operator: "is",
					accountIds: [ids.account("Checking")],
				},
				{
					field: "category",
					enabled: true,
					operator: "is",
					categoryIds: [ids.category("Shopping")],
				},
				{
					field: "tags",
					enabled: true,
					operator: "has_any",
					tagIds: [ids.tag("Online")],
				},
			],
			actions: {
				classification: { type: "unchanged" },
				addTagIds: [ids.tag("Online")],
				removeTagIds: [ids.tag("Bulk")],
			},
		});
		expect(restoredRules[1].actions).toEqual({
			classification: { type: "unchanged" },
			addTagIds: [],
			removeTagIds: [],
		});
		expect(restoredRules[2].actions.classification).toEqual({
			type: "autoSplit",
			mode: "percent",
			lines: [
				{
					categoryId: ids.category("Groceries"),
					payeeId: null,
					memo: null,
					tagIds: [ids.tag("Bulk")],
					share: { type: "percent", basisPoints: 6000 },
				},
				{
					categoryId: ids.category("Shopping"),
					payeeId: ids.payee("Costco"),
					memo: null,
					tagIds: [],
					share: { type: "percent", basisPoints: 4000 },
				},
			],
		});

		const serialized = JSON.stringify(restoredRules);
		for (const id of [
			...sourceIds(budgetId),
			goneAccount,
			goneCategory,
			gonePayee,
			goneTag,
		]) {
			expect(serialized).not.toContain(id);
		}
	});

	describe("converts rules whose missing references cannot be pruned losslessly into disabled+warned unresolved rules", () => {
		interface MissingFixture {
			checking: string;
			goneAccount: string;
			shopping: string;
			goneCategory: string;
			amazon: string;
			gonePayee: string;
			online: string;
			goneTag: string;
		}

		const cases: Array<
			[
				label: string,
				build: (
					f: MissingFixture,
				) => Parameters<TransactionRuleService["create"]>[1],
			]
		> = [
			[
				"widening payee is_not criterion",
				(f) => ({
					name: "Broken",
					conditions: [
						{
							field: "payee",
							operator: "is_not",
							payeeIds: [f.amazon, f.gonePayee],
						},
					],
					actions: {},
				}),
			],
			[
				"widening account is_not criterion",
				(f) => ({
					name: "Broken",
					conditions: [
						{
							field: "account",
							operator: "is_not",
							accountIds: [f.checking, f.goneAccount],
						},
					],
					actions: {},
				}),
			],
			[
				"widening category is_not criterion",
				(f) => ({
					name: "Broken",
					conditions: [
						{
							field: "category",
							operator: "is_not",
							categoryIds: [f.shopping, f.goneCategory],
						},
					],
					actions: {},
				}),
			],
			[
				"widening tags has_none criterion",
				(f) => ({
					name: "Broken",
					conditions: [
						{
							field: "tags",
							operator: "has_none",
							tagIds: [f.online, f.goneTag],
						},
					],
					actions: {},
				}),
			],
			[
				"widening tags has_all criterion",
				(f) => ({
					name: "Broken",
					conditions: [
						{
							field: "tags",
							operator: "has_all",
							tagIds: [f.online, f.goneTag],
						},
					],
					actions: {},
				}),
			],
			[
				"emptied payee is criterion",
				(f) => ({
					name: "Broken",
					conditions: [
						{ field: "payee", operator: "is", payeeIds: [f.gonePayee] },
					],
					actions: {},
				}),
			],
			[
				"emptied account is criterion",
				(f) => ({
					name: "Broken",
					conditions: [
						{ field: "account", operator: "is", accountIds: [f.goneAccount] },
					],
					actions: {},
				}),
			],
			[
				"emptied category is criterion",
				(f) => ({
					name: "Broken",
					conditions: [
						{
							field: "category",
							operator: "is",
							categoryIds: [f.goneCategory],
						},
					],
					actions: {},
				}),
			],
			[
				"emptied tags has_any criterion",
				(f) => ({
					name: "Broken",
					conditions: [
						{ field: "tags", operator: "has_any", tagIds: [f.goneTag] },
					],
					actions: {},
				}),
			],
			[
				"setPayeeId action",
				(f) => ({
					name: "Broken",
					conditions: [{ field: "memo", operator: "contains", value: "X" }],
					actions: { setPayeeId: f.gonePayee, addTagIds: [f.goneTag] },
				}),
			],
			[
				"addTagIds action",
				(f) => ({
					name: "Broken",
					conditions: [{ field: "memo", operator: "contains", value: "X" }],
					actions: { addTagIds: [f.online, f.goneTag] },
				}),
			],
			[
				"setCategory action",
				(f) => ({
					name: "Broken",
					conditions: [{ field: "memo", operator: "contains", value: "X" }],
					actions: {
						classification: { type: "setCategory", categoryId: f.goneCategory },
					},
				}),
			],
			[
				"convertToTransfer action",
				(f) => ({
					name: "Broken",
					conditions: [{ field: "memo", operator: "contains", value: "X" }],
					actions: {
						classification: {
							type: "convertToTransfer",
							targetAccountId: f.goneAccount,
						},
					},
				}),
			],
			[
				"Auto-Split line categoryId",
				(f) => ({
					name: "Broken",
					conditions: [{ field: "memo", operator: "contains", value: "X" }],
					actions: {
						classification: {
							type: "autoSplit",
							mode: "percent",
							lines: [
								{
									categoryId: f.goneCategory,
									share: { type: "percent", basisPoints: 5000 },
								},
								{
									categoryId: f.shopping,
									payeeId: f.gonePayee,
									share: { type: "percent", basisPoints: 5000 },
								},
							],
						},
					},
				}),
			],
		];

		it.each(cases)(
			"upgrades a formatVersion 6 backup with a missing %s into a disabled+warned rule with zero source IDs",
			async (_label, buildRule) => {
				const { budgetId, add } = seedBudget();
				const fixture: MissingFixture = {
					checking: add.account("Checking"),
					goneAccount: add.account("Gone Account"),
					shopping: add.category("Shopping"),
					goneCategory: add.category("Gone Category"),
					amazon: add.payee("Amazon"),
					gonePayee: add.payee("Gone Payee"),
					online: add.tag("Online"),
					goneTag: add.tag("Gone Tag"),
				};
				rules.create(
					budgetId,
					{
						name: "Kept",
						conditions: [
							{ field: "memo", operator: "contains", value: "KEEP" },
						],
						actions: {
							classification: {
								type: "setCategory",
								categoryId: fixture.shopping,
							},
						},
					},
					"owner",
				);
				rules.create(budgetId, buildRule(fixture), "owner");

				db.delete(schema.financialAccount)
					.where(eq(schema.financialAccount.id, fixture.goneAccount))
					.run();
				db.delete(schema.category)
					.where(eq(schema.category.id, fixture.goneCategory))
					.run();
				db.delete(schema.payee)
					.where(eq(schema.payee.id, fixture.gonePayee))
					.run();
				db.delete(schema.tag).where(eq(schema.tag.id, fixture.goneTag)).run();

				const v6 = backupAtVersion(JSON.parse(backupOf(budgetId)), 6);
				const contents = JSON.stringify(v6);
				const preview = await service.preview({ source: SOURCE, contents });
				const restored = await restore(contents);

				expect(preview.canCommit).toBe(true);
				expect(preview.warnings).toEqual([
					{
						code: "transaction_rules_disabled",
						message:
							'A Transaction Rule was restored disabled in Needs Attention: "Broken" named a Payee, Category, Tag, account or Goal missing from the backup. Review and fix it in Settings > Rules.',
					},
				]);
				expect(preview.counts?.transactionRules).toBe(2);
				const restoredRules = rules.list(restored.id);
				expect(restoredRules.map(({ name }) => name)).toEqual([
					"Kept",
					"Broken",
				]);
				expect(restoredRules[0]).toMatchObject({
					enabled: true,
					hasWarning: false,
				});
				expect(restoredRules[1]).toMatchObject({
					enabled: false,
					hasWarning: true,
				});
				expect(restoredRules[1].warningMessage).toContain("in the backup.");

				const serialized = JSON.stringify(restoredRules);
				for (const id of [
					...sourceIds(budgetId),
					fixture.goneAccount,
					fixture.goneCategory,
					fixture.gonePayee,
					fixture.goneTag,
				]) {
					expect(serialized).not.toContain(id);
				}
			},
		);
	});

	describe("formatVersion 7 unresolved blank slots and worked acceptance example", () => {
		it("runs the worked acceptance example end-to-end across service update, apply, export (formatVersion 8), and restore", async () => {
			const { budgetId, add } = seedBudget();
			const groceries = add.category("Groceries");
			const dining = add.category("Dining");
			const ruleId = generateId();
			db.insert(schema.transactionRule)
				.values({
					id: ruleId,
					budgetId,
					name: "Original",
					priority: 0,
					enabled: false,
					stopProcessing: false,
					hasWarning: true,
					warningMessage: 'Category "Old" was deleted.',
					conditions: [
						{
							field: "category",
							enabled: true,
							operator: "is_not",
							categoryIds: [],
						},
					],
					actions: {
						classification: {
							type: "autoSplit",
							mode: "percent",
							lines: [
								{
									categoryId: "",
									payeeId: null,
									memo: null,
									tagIds: [],
									share: { type: "percent", basisPoints: 5000 },
								},
								{
									categoryId: groceries,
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

			// Metadata-only update succeeds and preserves enabled: false, hasWarning: true.
			const updated = rules.update(
				budgetId,
				ruleId,
				{ name: "Renamed", stopProcessing: true },
				"owner",
			);
			expect(updated).toMatchObject({
				name: "Renamed",
				stopProcessing: true,
				enabled: false,
				hasWarning: true,
			});

			// Partial update fixing only conditions fails because untouched Auto-Split line still has categoryId: "".
			expect(() =>
				rules.update(
					budgetId,
					ruleId,
					{
						conditions: [
							{
								field: "category",
								operator: "is_not",
								categoryIds: [dining],
							},
						],
					},
					"owner",
				),
			).toThrow(
				expect.objectContaining({
					status: 400,
					message: expect.stringContaining(
						"actions.classification.lines.0.categoryId",
					),
				}),
			);

			// Single-rule retroactive preview fails with 422.
			const apply = new TransactionRuleApplyService(db);
			expect(() => apply.preview(budgetId, { ruleId }, "owner")).toThrow(
				expect.objectContaining({ status: 422 }),
			);

			// Export (the current formatVersion) and restore via Migration Import.
			const exported = new ExportService(db).exportBackup(budgetId, ownerId);
			expect(exported.formatVersion).toBe(BACKUP_FORMAT_VERSION);
			const contents = JSON.stringify(exported);

			const preview = await service.preview({ source: SOURCE, contents });
			expect(preview.canCommit).toBe(true);
			expect(preview.warnings).toEqual([]);
			const restored = await restore(contents);

			const ids = restoredNames(restored.id);
			const [restoredRule] = rules.list(restored.id);
			expect(restoredRule).toMatchObject({
				name: "Renamed",
				enabled: false,
				stopProcessing: true,
				hasWarning: true,
				warningMessage: 'Category "Old" was deleted.',
				conditions: [
					{
						field: "category",
						enabled: true,
						operator: "is_not",
						categoryIds: [],
					},
				],
				actions: {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: "",
								payeeId: null,
								memo: null,
								tagIds: [],
								share: { type: "percent", basisPoints: 5000 },
							},
							{
								categoryId: ids.category("Groceries"),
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
			});
			const serialized = JSON.stringify(restoredRule);
			for (const id of sourceIds(budgetId)) {
				expect(serialized).not.toContain(id);
			}
		});

		it.each([
			["enabled", { enabled: true, hasWarning: true }],
			["unwarned", { enabled: false, hasWarning: false }],
		] as const)(
			"rejects a formatVersion 7 backup with an %s rule containing blank slots",
			async (_label, flags) => {
				const { budgetId, add } = seedBudget();
				const groceries = add.category("Groceries");
				rules.create(
					budgetId,
					{
						name: "Valid",
						conditions: [
							{
								field: "category",
								operator: "is_not",
								categoryIds: [groceries],
							},
						],
						actions: {},
					},
					"owner",
				);
				const backup = JSON.parse(backupOf(budgetId));
				backup.transactionRules[0].conditions[0].categoryIds = [];
				backup.transactionRules[0].enabled = flags.enabled;
				backup.transactionRules[0].hasWarning = flags.hasWarning;

				const preview = await service.preview({
					source: SOURCE,
					contents: JSON.stringify(backup),
				});

				expect(preview.canCommit).toBe(false);
				expect(preview.errors[0]).toContain(
					"Transaction Rules with unresolved references must be disabled and flagged with a warning",
				);
			},
		);

		it.each([
			[
				"empty criterion list",
				(rule: Record<string, unknown>) => {
					(rule.conditions as Array<Record<string, unknown>>)[0].categoryIds =
						[];
				},
			],
			[
				"blank Auto-Split categoryId",
				(rule: Record<string, unknown>, groceries: string) => {
					rule.actions = {
						classification: {
							type: "autoSplit",
							mode: "percent",
							lines: [
								{
									categoryId: "",
									payeeId: null,
									memo: null,
									tagIds: [],
									share: { type: "percent", basisPoints: 5000 },
								},
								{
									categoryId: groceries,
									payeeId: null,
									memo: null,
									tagIds: [],
									share: { type: "percent", basisPoints: 5000 },
								},
							],
						},
						addTagIds: [],
						removeTagIds: [],
					};
				},
			],
		] as const)(
			"rejects a formatVersion 6 backup containing pre-existing %s as damaged",
			async (_label, mutateRule) => {
				const { budgetId, add } = seedBudget();
				const groceries = add.category("Groceries");
				rules.create(
					budgetId,
					{
						name: "Broken v6",
						enabled: false,
						conditions: [
							{
								field: "category",
								operator: "is_not",
								categoryIds: [groceries],
							},
						],
						actions: {},
					},
					"owner",
				);
				const v6 = backupAtVersion(JSON.parse(backupOf(budgetId)), 6);
				const rule = (v6.transactionRules as Array<Record<string, unknown>>)[0];
				rule.enabled = false;
				rule.hasWarning = true;
				rule.warningMessage = "Legacy warning";
				mutateRule(rule, groceries);

				const preview = await service.preview({
					source: SOURCE,
					contents: JSON.stringify(v6),
				});

				expect(preview.canCommit).toBe(false);
				expect(preview.errors).toEqual([
					"This backup is damaged: formatVersion 6 backups can't have Transaction Rules with unresolved blank references.",
				]);
			},
		);
	});

	it("round-trips rules transitioned by un-reassigned Category, Category Group and Tag deletes disabled in Needs Attention with no dead IDs", async () => {
		const { budgetId } = seedBudget();
		const categories = new CategoryService(db);
		const tags = new TagService(db);
		const everyday = categories.createGroup(budgetId, { name: "Everyday" });
		const groceries = categories.createCategory(budgetId, everyday.id, {
			name: "Groceries",
		});
		const dining = categories.createCategory(budgetId, everyday.id, {
			name: "Dining",
		});
		const trips = categories.createGroup(budgetId, { name: "Trips" });
		const flights = categories.createCategory(budgetId, trips.id, {
			name: "Flights",
		});
		const travel = tags.create(budgetId, { name: "Travel" }, "owner");
		const setCategory = rules.create(
			budgetId,
			{
				name: "Set Groceries",
				conditions: [{ field: "memo", operator: "contains", value: "MKT" }],
				actions: {
					classification: { type: "setCategory", categoryId: groceries.id },
				},
			},
			"owner",
		);
		const widening = rules.create(
			budgetId,
			{
				name: "Not flights or travel",
				conditions: [
					{
						field: "category",
						operator: "is_not",
						categoryIds: [flights.id, dining.id],
					},
					{ field: "tags", operator: "has_none", tagIds: [travel.id] },
				],
				actions: { addTagIds: [travel.id] },
			},
			"owner",
		);
		const lossless = rules.create(
			budgetId,
			{
				name: "Dining or groceries",
				conditions: [
					{
						field: "category",
						operator: "is",
						categoryIds: [groceries.id, dining.id],
					},
				],
				actions: { removeTagIds: [travel.id] },
			},
			"owner",
		);
		categories.deleteCategory(budgetId, groceries.id);
		categories.deleteGroup(budgetId, trips.id);
		tags.delete(budgetId, travel.id, "owner");
		const deletedIds = [groceries.id, flights.id, travel.id];
		const transitioned = rules.list(budgetId);
		for (const rule of transitioned) {
			const serialized = JSON.stringify(rule);
			for (const id of deletedIds) expect(serialized).not.toContain(id);
		}

		const contents = backupOf(budgetId);
		const preview = await service.preview({ source: SOURCE, contents });
		expect(preview.canCommit).toBe(true);
		expect(preview.warnings).toEqual([]);
		const restored = await restore(contents);

		const ids = restoredNames(restored.id);
		const byName = new Map(
			rules.list(restored.id).map((rule) => [rule.name, rule]),
		);
		expect(byName.get(setCategory.name)).toMatchObject({
			enabled: false,
			hasWarning: true,
			warningMessage: 'Category "Groceries" was deleted.',
			actions: { classification: { type: "unchanged" } },
		});
		expect(byName.get(widening.name)).toMatchObject({
			enabled: false,
			hasWarning: true,
			warningMessage:
				'Category "Flights" was deleted. Tag "Travel" was deleted.',
			conditions: [
				{
					field: "category",
					operator: "is_not",
					categoryIds: [ids.category("Dining")],
				},
				{ field: "tags", operator: "has_none", tagIds: [] },
			],
			actions: { addTagIds: [] },
		});
		expect(byName.get(lossless.name)).toMatchObject({
			enabled: true,
			hasWarning: false,
			warningMessage: null,
			conditions: [
				{
					field: "category",
					operator: "is",
					categoryIds: [ids.category("Dining")],
				},
			],
			actions: { removeTagIds: [] },
		});
		const restoredJson = JSON.stringify([...byName.values()]);
		for (const id of [...deletedIds, ...sourceIds(budgetId)]) {
			expect(restoredJson).not.toContain(id);
		}
	});

	describe("a backup older than formatVersion 6", () => {
		const SECTIONS = [
			"transactionRules",
			"focusedViews",
			"focusedViewCategories",
			"importMappings",
		];

		function version5Backup(budgetId: string) {
			return backupAtVersion(JSON.parse(backupOf(budgetId)), 5);
		}

		it("still restores, with no rules, views or mappings", async () => {
			const { budgetId } = seedEverything();
			const contents = JSON.stringify(version5Backup(budgetId));

			const preview = await service.preview({ source: SOURCE, contents });
			const restored = await restore(contents);

			expect(preview.canCommit).toBe(true);
			expect(preview.warnings).toEqual([]);
			expect(rules.list(restored.id)).toEqual([]);
			expect(new FocusedViewService(db).list(restored.id)).toEqual([]);
			expect(new ImportService(db).listMappings(restored.id)).toEqual([]);
		});

		it.each(SECTIONS)(
			"is reported as damaged when it has %s",
			async (section) => {
				const { budgetId } = seedEverything();
				const backup = version5Backup(budgetId);
				backup[section] = JSON.parse(backupOf(budgetId))[section];

				const preview = await service.preview({
					source: SOURCE,
					contents: JSON.stringify(backup),
				});

				expect(preview.canCommit).toBe(false);
				expect(preview.errors).toEqual([
					"This backup is damaged: formatVersion 5 backups can't have Transaction Rules, Focused Views or import mappings.",
				]);
			},
		);
	});

	describe("blocks rules, views and mappings the app would never have saved", () => {
		/** The parts of a backup file these tests damage, as plain JSON. */
		interface BackupJson {
			transactionRules: Array<{
				conditions: Array<Record<string, unknown>>;
				actions: Record<string, unknown> & {
					classification: { lines: Array<{ share: Record<string, unknown> }> };
				};
			}>;
			focusedViewCategories: Array<{
				focusedViewId: string;
				categoryId: string;
			}>;
			importMappings: Array<{ columnMap: Record<string, string> }>;
		}

		function damaged(edit: (backup: BackupJson) => void) {
			const { budgetId } = seedEverything();
			const backup = JSON.parse(backupOf(budgetId));
			edit(backup);
			return service.preview({
				source: SOURCE,
				contents: JSON.stringify(backup),
			});
		}

		it("a rule linking to a Goal without saying how", async () => {
			const preview = await damaged((backup) => {
				backup.transactionRules[0].actions.linkGoalId = "goal-1";
			});

			expect(preview.canCommit).toBe(false);
			expect(preview.errors.join()).toContain(
				"Provide linkGoalId and goalLinkKind together",
			);
		});

		it("a rule with no conditions", async () => {
			const preview = await damaged((backup) => {
				backup.transactionRules[0].conditions = [];
			});

			expect(preview.canCommit).toBe(false);
			expect(preview.errors[0]).toMatch(
				/^Transaction Rule "Amazon" isn't one OpenBudget accepts/,
			);
		});

		it("an Auto-Split whose percentages don't add up", async () => {
			const preview = await damaged((backup) => {
				backup.transactionRules[1].actions.classification.lines[0].share.basisPoints = 5000;
			});

			expect(preview.canCommit).toBe(false);
			expect(preview.errors).toEqual([
				'Transaction Rule "Costco split": Auto-Split percentages must total 100% (now 90%).',
			]);
		});

		it("a rule condition with an operator OpenBudget doesn't know", async () => {
			const preview = await damaged((backup) => {
				backup.transactionRules[0].conditions[0].operator = "sounds_like";
			});

			expect(preview.canCommit).toBe(false);
			expect(preview.errors[0]).toMatch(
				/^This backup is damaged: transactionRules\.0\.conditions\.0/,
			);
		});

		it("a Focused View Category whose view is missing", async () => {
			const preview = await damaged((backup) => {
				backup.focusedViewCategories[0].focusedViewId = "missing-view";
			});

			expect(preview.canCommit).toBe(false);
			expect(preview.errors).toEqual([
				"A Focused View Category refers to a missing Focused View (missing-view).",
			]);
		});

		it("a Focused View naming a missing Category", async () => {
			const preview = await damaged((backup) => {
				backup.focusedViewCategories[0].categoryId = "missing-category";
			});

			expect(preview.canCommit).toBe(false);
			expect(preview.errors).toEqual([
				expect.stringMatching(
					/^Focused View "(Food|Both)" refers to a missing Category \(missing-category\)\.$/,
				),
			]);
		});

		it("a CSV import mapping without a date column", async () => {
			const preview = await damaged((backup) => {
				delete backup.importMappings[0].columnMap.date;
			});

			expect(preview.canCommit).toBe(false);
			expect(preview.errors).toEqual([
				'Import mapping "Bank CSV": columnMap.date is required for CSV mappings.',
			]);
		});
	});

	it("scrubs per-split Auto-Split Member Attribution to Shared on export and restores formatVersion 6 backups", async () => {
		const { budgetId, add } = seedBudget();
		const partnerId = insertUser(db, "Partner");
		db.insert(schema.budgetMember)
			.values({
				id: generateId(),
				budgetId,
				userId: partnerId,
				role: "editor",
			})
			.run();
		const food = add.category("Food");
		const gear = add.category("Gear");
		rules.create(
			budgetId,
			{
				name: "Split attribution",
				conditions: [
					{
						field: "originalStatement",
						operator: "contains",
						value: "MARKET",
					},
				],
				actions: {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: food,
								attributedUserId: partnerId,
								share: { type: "percent", basisPoints: 5000 },
							},
							{
								categoryId: gear,
								share: { type: "percent", basisPoints: 5000 },
							},
						],
					},
				},
			},
			"owner",
		);

		const exportedJson = backupOf(budgetId);
		expect(exportedJson).not.toContain(partnerId);
		const restored = await restore(exportedJson);
		const restoredRules = rules.list(restored.id);
		expect(restoredRules).toHaveLength(1);
		if (restoredRules[0].actions.classification.type === "autoSplit") {
			expect(
				restoredRules[0].actions.classification.lines.map(
					(line) => line.attributedUserId,
				),
			).toEqual([null, undefined]);
		} else {
			expect.unreachable();
		}

		// A formatVersion 6 backup without per-split attributedUserId upgrades cleanly.
		const v6 = backupAtVersion(JSON.parse(exportedJson), 6);
		const v6Rules = v6.transactionRules as Array<{
			actions: { classification: { lines: Array<Record<string, unknown>> } };
		}>;
		for (const line of v6Rules[0].actions.classification.lines) {
			delete line.attributedUserId;
		}
		const restoredV6 = await restore(JSON.stringify(v6));
		expect(rules.list(restoredV6.id)).toHaveLength(1);
	});

	it("omits memberAttribution-only rules, disables widened multi-condition rules, and strips the widened-member warning suffix on export and restore", async () => {
		const { budgetId, add } = seedBudget();
		const activePartnerId = insertUser(db, "Active Partner");
		const removedPartnerId = insertUser(db, "Former Partner");
		const members = new MemberService(db);
		db.insert(schema.budgetMember)
			.values({
				id: generateId(),
				budgetId,
				userId: activePartnerId,
				role: "editor",
			})
			.run();
		const removedMember = members.addByEmail(budgetId, {
			email:
				db
					.select({ email: schema.user.email })
					.from(schema.user)
					.where(eq(schema.user.id, removedPartnerId))
					.get()?.email ?? "",
			role: "editor",
		});
		const food = add.category("Food");

		// 1. Active memberAttribution-only rule: omitted on export so restore doesn't fail conditions.min(1).
		rules.create(
			budgetId,
			{
				name: "Active member only",
				conditions: [
					{
						field: "memberAttribution",
						operator: "is",
						userIds: [activePartnerId],
					},
				],
				actions: { classification: { type: "setCategory", categoryId: food } },
			},
			"owner",
		);
		// 2. Removed memberAttribution-only rule: fallBackRulesNamingMember leaves conditions: [] + widening warning.
		rules.create(
			budgetId,
			{
				name: "Removed member only",
				conditions: [
					{
						field: "memberAttribution",
						operator: "is",
						userIds: [removedPartnerId],
					},
				],
				actions: { classification: { type: "setCategory", categoryId: food } },
			},
			"owner",
		);
		// 3. Active multi-condition rule with memberAttribution: disabled on export so it doesn't silently widen.
		rules.create(
			budgetId,
			{
				name: "Active member + memo",
				conditions: [
					{ field: "memo", operator: "contains", value: "ACTIVE" },
					{
						field: "memberAttribution",
						operator: "is",
						userIds: [activePartnerId],
					},
				],
				actions: { classification: { type: "setCategory", categoryId: food } },
			},
			"owner",
		);
		// 4. Removed multi-condition rule: fallBackRulesNamingMember appended both sentences; export/restore strips both.
		rules.create(
			budgetId,
			{
				name: "Removed member + memo",
				conditions: [
					{ field: "memo", operator: "contains", value: "REMOVED" },
					{
						field: "memberAttribution",
						operator: "is",
						userIds: [removedPartnerId],
					},
				],
				actions: { classification: { type: "setCategory", categoryId: food } },
			},
			"owner",
		);
		// 5. Mixed Fresh Start + removed member widening warning: keeps only the Fresh Start warning.
		const mixedRule = rules.create(
			budgetId,
			{
				name: "Fresh Start + removed member + memo",
				conditions: [
					{ field: "memo", operator: "contains", value: "MIXED" },
					{
						field: "memberAttribution",
						operator: "is",
						userIds: [removedPartnerId],
					},
				],
				actions: { classification: { type: "setCategory", categoryId: food } },
			},
			"owner",
		);
		db.update(schema.transactionRule)
			.set({
				hasWarning: true,
				warningMessage: "Not carried over by Fresh Start.",
			})
			.where(eq(schema.transactionRule.id, mixedRule.id))
			.run();

		members.remove(budgetId, removedMember.id);

		const exportedJson = backupOf(budgetId);
		expect(exportedJson).not.toContain(activePartnerId);
		expect(exportedJson).not.toContain(removedPartnerId);
		expect(exportedJson).not.toContain("Former Partner");
		expect(exportedJson).not.toContain(
			"The rule is off because its criteria named this member.",
		);

		const preview = await service.preview({
			source: SOURCE,
			contents: exportedJson,
		});
		expect(preview.canCommit).toBe(true);
		expect(preview.warnings).toEqual([]);
		expect(preview.counts?.transactionRules).toBe(3);

		const restored = await restore(exportedJson);
		expect(
			rules.list(restored.id).map((rule) => ({
				name: rule.name,
				enabled: rule.enabled,
				conditionFields: rule.conditions.map((c) => c.field),
				hasWarning: rule.hasWarning,
				warningMessage: rule.warningMessage,
			})),
		).toEqual([
			{
				name: "Active member + memo",
				enabled: false,
				conditionFields: ["memo"],
				hasWarning: false,
				warningMessage: null,
			},
			{
				name: "Removed member + memo",
				enabled: false,
				conditionFields: ["memo"],
				hasWarning: false,
				warningMessage: null,
			},
			{
				name: "Fresh Start + removed member + memo",
				enabled: false,
				conditionFields: ["memo"],
				hasWarning: true,
				warningMessage: "Not carried over by Fresh Start.",
			},
		]);

		// An un-scrubbed backup file with raw memberAttribution criteria and widening warning text also reconciles cleanly.
		const unscrubbed = JSON.parse(exportedJson);
		unscrubbed.transactionRules.unshift({
			id: "raw-member-only",
			name: "Raw member only",
			priority: -1,
			enabled: true,
			stopProcessing: false,
			conditions: [
				{
					field: "memberAttribution",
					operator: "is",
					userIds: ["legacy-user"],
				},
			],
			actions: unscrubbed.transactionRules[0].actions,
			hasWarning: false,
			warningMessage: null,
		});
		unscrubbed.transactionRules[1] = {
			...unscrubbed.transactionRules[1],
			enabled: true,
			conditions: [
				...unscrubbed.transactionRules[1].conditions,
				{
					field: "memberAttribution",
					operator: "is",
					userIds: ["legacy-user"],
				},
			],
			hasWarning: true,
			warningMessage:
				'Member "Legacy Member" was removed from this Budget. The rule is off because its criteria named this member.',
		};
		const unscrubbedContents = JSON.stringify(unscrubbed);
		const unscrubbedPreview = await service.preview({
			source: SOURCE,
			contents: unscrubbedContents,
		});
		expect(unscrubbedPreview.canCommit).toBe(true);
		expect(unscrubbedPreview.warnings).toEqual([
			{
				code: "transaction_rules_dropped",
				message:
					"A Transaction Rule wasn't restored: \"Raw member only\" matched only on Member Attribution, which backups don't include. Create it again in the new Budget.",
			},
		]);
		const restoredUnscrubbed = await restore(unscrubbedContents);
		expect(rules.list(restoredUnscrubbed.id)[0]).toMatchObject({
			name: "Active member + memo",
			enabled: false,
			hasWarning: false,
			warningMessage: null,
		});
	});
});
