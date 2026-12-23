import { eq, getTableColumns, getTableName, is } from "drizzle-orm";
import {
	getTableConfig,
	type SQLiteColumn,
	SQLiteTable,
	sqliteTable,
	text,
} from "drizzle-orm/sqlite-core";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import {
	type ReportFiltersInput,
	reportFiltersInput,
} from "@/lib/contracts/report-filters";
import type {
	RuleActions,
	RuleCondition,
} from "@/lib/contracts/transaction-rules";
import {
	type RepointableKind,
	repointReferences,
} from "@/lib/services/reference-repointing";
import { createTestDb } from "../test-utils";

const KINDS = ["category", "payee"] as const satisfies RepointableKind[];
const LONG_AGO = new Date("2020-01-01T00:00:00.000Z");

/**
 * The columns `repointReferences` rewrites, by kind. The completeness test seeds
 * each of them, so a column listed here can't go unrepointed.
 */
const REPOINTED_COLUMNS: Record<RepointableKind, SQLiteColumn[]> = {
	category: [
		schema.transaction.categoryId,
		schema.transactionSplit.categoryId,
		schema.scheduledTransaction.categoryId,
		schema.scheduledTransactionSplit.categoryId,
		schema.goalLiabilityLink.expenseCategoryId,
		schema.loanAccountProfile.pairedCategoryId,
		schema.transactionRule.conditions,
		schema.transactionRule.actions,
		schema.savedReport.filters,
	],
	payee: [
		schema.transaction.payeeId,
		schema.transactionSplit.payeeId,
		schema.scheduledTransaction.payeeId,
		schema.scheduledTransactionSplit.payeeId,
		schema.transactionRule.conditions,
		schema.transactionRule.actions,
		schema.savedReport.filters,
	],
};

const PLANNING_DATA =
	"Planning data of the deleted Category, not a reference to it: it cascades away and the survivor keeps its own.";
const NO_LEDGER_ID = "Holds no Category or Payee ID:";

/**
 * Columns that `repointReferences` leaves alone, each with the reason. A foreign
 * key to a Category or Payee, or a JSON column, in `@/db/schema` must be here or
 * in `REPOINTED_COLUMNS`.
 */
const EXCLUDED_COLUMNS: Record<string, string> = {
	// Foreign keys
	"monthly_budget.category_id": PLANNING_DATA,
	"forecast_plan_entry.category_id": PLANNING_DATA,
	"forecast_rollover_move.from_category_id": PLANNING_DATA,
	"forecast_rollover_move.to_category_id": PLANNING_DATA,
	"forecast_rollover_reset.category_id": PLANNING_DATA,
	"target.category_id": PLANNING_DATA,
	"focused_view_category.category_id": "Product decision pending (#550).",
	"payee.auto_category_id": "Product decision pending (#550).",
	"recurring_detection_dismissal.payee_id":
		"Only a hint: a dismissal is keyed by its pattern and outlives the Payee.",
	// JSON columns
	"transaction.transfer_pair_snapshot":
		"What Unlink restores; Unlink drops a Category that no longer exists.",
	"transaction_rule_apply_batch.snapshot": "An Undo record of past state.",
	"transaction.matched_previous_snapshot": `${NO_LEDGER_ID} what Unmatch restores, with the bank's Payee name as text.`,
	"budget.flex_budget_rollover_earlier_periods": `${NO_LEDGER_ID} months and balances.`,
	"category_group.rollover_earlier_periods": `${NO_LEDGER_ID} months and balances.`,
	"category.rollover_earlier_periods": `${NO_LEDGER_ID} months and balances.`,
	"import_mapping.column_map": `${NO_LEDGER_ID} names of file columns.`,
	"bank_connection.sync_state": `${NO_LEDGER_ID} the provider's opaque cursor.`,
	"bank_connection.external_accounts": `${NO_LEDGER_ID} accounts at the provider.`,
	"bank_connection.provider_errors": `${NO_LEDGER_ID} messages from the provider.`,
	"bank_account_link.sync_warnings": `${NO_LEDGER_ID} changes refused on reconciled Transactions.`,
	"user_budget_dashboard_pref.widget_order": `${NO_LEDGER_ID} Dashboard widget names.`,
	"user_budget_dashboard_pref.hidden_widget_ids": `${NO_LEDGER_ID} Dashboard widget names.`,
};

const columnName = (column: SQLiteColumn) =>
	`${getTableName(column.table)}.${column.name}`;

/** Every table `@/db/schema` exports. */
const schemaTables = (): SQLiteTable[] =>
	Object.values(schema).filter((value) => is(value, SQLiteTable));

/** The columns that point at a Category or Payee, or could name one in JSON. */
function possibleReferences(tables: SQLiteTable[]): string[] {
	return tables.flatMap((table) => [
		...getTableConfig(table).foreignKeys.flatMap((foreignKey) => {
			const { columns, foreignTable } = foreignKey.reference();
			return foreignTable === schema.category || foreignTable === schema.payee
				? columns.map(columnName)
				: [];
		}),
		...Object.values(getTableColumns(table))
			.filter((column) => column.dataType === "json")
			.map(columnName),
	]);
}

/**
 * The columns that are not in exactly one of the two lists, lack a reason, or
 * are listed but no longer a possible reference.
 *
 * This can't see an ID kept in a plain text column with no foreign key. Today
 * those are `budget_move_log.source_category_id` and `target_category_id`, which
 * keep historical IDs on purpose.
 */
function referenceCoverageProblems(tables: SQLiteTable[]): string[] {
	const found = new Set(possibleReferences(tables));
	const repointed = new Set(
		KINDS.flatMap((kind) => REPOINTED_COLUMNS[kind]).map(columnName),
	);
	const listed = new Set([...repointed, ...Object.keys(EXCLUDED_COLUMNS)]);
	return [
		...[...found].flatMap((name) => {
			const reason = EXCLUDED_COLUMNS[name];
			if (reason === undefined)
				return repointed.has(name)
					? []
					: [
							`"${name}" may name a Category or Payee: repoint it in repointReferences and seed it here (REPOINTED_COLUMNS), or exclude it in EXCLUDED_COLUMNS with a reason`,
						];
			if (repointed.has(name))
				return [
					`"${name}" is both repointed and excluded: remove it from EXCLUDED_COLUMNS`,
				];
			return reason.trim() ? [] : [`"${name}" needs an exclusion reason`];
		}),
		...[...listed]
			.filter((name) => !found.has(name))
			.map((name) => `"${name}" is stale: it is no longer a reference`),
	];
}

describe("reference coverage of the schema", () => {
	it("repoints or excludes every foreign key and JSON column that could name a Category or Payee", () => {
		expect(referenceCoverageProblems(schemaTables())).toEqual([]);
	});

	it("names an added foreign key and an added JSON column", () => {
		const added = sqliteTable("envelope_note", {
			id: text("id").primaryKey(),
			categoryId: text("category_id").references(() => schema.category.id),
			payeeId: text("payee_id").references(() => schema.payee.id),
			budgetId: text("budget_id").references(() => schema.budget.id),
			links: text("links", { mode: "json" }),
		});

		expect(referenceCoverageProblems([...schemaTables(), added])).toEqual([
			expect.stringContaining('"envelope_note.category_id" may name'),
			expect.stringContaining('"envelope_note.payee_id" may name'),
			expect.stringContaining('"envelope_note.links" may name'),
		]);
	});

	it("names an exclusion whose column is gone", () => {
		expect(
			referenceCoverageProblems(
				schemaTables().filter((table) => table !== schema.importMapping),
			),
		).toEqual([
			'"import_mapping.column_map" is stale: it is no longer a reference',
		]);
	});
});

describe("repointReferences", () => {
	let db: ReturnType<typeof createTestDb>;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		for (const id of ["budget", "elsewhere"]) {
			db.insert(schema.budget)
				.values({ id, name: id, createdBy: "owner" })
				.run();
		}
		db.insert(schema.financialAccount)
			.values({
				id: "checking",
				budgetId: "budget",
				name: "Checking",
				type: "checking",
			})
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{ id: "group", budgetId: "budget", name: "Group" },
				{ id: "income", budgetId: "budget", name: "Income", kind: "income" },
			])
			.run();
		for (const row of ["old", "older", "new", "other"]) {
			db.insert(schema.category)
				.values({ id: `category-${row}`, groupId: "group", name: row })
				.run();
			db.insert(schema.payee)
				.values({ id: `payee-${row}`, budgetId: "budget", name: row })
				.run();
		}
	});

	/** Repoints the named rows of `kind` to its `new` row. */
	function repoint(kind: RepointableKind, ...names: string[]) {
		db.transaction((tx) =>
			repointReferences(
				tx,
				"budget",
				kind,
				names.map((name) => ({ id: `${kind}-${name}`, name })),
				`${kind}-new`,
			),
		);
	}

	function addRule(
		id: string,
		{
			conditions = [],
			actions = {},
			...rest
		}: Partial<Omit<typeof schema.transactionRule.$inferInsert, "actions">> & {
			actions?: Partial<RuleActions>;
		},
	) {
		db.insert(schema.transactionRule)
			.values({
				id,
				budgetId: "budget",
				name: id,
				priority: 0,
				updatedAt: LONG_AGO,
				...rest,
				conditions,
				actions: {
					classification: { type: "unchanged" },
					addTagIds: [],
					removeTagIds: [],
					...actions,
				},
			})
			.run();
	}

	function addReport(
		id: string,
		filters: ReportFiltersInput,
		budgetId = "budget",
	) {
		db.insert(schema.savedReport)
			.values({
				id,
				budgetId,
				name: id,
				reportType: "spending_breakdown",
				dateRangeKind: "relative",
				datePreset: "this_month",
				filters: reportFiltersInput.parse(filters),
				sortOrder: 0,
				updatedAt: LONG_AGO,
			})
			.run();
	}

	/** One of each row with a foreign key to the given Category or Payee. */
	function addForeignKeyRows(name: string) {
		const names = { categoryId: `category-${name}`, payeeId: `payee-${name}` };
		db.insert(schema.transaction)
			.values({
				id: `tx-${name}`,
				accountId: "checking",
				date: "2026-01-01",
				amount: -100,
				...names,
			})
			.run();
		db.insert(schema.transactionSplit)
			.values({
				id: `split-${name}`,
				transactionId: `tx-${name}`,
				amount: -100,
				...names,
			})
			.run();
		db.insert(schema.scheduledTransaction)
			.values({
				id: `schedule-${name}`,
				accountId: "checking",
				frequency: "monthly",
				nextDate: "2026-02-01",
				amount: -100,
				...names,
			})
			.run();
		db.insert(schema.scheduledTransactionSplit)
			.values({
				id: `schedule-split-${name}`,
				scheduledTransactionId: `schedule-${name}`,
				amount: -100,
				...names,
			})
			.run();
		db.insert(schema.goal)
			.values({
				id: `goal-${name}`,
				budgetId: "budget",
				kind: "pay_down",
				name,
				targetAmount: 0,
			})
			.run();
		db.insert(schema.goalLiabilityLink)
			.values({
				id: `link-${name}`,
				goalId: `goal-${name}`,
				accountId: "checking",
				trackingPath: "expense_category",
				expenseCategoryId: names.categoryId,
			})
			.run();
		db.insert(schema.financialAccount)
			.values({
				id: `loan-${name}`,
				budgetId: "budget",
				name,
				type: "loan_auto",
				onBudget: false,
			})
			.run();
		db.insert(schema.loanAccountProfile)
			.values({
				accountId: `loan-${name}`,
				pairedCategoryId: names.categoryId,
			})
			.run();
	}

	const autoSplit = (
		...lines: { categoryId: string; payeeId: string | null }[]
	): RuleActions["classification"] => ({
		type: "autoSplit",
		mode: "percent",
		lines: lines.map((line) => ({
			...line,
			memo: null,
			tagIds: [],
			share: { type: "percent", basisPoints: 10_000 / lines.length },
		})),
	});

	const rulesById = () =>
		Object.fromEntries(
			db
				.select()
				.from(schema.transactionRule)
				.all()
				.map((rule) => [rule.id, rule]),
		);
	const reportsById = () =>
		Object.fromEntries(
			db
				.select()
				.from(schema.savedReport)
				.all()
				.map((report) => [report.id, report]),
		);

	/** Every row of the tables that hold a repointed column. */
	const allRows = () =>
		[
			...new Set(
				KINDS.flatMap((kind) => REPOINTED_COLUMNS[kind]).map(
					({ table }) => table,
				),
			),
		].map((table) => db.select().from(table).all());

	/** The `kind` IDs each repointed column holds, in order. */
	const heldIds = (kind: RepointableKind) =>
		Object.fromEntries(
			REPOINTED_COLUMNS[kind].map((column) => [
				columnName(column),
				JSON.stringify(
					db.select({ value: column }).from(column.table).all(),
				).match(new RegExp(`(?<=")${kind}-\\w+(?=")`, "g")) ?? [],
			]),
		);

	it.each(KINDS)(
		"moves every kind of reference from a replaced %s to the survivor",
		(kind) => {
			addForeignKeyRows("old");
			addRule("split", {
				conditions: [
					{
						field: "category",
						enabled: true,
						operator: "is",
						categoryIds: ["category-old"],
					},
					{
						field: "payee",
						enabled: true,
						operator: "is",
						payeeIds: ["payee-old"],
					},
				],
				actions: {
					setPayeeId: "payee-old",
					classification: autoSplit(
						{ categoryId: "category-old", payeeId: "payee-old" },
						{ categoryId: "category-old", payeeId: null },
					),
				},
			});
			addRule("set-category", {
				actions: {
					classification: { type: "setCategory", categoryId: "category-old" },
				},
			});
			const side = { categoryIds: ["category-old"], payeeIds: ["payee-old"] };
			addReport("report", { include: side, exclude: side });
			const otherKind = kind === "category" ? "payee" : "category";
			const before = heldIds(kind);
			const otherBefore = heldIds(otherKind);
			for (const [column, ids] of Object.entries(before)) {
				expect(new Set(ids), column).toEqual(new Set([`${kind}-old`]));
			}

			repoint(kind, "old");

			const after = heldIds(kind);
			for (const [column, ids] of Object.entries(before)) {
				expect(after[column], column).toEqual(ids.map(() => `${kind}-new`));
			}
			expect(heldIds(otherKind)).toEqual(otherBefore);
		},
	);

	const listCondition = (
		kind: RepointableKind,
		operator: "is" | "is_not",
		names: string[],
	): RuleCondition => {
		const ids = names.map((name) => `${kind}-${name}`);
		return kind === "category"
			? { field: "category", enabled: true, operator, categoryIds: ids }
			: { field: "payee", enabled: true, operator, payeeIds: ids };
	};
	/** The same filter of both sides, by the short row names. */
	const listFilters = (
		kind: RepointableKind,
		include: (string | null)[],
		exclude: (string | null)[],
	): ReportFiltersInput => {
		const field = kind === "category" ? "categoryIds" : "payeeIds";
		const ids = (names: (string | null)[]) =>
			names.map((name) => name && `${kind}-${name}`);
		return {
			include: { [field]: ids(include) },
			exclude: { [field]: ids(exclude) },
		};
	};

	describe.each(KINDS)("with a replaced %s", (kind) => {
		it("lists the survivor once in is and is_not criteria", () => {
			addRule("rule", {
				conditions: [
					listCondition(kind, "is", ["old", "new"]),
					listCondition(kind, "is_not", ["other", "old", "new"]),
				],
			});

			repoint(kind, "old");

			expect(rulesById().rule.conditions).toEqual([
				listCondition(kind, "is", ["new"]),
				listCondition(kind, "is_not", ["other", "new"]),
			]);
		});

		it("keeps a repointed rule's state and warning, and stamps updatedAt", () => {
			const state = {
				enabled: false,
				hasWarning: true,
				warningMessage: 'Tag "Bulk" was deleted.',
			};
			addRule("rule", {
				...state,
				conditions: [listCondition(kind, "is", ["old"])],
			});

			repoint(kind, "old");

			const { rule } = rulesById();
			expect(rule).toMatchObject({
				...state,
				conditions: [listCondition(kind, "is", ["new"])],
			});
			expect(rule.updatedAt.getTime()).toBeGreaterThan(LONG_AGO.getTime());
		});

		it("doesn't write rules and reports that name no replaced row, or another Budget's", () => {
			addRule("unrelated", {
				conditions: [listCondition(kind, "is", ["other", "new"])],
				actions: { setPayeeName: "Someone else" },
			});
			addRule("elsewhere", {
				budgetId: "elsewhere",
				conditions: [listCondition(kind, "is", ["old"])],
				actions: { setPayeeName: "old" },
			});
			addReport("unrelated", listFilters(kind, ["other", null], ["new"]));
			addReport("elsewhere", listFilters(kind, ["old"], []), "elsewhere");
			const before = allRows();

			repoint(kind, "old");

			expect(allRows()).toEqual(before);
		});

		it("repoints both sides of a Saved Report, once each, keeping null values", () => {
			addReport("lists", listFilters(kind, ["old", null, "new"], ["other"]));
			addReport("excluded", listFilters(kind, [], ["other", "old", null]));
			addReport("both sides", listFilters(kind, ["old"], ["new"]));

			repoint(kind, "old");

			const reports = reportsById();
			expect(reports.lists.filters).toEqual(
				reportFiltersInput.parse(listFilters(kind, ["new", null], ["other"])),
			);
			expect(reports.excluded.filters).toEqual(
				reportFiltersInput.parse(listFilters(kind, [], ["other", "new", null])),
			);
			expect(reports["both sides"].filters).toEqual(
				reportFiltersInput.parse(listFilters(kind, ["new"], ["new"])),
			);
		});

		it("folds several replaced rows into the survivor at once", () => {
			addForeignKeyRows("old");
			addForeignKeyRows("older");
			addRule("rule", {
				conditions: [listCondition(kind, "is", ["old", "other", "older"])],
			});
			addReport("report", listFilters(kind, ["older", "other", "old"], []));

			repoint(kind, "old", "older");

			const column = kind === "category" ? "category_id" : "payee_id";
			expect(heldIds(kind)).toEqual({
				[`transaction.${column}`]: [`${kind}-new`, `${kind}-new`],
				[`transaction_split.${column}`]: [`${kind}-new`, `${kind}-new`],
				[`scheduled_transaction.${column}`]: [`${kind}-new`, `${kind}-new`],
				[`scheduled_transaction_split.${column}`]: [
					`${kind}-new`,
					`${kind}-new`,
				],
				...(kind === "category" && {
					"goal_liability_link.expense_category_id": [
						"category-new",
						"category-new",
					],
					// A Category pairs with one loan, so the second stays behind.
					"loan_account_profile.paired_category_id": [
						"category-new",
						"category-older",
					],
				}),
				"transaction_rule.conditions": [`${kind}-new`, `${kind}-other`],
				"transaction_rule.actions": [],
				"saved_report.filters": [`${kind}-new`, `${kind}-other`],
			});
		});

		it("does nothing when no row is replaced", () => {
			addForeignKeyRows("old");
			addRule("rule", { conditions: [listCondition(kind, "is", ["old"])] });
			addReport("report", listFilters(kind, ["old"], []));
			const before = allRows();

			repoint(kind);

			expect(allRows()).toEqual(before);
		});
	});

	it("repoints Set Category, and only the Auto-Split lines that name the replaced Category", () => {
		addRule("set", {
			actions: {
				classification: { type: "setCategory", categoryId: "category-old" },
			},
		});
		addRule("split", {
			actions: {
				classification: autoSplit(
					{ categoryId: "category-old", payeeId: null },
					{ categoryId: "category-other", payeeId: null },
				),
			},
		});

		repoint("category", "old");

		const { set, split } = rulesById();
		expect(set.actions.classification).toEqual({
			type: "setCategory",
			categoryId: "category-new",
		});
		expect(split.actions.classification).toEqual(
			autoSplit(
				{ categoryId: "category-new", payeeId: null },
				{ categoryId: "category-other", payeeId: null },
			),
		);
	});

	it("leaves a liability link on the replaced Category when the survivor isn't an expense Category", () => {
		addForeignKeyRows("old");
		db.update(schema.category)
			.set({ groupId: "income" })
			.where(eq(schema.category.id, "category-new"))
			.run();

		repoint("category", "old");

		expect(heldIds("category")).toMatchObject({
			"transaction.category_id": ["category-new"],
			"goal_liability_link.expense_category_id": ["category-old"],
		});
	});

	it("repoints Set Payee and Auto-Split line Payees, leaving lines with no Payee", () => {
		addRule("rule", {
			actions: {
				setPayeeId: "payee-old",
				classification: autoSplit(
					{ categoryId: "category-other", payeeId: "payee-old" },
					{ categoryId: "category-other", payeeId: null },
				),
			},
		});

		repoint("payee", "old");

		expect(rulesById().rule.actions).toMatchObject({
			setPayeeId: "payee-new",
			classification: autoSplit(
				{ categoryId: "category-other", payeeId: "payee-new" },
				{ categoryId: "category-other", payeeId: null },
			),
		});
	});

	it("turns a Set Payee that names a replaced Payee, in any case, into the survivor's ID", () => {
		addRule("by-name", { actions: { setPayeeName: " OLD " } });

		repoint("payee", "old");

		const { actions } = rulesById()["by-name"];
		expect(actions.setPayeeId).toBe("payee-new");
		expect(actions).not.toHaveProperty("setPayeeName");
	});

	it("leaves a Set Payee whose name matches a replaced Category", () => {
		addRule("by-name", { actions: { setPayeeName: "old" } });
		const before = rulesById();

		repoint("category", "old");

		expect(rulesById()).toEqual(before);
	});
});
