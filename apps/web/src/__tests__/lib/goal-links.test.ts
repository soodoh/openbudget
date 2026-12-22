import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode } from "@/lib/contracts/common";
import type {
	CreateTransactionInput,
	TransactionDto,
} from "@/lib/contracts/ledger";
import { NO_REPORT_FILTERS } from "@/lib/contracts/report-filters";
import { monthsReportPeriod } from "@/lib/contracts/report-period";
import { ExportService } from "@/lib/services/export-service";
import { ForecastActualService } from "@/lib/services/forecast-actual-service";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { ForecastRolloverService } from "@/lib/services/forecast-rollover-settings";
import { GoalService } from "@/lib/services/goal-service";
import {
	type EffectiveLedgerLineItem,
	loadBudgetLedgerContext,
	loadOnBudgetVisibleNormalLineItems,
} from "@/lib/services/ledger-line-items";
import { ReportService } from "@/lib/services/report-service";
import { classifyReportLine } from "@/lib/services/reports/classify-report-line";
import { TransactionRuleApplyService } from "@/lib/services/transaction-rule-apply-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { asSaveUp } from "../goal-fixture";
import { createTestDb } from "../test-utils";

const NOW = new Date("2026-05-20T12:00:00Z");
const MONTH = "2026-05";

describe("Goal links on transactions and split lines", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let transactions: TransactionService;
	let goals: GoalService;
	let actuals: ForecastActualService;
	let planning: ForecastPlanningService;

	function seedBudget(budgetId: string, mode: BudgetMode) {
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: budgetId,
				currency: "USD",
				mode,
				forecastLayout: "category",
				timezone: "UTC",
				createdBy: "alex",
			})
			.run();
		db.insert(schema.financialAccount)
			.values([
				{
					id: `${budgetId}-savings`,
					budgetId,
					name: "High-Yield Savings",
					type: "savings",
					onBudget: true,
				},
				{
					id: `${budgetId}-checking`,
					budgetId,
					name: "Checking",
					type: "checking",
					onBudget: true,
				},
				{
					id: `${budgetId}-card`,
					budgetId,
					name: "Sapphire Preferred",
					type: "credit_card",
					onBudget: true,
				},
			])
			.run();
		db.insert(schema.categoryGroup)
			.values({
				id: `${budgetId}-living`,
				budgetId,
				name: "Living",
				kind: "expense",
			})
			.run();
		db.insert(schema.category)
			.values(
				["travel", "dining"].map((name) => ({
					id: `${budgetId}-${name}`,
					groupId: `${budgetId}-living`,
					name,
				})),
			)
			.run();
	}

	beforeEach(() => {
		db = createTestDb();
		transactions = new TransactionService(db);
		goals = new GoalService(db);
		actuals = new ForecastActualService(db);
		planning = new ForecastPlanningService(db);
		db.insert(schema.user)
			.values({ id: "alex", name: "Alex", email: "alex@example.com" })
			.run();
		seedBudget("fc", "forecast");
		seedBudget("zb", "zero_based");
	});

	function createGoal(name = "Japan Trip", budgetId = "fc") {
		return goals.create(
			budgetId,
			{
				name,
				targetAmount: 800_000,
				targetDate: "2027-04-30",
				monthlyPlanned: 35_000,
				expectedAnnualGrowthBps: 0,
			},
			"owner",
			NOW,
		).id;
	}

	/** A `pay_down` Goal, which has no create API yet. */
	function insertPayDownGoal() {
		db.insert(schema.goal)
			.values({
				id: "pay-down",
				budgetId: "fc",
				kind: "pay_down",
				name: "Card Freedom",
				targetAmount: 100_000,
			})
			.run();
		return "pay-down";
	}

	function addTransaction(
		overrides: Partial<CreateTransactionInput> = {},
		budgetId = "fc",
	): TransactionDto {
		return transactions.create(budgetId, {
			accountId: `${budgetId}-card`,
			date: "2026-05-14",
			amount: -142_000,
			categoryId: `${budgetId}-travel`,
			...overrides,
		});
	}

	function actual(categoryId = "fc-travel") {
		const [month] = actuals.getMonthlyActuals("fc", MONTH, MONTH).months;
		return month.categories.find((row) => row.categoryId === categoryId)
			?.actual;
	}

	/** Lines saved together sort by ID, so find one by its Category. */
	function lineOf(tx: TransactionDto, category: "travel" | "dining") {
		const line = tx.splits.find(
			({ categoryId }) => categoryId === `fc-${category}`,
		);
		if (!line) throw new Error(`Expected a ${category} split line`);
		return line;
	}

	const projection = (goalId: string) =>
		asSaveUp(goals.get("fc", goalId, NOW)).projection;

	it("excludes a goal-funded card purchase from Actual and lowers Net Funded (worked example)", () => {
		const goalId = createGoal();
		transactions.create("fc", {
			accountId: "fc-savings",
			date: "2026-04-01",
			amount: 1_000_000,
		});
		goals.setAllocation(
			"fc",
			goalId,
			"fc-savings",
			{ allocationMode: "fixed_amount", allocatedAmount: 450_000 },
			"owner",
			NOW,
		);
		expect(projection(goalId)).toMatchObject({
			netFunded: 450_000,
			projectedAtTarget: 835_000,
			status: "on_track",
		});

		const flight = addTransaction();
		addTransaction({ date: "2026-05-16", amount: -68_000 });
		const deposit = addTransaction({
			accountId: "fc-savings",
			date: "2026-05-18",
			amount: 50_000,
			categoryId: null,
		});
		expect(actual()).toBe(210_000);

		const linked = transactions.update("fc", flight.id, {
			goalId,
			goalLinkKind: "spend_from_goal",
		});
		expect(linked).toMatchObject({ goalId, goalLinkKind: "spend_from_goal" });
		transactions.update("fc", deposit.id, {
			goalId,
			goalLinkKind: "contribution",
		});

		expect(actual()).toBe(68_000);
		expect(projection(goalId)).toMatchObject({
			allocated: 450_000,
			contributionsLinked: 50_000,
			spendFromGoal: 142_000,
			netFunded: 358_000,
			projectedAtTarget: 743_000,
			status: "at_risk",
		});

		transactions.update("fc", flight.id, { goalId: null, goalLinkKind: null });
		expect(actual()).toBe(210_000);
		expect(projection(goalId)).toMatchObject({
			spendFromGoal: 0,
			netFunded: 500_000,
			status: "ahead",
		});
	});

	it("keeps goal-funded purchases out of Rollover Remaining, this month and carried forward", () => {
		const goalId = createGoal();
		const target = { kind: "category", categoryId: "fc-travel" } as const;
		planning.setPlanned(
			"fc",
			{ target, month: MONTH, amount: 100_000, applyToFuture: true },
			"owner",
		);
		new ForecastRolloverService(db).setRollover(
			"fc",
			{ target, enabled: true, startMonth: MONTH, startBalance: 0 },
			"owner",
			NOW,
		);
		addTransaction({ goalId, goalLinkKind: "spend_from_goal" });
		addTransaction({ amount: -30_000 });

		const travel = (month: string) =>
			planning.getMonth("fc", month).rows.find(({ name }) => name === "travel");
		expect(travel(MONTH)).toMatchObject({ actual: 30_000, remaining: 70_000 });
		expect(travel("2026-06")).toMatchObject({
			rolloverCarry: 70_000,
			remaining: 170_000,
		});
	});

	it("links split lines on their own, leaving their siblings in Actual", () => {
		const goalId = createGoal();
		const split = addTransaction({
			categoryId: null,
			splits: [
				{
					categoryId: "fc-travel",
					amount: -100_000,
					goalId,
					goalLinkKind: "spend_from_goal",
				},
				{ categoryId: "fc-dining", amount: -42_000 },
			],
		});

		expect(split.goalId).toBeNull();
		const travel = lineOf(split, "travel");
		const dining = lineOf(split, "dining");
		expect(travel).toMatchObject({ goalId, goalLinkKind: "spend_from_goal" });
		expect(dining).toMatchObject({ goalId: null, goalLinkKind: null });
		expect(actual()).toBe(0);
		expect(actual("fc-dining")).toBe(42_000);
		expect(projection(goalId).spendFromGoal).toBe(100_000);

		// Editing another field through the split draft keeps the line's link.
		const edited = transactions.update("fc", split.id, {
			splits: [
				{ id: travel.id, categoryId: "fc-travel", amount: -100_000 },
				{
					id: dining.id,
					categoryId: "fc-dining",
					amount: -42_000,
					memo: "Dinner",
				},
			],
		});
		expect(lineOf(edited, "dining").memo).toBe("Dinner");
		expect(lineOf(edited, "travel")).toMatchObject({
			goalId,
			goalLinkKind: "spend_from_goal",
		});

		transactions.update("fc", split.id, {
			splits: [
				{
					id: travel.id,
					categoryId: "fc-travel",
					amount: -100_000,
					goalId: null,
					goalLinkKind: null,
				},
				{ id: dining.id, categoryId: "fc-dining", amount: -42_000 },
			],
		});
		expect(actual()).toBe(100_000);
		expect(projection(goalId).spendFromGoal).toBe(0);
	});

	it("moves links to split lines: a split transaction can't have its own", () => {
		const goalId = createGoal();
		const link = { goalId, goalLinkKind: "spend_from_goal" } as const;
		const lines = [
			{ categoryId: "fc-travel", amount: -100_000 },
			{ categoryId: "fc-dining", amount: -42_000 },
		];
		expect(() =>
			addTransaction({ categoryId: null, splits: lines, ...link }),
		).toThrow(expect.objectContaining({ status: 422 }));

		const flight = addTransaction(link);
		const split = transactions.update("fc", flight.id, {
			categoryId: null,
			splits: lines,
		});
		expect(split).toMatchObject({ goalId: null, goalLinkKind: null });
		expect(lineOf(split, "travel")).toMatchObject(link);
		expect(lineOf(split, "dining")).toMatchObject(link);
		expect(projection(goalId).spendFromGoal).toBe(142_000);
		expect(actual()).toBe(0);
		expect(actual("fc-dining")).toBe(0);
	});

	it("splits a linked transaction with an explicit unlink or an inflow line, which don't take its link", () => {
		const goalId = createGoal();
		const link = { goalId, goalLinkKind: "spend_from_goal" } as const;
		const unlink = { goalId: null, goalLinkKind: null };
		const flight = addTransaction(link);
		const split = transactions.update("fc", flight.id, {
			splits: [
				{ categoryId: "fc-travel", amount: -100_000, ...unlink },
				{ categoryId: "fc-dining", amount: -50_000 },
				{ amount: 8_000 },
			],
		});
		expect(lineOf(split, "travel")).toMatchObject(unlink);
		expect(lineOf(split, "dining")).toMatchObject(link);
		expect(split.splits.find(({ amount }) => amount > 0)).toMatchObject(unlink);
		expect(projection(goalId).spendFromGoal).toBe(50_000);

		const other = addTransaction(link);
		const unlinked = transactions.update("fc", other.id, {
			...unlink,
			splits: [
				{ categoryId: "fc-travel", amount: -100_000 },
				{ categoryId: "fc-dining", amount: -42_000 },
			],
		});
		expect(lineOf(unlinked, "travel")).toMatchObject(unlink);
		expect(projection(goalId).spendFromGoal).toBe(50_000);
	});

	it("splits a purchase whose Goal was archived since, keeping the link", () => {
		const goalId = createGoal();
		const otherId = createGoal("Old Vacation");
		const link = { goalId, goalLinkKind: "spend_from_goal" } as const;
		const flight = addTransaction(link);
		for (const id of [goalId, otherId])
			goals.update("fc", id, { isArchived: true }, "owner", NOW);

		expect(() =>
			transactions.update("fc", flight.id, {
				splits: [{ amount: -142_000, ...link, goalId: otherId }],
			}),
		).toThrow(expect.objectContaining({ status: 422 }));

		// As the Register sends it (explicit links), and as an API client may.
		const split = transactions.update("fc", flight.id, {
			splits: [
				{ categoryId: "fc-travel", amount: -100_000, ...link },
				{ categoryId: "fc-dining", amount: -42_000 },
			],
		});
		expect(lineOf(split, "travel")).toMatchObject(link);
		expect(lineOf(split, "dining")).toMatchObject(link);
		expect(actual()).toBe(0);
	});

	it("links and unlinks a selection in bulk, including every line of a split transaction", () => {
		const goalId = createGoal();
		const flight = addTransaction();
		const split = addTransaction({
			categoryId: null,
			amount: -30_000,
			splits: [
				{ categoryId: "fc-travel", amount: -10_000 },
				{ categoryId: "fc-dining", amount: -20_000 },
			],
		});
		const transactionIds = [flight.id, split.id];

		expect(
			transactions.bulkAction("fc", {
				action: "set_goal_link",
				transactionIds,
				goalId,
				goalLinkKind: "spend_from_goal",
			}),
		).toEqual({ ok: true, count: 2 });
		expect(projection(goalId).spendFromGoal).toBe(172_000);
		expect(actual()).toBe(0);
		expect(actual("fc-dining")).toBe(0);
		expect(transactions.getById("fc", split.id).goalId).toBeNull();
		expect(
			transactions.list("fc", { goalId }).transactions.map(({ id }) => id),
		).toEqual(expect.arrayContaining(transactionIds));

		// One line of the split, leaving the rest of the selection as it was.
		transactions.bulkAction("fc", {
			action: "set_goal_link",
			transactionIds: [split.id],
			splitIds: [lineOf(split, "dining").id],
			goalId: null,
			goalLinkKind: null,
		});
		expect(actual("fc-dining")).toBe(20_000);
		expect(projection(goalId).spendFromGoal).toBe(152_000);

		transactions.bulkAction("fc", {
			action: "set_goal_link",
			transactionIds,
			goalId: null,
			goalLinkKind: null,
		});
		expect(projection(goalId).spendFromGoal).toBe(0);
		expect(transactions.list("fc", { goalId }).transactions).toEqual([]);
	});

	it("rejects a whole bulk link when one row can't take it", () => {
		const goalId = createGoal();
		const flight = addTransaction();
		const refund = addTransaction({ amount: 5_000 });
		expect(() =>
			transactions.bulkAction("fc", {
				action: "set_goal_link",
				transactionIds: [flight.id, refund.id],
				goalId,
				goalLinkKind: "spend_from_goal",
			}),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(transactions.getById("fc", flight.id).goalId).toBeNull();

		const other = addTransaction({
			categoryId: null,
			splits: [
				{ categoryId: "fc-travel", amount: -100_000 },
				{ categoryId: "fc-dining", amount: -42_000 },
			],
		});
		expect(() =>
			transactions.bulkAction("fc", {
				action: "set_goal_link",
				transactionIds: [flight.id],
				splitIds: [other.splits[0].id],
				goalId,
				goalLinkKind: "spend_from_goal",
			}),
		).toThrow(expect.objectContaining({ status: 404 }));
	});

	it("rejects mismatched fields, inflows, Pay Down spending, and missing or archived Goals", () => {
		const goalId = createGoal();
		const archivedId = createGoal("Old Vacation");
		goals.update("fc", archivedId, { isArchived: true }, "owner", NOW);
		const payDownId = insertPayDownGoal();
		const flight = addTransaction();
		const deposit = addTransaction({ amount: 10_000, categoryId: null });
		const spend = "spend_from_goal" as const;

		const rejected = [
			[flight.id, { goalId }, 422],
			[flight.id, { goalLinkKind: spend }, 422],
			[flight.id, { goalId, goalLinkKind: null }, 422],
			[flight.id, { goalId: null, goalLinkKind: spend }, 422],
			[deposit.id, { goalId, goalLinkKind: spend }, 422],
			[flight.id, { goalId: payDownId, goalLinkKind: spend }, 422],
			[flight.id, { goalId: archivedId, goalLinkKind: spend }, 422],
			[flight.id, { goalId: "missing", goalLinkKind: spend }, 404],
		] as const;
		for (const [id, draft, status] of rejected) {
			expect(() => transactions.update("fc", id, draft)).toThrow(
				expect.objectContaining({ status }),
			);
			expect(() =>
				transactions.bulkAction("fc", {
					action: "set_goal_link",
					transactionIds: [id],
					...draft,
				}),
			).toThrow(expect.objectContaining({ status }));
		}
		expect(() =>
			addTransaction({
				categoryId: null,
				splits: [
					{ categoryId: "fc-travel", amount: -152_000 },
					{ amount: 10_000, goalId, goalLinkKind: spend },
				],
			}),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(() =>
			transactions.update(
				"fc",
				flight.id,
				{ goalId, goalLinkKind: spend },
				"viewer",
			),
		).toThrow(expect.objectContaining({ status: 403 }));
	});

	it("rejects any Goal link in Zero-Based Mode", () => {
		const goalId = createGoal();
		const flight = addTransaction({}, "zb");
		const link = { goalId, goalLinkKind: "spend_from_goal" } as const;
		const zeroBasedOnly = expect.objectContaining({
			status: 422,
			message: "Goals are only available in Forecast Mode",
		});
		expect(() => addTransaction(link, "zb")).toThrow(zeroBasedOnly);
		expect(() => transactions.update("zb", flight.id, link)).toThrow(
			zeroBasedOnly,
		);
		expect(() =>
			transactions.update("zb", flight.id, {
				categoryId: null,
				splits: [{ amount: -142_000, ...link }],
			}),
		).toThrow(zeroBasedOnly);
		for (const target of [link, { goalId: null, goalLinkKind: null }]) {
			expect(() =>
				transactions.bulkAction("zb", {
					action: "set_goal_link",
					transactionIds: [flight.id],
					...target,
				}),
			).toThrow(zeroBasedOnly);
		}
	});

	it("keeps a link to a Goal archived since, but not on a row that turns into an inflow", () => {
		const goalId = createGoal();
		const flight = addTransaction({ goalId, goalLinkKind: "spend_from_goal" });
		goals.update("fc", goalId, { isArchived: true }, "owner", NOW);

		expect(
			transactions.update("fc", flight.id, { memo: "Tokyo", amount: -140_000 }),
		).toMatchObject({ goalId, memo: "Tokyo" });
		expect(() =>
			transactions.update("fc", flight.id, { amount: 140_000 }),
		).toThrow(expect.objectContaining({ status: 422 }));
	});

	it("won't let a transfer edit turn the other side's Spend from Goal into an inflow", () => {
		const goalId = createGoal();
		const transfer = transactions.create("fc", {
			accountId: "fc-checking",
			date: "2026-05-02",
			amount: 20_000,
			transferAccountId: "fc-savings",
		});
		const otherId = transfer.transferTransactionId ?? "";
		transactions.update("fc", otherId, {
			goalId,
			goalLinkKind: "spend_from_goal",
		});
		expect(() =>
			transactions.update("fc", transfer.id, { amount: -20_000 }),
		).toThrow(expect.objectContaining({ status: 422 }));
	});

	it("copies a link when duplicating, unless its Goal is archived", () => {
		const goalId = createGoal();
		const flight = addTransaction({ goalId, goalLinkKind: "spend_from_goal" });
		const duplicate = () =>
			transactions.bulkAction("fc", {
				action: "duplicate",
				transactionIds: [flight.id],
			});
		duplicate();
		expect(projection(goalId).spendFromGoal).toBe(284_000);

		goals.update("fc", goalId, { isArchived: true }, "owner", NOW);
		duplicate();
		expect(projection(goalId).spendFromGoal).toBe(284_000);
	});

	it("keeps a purchase linked when a Transaction Rule splits it, and Undo restores it", () => {
		const goalId = createGoal();
		const flight = addTransaction({
			memo: "Tokyo",
			goalId,
			goalLinkKind: "spend_from_goal",
		});
		const ruleId = new TransactionRuleService(db).create(
			"fc",
			{
				name: "Split Tokyo",
				conditions: [{ field: "memo", operator: "contains", value: "Tokyo" }],
				actions: {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								share: { type: "percent", basisPoints: 5_000 },
								categoryId: "fc-travel",
							},
							{
								share: { type: "percent", basisPoints: 5_000 },
								categoryId: "fc-dining",
							},
						],
					},
				},
			},
			"owner",
		).id;
		const rules = new TransactionRuleApplyService(db);
		const { previewVersion } = rules.preview("fc", { ruleId }, "owner");
		const { batchId } = rules.apply("fc", { ruleId, previewVersion }, "owner");

		const split = transactions.getById("fc", flight.id);
		expect(split.goalId).toBeNull();
		expect(split.splits).toMatchObject([
			{ goalId, goalLinkKind: "spend_from_goal" },
			{ goalId, goalLinkKind: "spend_from_goal" },
		]);
		expect(projection(goalId).spendFromGoal).toBe(142_000);
		expect(actual()).toBe(0);

		rules.undo("fc", { batchId: batchId ?? "" }, "owner");
		expect(transactions.getById("fc", flight.id)).toMatchObject({
			goalId,
			goalLinkKind: "spend_from_goal",
			splits: [],
		});
		expect(projection(goalId).spendFromGoal).toBe(142_000);
	});

	it("unlinks everything when its Goal is deleted, keeping the ledger", () => {
		const goalId = createGoal();
		const flight = addTransaction({ goalId, goalLinkKind: "spend_from_goal" });
		const split = addTransaction({
			categoryId: null,
			amount: -30_000,
			splits: [
				{
					categoryId: "fc-travel",
					amount: -30_000,
					goalId,
					goalLinkKind: "spend_from_goal",
				},
			],
		});
		expect(actual()).toBe(0);

		goals.delete("fc", goalId, "owner");
		expect(transactions.getById("fc", flight.id)).toMatchObject({
			amount: -142_000,
			goalId: null,
			goalLinkKind: null,
		});
		expect(transactions.getById("fc", split.id).splits).toMatchObject([
			{ amount: -30_000, goalId: null, goalLinkKind: null },
		]);
		expect(actual()).toBe(172_000);
	});

	it("leaves links out of a backup, which has no Goals to restore them to", () => {
		const goalId = createGoal();
		addTransaction({ goalId, goalLinkKind: "spend_from_goal" });
		addTransaction({
			categoryId: null,
			splits: [{ amount: -142_000, goalId, goalLinkKind: "contribution" }],
		});
		const backup = new ExportService(db).exportBackup("fc", "alex");
		expect(backup.transactions).toHaveLength(2);
		expect(backup.splits).toHaveLength(1);
		for (const row of [...backup.transactions, ...backup.splits]) {
			expect(row).not.toHaveProperty("goalId");
			expect(row).not.toHaveProperty("goalLinkKind");
		}
	});

	it("nulls goalId through the foreign key alone, which already ends the exclusion", () => {
		const goalId = createGoal();
		const flight = addTransaction({ goalId, goalLinkKind: "spend_from_goal" });
		db.delete(schema.goal).where(eq(schema.goal.id, goalId)).run();
		expect(transactions.getById("fc", flight.id).goalId).toBeNull();
		expect(actual()).toBe(142_000);
	});

	it("excludes Spend from Goal from Forecast reports unless includeSpendFromGoal is set", () => {
		const goalId = createGoal();
		addTransaction({ goalId, goalLinkKind: "spend_from_goal" });
		addTransaction({ amount: -68_000 });
		const reports = new ReportService(db);
		const period = monthsReportPeriod(MONTH, MONTH);
		expect(reports.getSpendingBreakdown("fc", period).total).toBe(68_000);
		expect(reports.getIncomeExpense("fc", period).rows[0].expenses).toBe(
			68_000,
		);

		expect(
			reports.getDrillDown("fc", period, NO_REPORT_FILTERS, {
				target: { role: "expense", filters: NO_REPORT_FILTERS },
				search: "",
				cursor: null,
			}),
		).toMatchObject({ total: 68_000, count: 1 });

		const { categoryById } = loadBudgetLedgerContext(db, "fc");
		const spend = loadOnBudgetVisibleNormalLineItems(
			db,
			"fc",
			"2026-05-01",
			"2026-05-31",
		).find((line) => line.goalId !== null) as EffectiveLedgerLineItem;
		expect(spend).toMatchObject({ goalId, goalLinkKind: "spend_from_goal" });
		const role = (
			line: EffectiveLedgerLineItem,
			mode: BudgetMode,
			options?: { includeSpendFromGoal: boolean },
		) => classifyReportLine(line, mode, categoryById, options);
		expect(role(spend, "forecast")).toBe("excluded");
		expect(role(spend, "forecast", { includeSpendFromGoal: true })).toBe(
			"expense",
		);
		expect(role({ ...spend, goalLinkKind: "contribution" }, "forecast")).toBe(
			"expense",
		);
		expect(role({ ...spend, goalId: null }, "forecast")).toBe("expense");
		expect(role(spend, "zero_based")).toBe("expense");
	});
});
