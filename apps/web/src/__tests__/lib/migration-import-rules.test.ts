import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import { MigrationImportService } from "@/lib/migration/migration-import-service";
import { CategoryService } from "@/lib/services/category-service";
import { ExportService } from "@/lib/services/export-service";
import { FocusedViewService } from "@/lib/services/focused-view-service";
import { ImportService } from "@/lib/services/import-service";
import { MemberService } from "@/lib/services/member-service";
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

	it("restores the AMZN rule and the Shopping Focused View so they work on the restored rows", () => {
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

		const restored = restore(backupOf(budgetId));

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

	it("keeps the cascade order, flags and every reference kind, mapped to the restored rows", () => {
		const { budgetId } = seedEverything();

		const restored = restore(backupOf(budgetId));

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

	it("strips removed-member warnings and clears Needs Attention unless other warnings remain", () => {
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

		const restored = restore(backup);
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
		const restoredUnscrubbed = restore(JSON.stringify(unscrubbed));
		expect(rules.list(restoredUnscrubbed.id)[0]).toMatchObject({
			name: "Partner review only",
			hasWarning: false,
			warningMessage: null,
		});
	});

	it("counts rules, Focused Views and import mappings in the preview", () => {
		const { budgetId } = seedEverything();

		const preview = service.preview({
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

	it("drops a rule that names a Category deleted before the backup, and says so", () => {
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
		new CategoryService(db).deleteCategory(budgetId, gone);
		const contents = backupOf(budgetId);

		const preview = service.preview({ source: SOURCE, contents });
		const restored = restore(contents);

		expect(preview.canCommit).toBe(true);
		expect(preview.warnings).toEqual([
			{
				code: "transaction_rules_dropped",
				message: `A Transaction Rule wasn't restored: "Stale" names a Payee, Category, Tag or account the backup doesn't have: it was deleted, or a Fresh Start didn't carry it over. Create it again in the new Budget.`,
			},
		]);
		expect(preview.counts?.transactionRules).toBe(1);
		expect(rules.list(restored.id).map(({ name }) => name)).toEqual(["Kept"]);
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

		it("still restores, with no rules, views or mappings", () => {
			const { budgetId } = seedEverything();
			const contents = JSON.stringify(version5Backup(budgetId));

			const preview = service.preview({ source: SOURCE, contents });
			const restored = restore(contents);

			expect(preview.canCommit).toBe(true);
			expect(preview.warnings).toEqual([]);
			expect(rules.list(restored.id)).toEqual([]);
			expect(new FocusedViewService(db).list(restored.id)).toEqual([]);
			expect(new ImportService(db).listMappings(restored.id)).toEqual([]);
		});

		it.each(SECTIONS)("is reported as damaged when it has %s", (section) => {
			const { budgetId } = seedEverything();
			const backup = version5Backup(budgetId);
			backup[section] = JSON.parse(backupOf(budgetId))[section];

			const preview = service.preview({
				source: SOURCE,
				contents: JSON.stringify(backup),
			});

			expect(preview.canCommit).toBe(false);
			expect(preview.errors).toEqual([
				"This backup is damaged: formatVersion 5 backups can't have Transaction Rules, Focused Views or import mappings.",
			]);
		});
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

		it("a rule using a feature that hasn't shipped", () => {
			const preview = damaged((backup) => {
				backup.transactionRules[0].actions.linkGoalId = "goal-1";
			});

			expect(preview.canCommit).toBe(false);
			expect(preview.errors).toEqual([
				'Transaction Rule "Amazon" uses Link to Goal, which isn\'t available yet.',
			]);
		});

		it("a rule with no conditions", () => {
			const preview = damaged((backup) => {
				backup.transactionRules[0].conditions = [];
			});

			expect(preview.canCommit).toBe(false);
			expect(preview.errors[0]).toMatch(
				/^Transaction Rule "Amazon" isn't one OpenBudget accepts/,
			);
		});

		it("an Auto-Split whose percentages don't add up", () => {
			const preview = damaged((backup) => {
				backup.transactionRules[1].actions.classification.lines[0].share.basisPoints = 5000;
			});

			expect(preview.canCommit).toBe(false);
			expect(preview.errors).toEqual([
				'Transaction Rule "Costco split": Auto-Split percentages must total 100% (now 90%).',
			]);
		});

		it("a rule condition with an operator OpenBudget doesn't know", () => {
			const preview = damaged((backup) => {
				backup.transactionRules[0].conditions[0].operator = "sounds_like";
			});

			expect(preview.canCommit).toBe(false);
			expect(preview.errors[0]).toMatch(
				/^This backup is damaged: transactionRules\.0\.conditions\.0/,
			);
		});

		it("a Focused View Category whose view is missing", () => {
			const preview = damaged((backup) => {
				backup.focusedViewCategories[0].focusedViewId = "missing-view";
			});

			expect(preview.canCommit).toBe(false);
			expect(preview.errors).toEqual([
				"A Focused View Category refers to a missing Focused View (missing-view).",
			]);
		});

		it("a Focused View naming a missing Category", () => {
			const preview = damaged((backup) => {
				backup.focusedViewCategories[0].categoryId = "missing-category";
			});

			expect(preview.canCommit).toBe(false);
			expect(preview.errors).toEqual([
				expect.stringMatching(
					/^Focused View "(Food|Both)" refers to a missing Category \(missing-category\)\.$/,
				),
			]);
		});

		it("a CSV import mapping without a date column", () => {
			const preview = damaged((backup) => {
				delete backup.importMappings[0].columnMap.date;
			});

			expect(preview.canCommit).toBe(false);
			expect(preview.errors).toEqual([
				'Import mapping "Bank CSV": columnMap.date is required for CSV mappings.',
			]);
		});
	});
});
