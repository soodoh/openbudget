import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode } from "@/lib/contracts/common";
import {
	NO_REPORT_FILTERS,
	type ReportFiltersInput,
	reportFiltersInput,
} from "@/lib/contracts/report-filters";
import { monthsReportPeriod } from "@/lib/contracts/report-period";
import { ReportService } from "@/lib/services/report-service";
import { loadReportFilter } from "@/lib/services/reports/report-filter";
import {
	loadReportLines,
	type NetFlows,
	type ReportLine,
} from "@/lib/services/reports/report-lines";
import { createTestDb } from "../test-utils";

const MARCH = { startDate: "2026-03-01", endDate: "2026-03-31" };
const FROM_TRIP = { goalId: "trip", goalLinkKind: "spend_from_goal" } as const;

describe("loadReportLines", () => {
	let db: BunSQLiteDatabase<typeof schema>;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "user", name: "Ana", email: "ana@example.com" })
			.run();
		db.insert(schema.budget)
			.values({
				id: "budget",
				name: "Budget",
				currency: "USD",
				mode: "forecast",
				createdBy: "user",
			})
			.run();
		db.insert(schema.financialAccount)
			.values([
				{
					id: "checking",
					budgetId: "budget",
					name: "Checking",
					type: "checking",
				},
				{
					id: "house",
					budgetId: "budget",
					name: "House",
					type: "real_estate",
					onBudget: false,
				},
			])
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{ id: "pay", budgetId: "budget", name: "Pay", kind: "income" },
				{ id: "cards", budgetId: "budget", name: "Cards", kind: "cc_payment" },
				{ id: "living", budgetId: "budget", name: "Living" },
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: "salary", groupId: "pay", name: "Salary" },
				{ id: "bonus", groupId: "pay", name: "Bonus" },
				{ id: "pay-visa", groupId: "cards", name: "Visa" },
				{ id: "groceries", groupId: "living", name: "Groceries" },
				{ id: "dining", groupId: "living", name: "Dining" },
				{ id: "rent", groupId: "living", name: "Rent" },
				{ id: "supplies", groupId: "living", name: "Supplies" },
			])
			.run();
		db.insert(schema.goal)
			.values({
				id: "trip",
				budgetId: "budget",
				name: "Trip",
				kind: "save_up",
				targetAmount: 100_000,
			})
			.run();
	});

	function setMode(mode: BudgetMode) {
		db.update(schema.budget)
			.set({ mode })
			.where(eq(schema.budget.id, "budget"))
			.run();
	}

	function addEntry(
		id: string,
		amount: number,
		categoryId: string | null = null,
		entry: Partial<typeof schema.transaction.$inferInsert> = {},
	) {
		db.insert(schema.transaction)
			.values({
				id,
				accountId: "checking",
				date: "2026-03-10",
				amount,
				categoryId,
				...entry,
			})
			.run();
	}

	/** Moves money from Checking to the Tracking Account. */
	function addTrackingTransfer(id: string, categoryId: string | null) {
		addEntry(id, -4_000, categoryId, { transferTransactionId: `${id}-in` });
		addEntry(`${id}-in`, 4_000, null, {
			accountId: "house",
			transferTransactionId: id,
		});
	}

	const load = (filters: ReportFiltersInput = {}) =>
		loadReportLines(
			db,
			"budget",
			MARCH,
			loadReportFilter(db, "budget", reportFiltersInput.parse(filters)),
		);
	/** Each line's role, under its split line's or transaction's ID. */
	const roles = (lines: readonly ReportLine[]) =>
		Object.fromEntries(
			lines.map(({ splitId, transactionId, role }) => [
				splitId ?? transactionId,
				role,
			]),
		);
	const flows = (net: NetFlows) =>
		Object.fromEntries(
			[...net].map(([id, { amount, count }]) => [id, [amount, count]]),
		);

	it.each([
		["zero_based", {}],
		["forecast", { paycheck: "income" }],
	] as const)("gives each counted line its side in %s mode", (mode, more) => {
		setMode(mode);
		addEntry("inflow", 5_000);
		addEntry("outflow", -3_000);
		addEntry("nothing", 0);
		addEntry("purchase", -2_000, "groceries");
		addEntry("refund", 500, "groceries");
		addEntry("paycheck", 90_000, "salary");
		addEntry("card-payment", -7_000, "pay-visa");
		addTrackingTransfer("uncategorized-transfer", null);
		addTrackingTransfer("categorized-transfer", "rent");

		expect(roles(load().lines)).toEqual({
			inflow: "income",
			outflow: "expense",
			purchase: "expense",
			refund: "expense",
			"categorized-transfer": "expense",
			...more,
		});
	});

	describe("Spend from Goal", () => {
		beforeEach(() => {
			addEntry("flight", -8_000, "dining", FROM_TRIP);
			addEntry("dinner", -1_000, "dining");
			addEntry("contribution", -2_000, "rent", {
				...FROM_TRIP,
				goalLinkKind: "contribution",
			});
		});

		it("is left out of Forecast reports, and listed apart, until included", () => {
			const report = load();
			expect(roles(report.lines)).toEqual({
				dinner: "expense",
				contribution: "expense",
			});
			expect(roles(report.spendFromGoalLeftOut)).toEqual({ flight: "expense" });

			const included = load({ includeSpendFromGoal: true });
			expect(roles(included.lines)).toEqual({
				flight: "expense",
				dinner: "expense",
				contribution: "expense",
			});
			expect(included.spendFromGoalLeftOut).toEqual([]);
		});

		it("is listed only for lines that the filters match and a report could count", () => {
			addEntry("card", -500, "pay-visa", FROM_TRIP);
			expect(roles(load().spendFromGoalLeftOut)).toEqual({ flight: "expense" });
			expect(
				load({ exclude: { categoryIds: ["dining"] } }).spendFromGoalLeftOut,
			).toEqual([]);
		});

		it("counts as spending once its Goal is deleted", () => {
			db.delete(schema.goal).where(eq(schema.goal.id, "trip")).run();
			const report = load();
			expect(roles(report.lines)).toMatchObject({ flight: "expense" });
			expect(report.spendFromGoalLeftOut).toEqual([]);
		});

		it("changes nothing in Zero-Based Mode", () => {
			setMode("zero_based");
			const report = load();
			expect(roles(report.lines)).toMatchObject({ flight: "expense" });
			expect(report.spendFromGoalLeftOut).toEqual([]);
		});
	});

	it("filters a split transaction's lines one by one", () => {
		addEntry("mixed", -5_000);
		db.insert(schema.transactionSplit)
			.values(
				[
					{ id: "food", categoryId: "groceries", amount: -2_000 },
					{ id: "home", categoryId: "rent", amount: -3_000 },
				].map((line) => ({ ...line, transactionId: "mixed" })),
			)
			.run();

		const report = load({ include: { categoryIds: ["rent"] } });
		expect(report.lines).toMatchObject([
			{ transactionId: "mixed", splitId: "home", amount: -3_000 },
		]);
		expect(flows(report.netByCategory("expense").counted)).toEqual({
			rent: [3_000, 1],
		});
	});

	it("nets each side by Category, and leaves out those at zero or less", () => {
		addEntry("paycheck", 90_000, "salary");
		addEntry("bonus", 1_000, "bonus");
		addEntry("bonus-reversal", -1_500, "bonus");
		addEntry("gift", 700);
		addEntry("fee", -250);
		addEntry("groceries", -6_000, "groceries");
		addEntry("groceries-refund", 1_000, "groceries");
		addEntry("rent", -3_000, "rent");
		addEntry("rent-refund", 3_000, "rent");
		addEntry("dinner", -1_000, "dining");
		addEntry("dinner-refund", 5_000, "dining");

		const { netByCategory } = load();
		const income = netByCategory("income");
		expect(flows(income.counted)).toEqual({
			salary: [90_000, 1],
			null: [700, 1],
		});
		expect(flows(income.leftOut)).toEqual({ bonus: [-500, 2] });
		const expense = netByCategory("expense");
		expect(flows(expense.counted)).toEqual({
			null: [250, 1],
			groceries: [5_000, 2],
		});
		expect(flows(expense.leftOut)).toEqual({
			rent: [0, 2],
			dining: [-4_000, 2],
		});
	});

	it("keeps net flows in the order their Categories first appear", () => {
		for (const [index, categoryId] of [
			"supplies",
			"dining",
			"supplies",
			null,
			"groceries",
			"dining",
		].entries()) {
			addEntry(`entry-${index}`, -1_000, categoryId);
		}
		const { lines, netByCategory } = load();
		const firstSeen = [...new Set(lines.map(({ categoryId }) => categoryId))];
		expect(firstSeen).toHaveLength(4);
		expect([...netByCategory("expense").counted.keys()]).toEqual(firstSeen);
	});

	it("lists Positive Inflow Categories largest first, then by name", () => {
		addEntry("rent-refund", 5_000, "rent");
		addEntry("dining-refund", 5_000, "dining");
		addEntry("supplies", -1_000, "supplies");
		addEntry("supplies-refund", 10_000, "supplies");
		// None of these is one: an even Category, income and Uncategorized.
		addEntry("groceries", -2_000, "groceries");
		addEntry("groceries-refund", 2_000, "groceries");
		addEntry("paycheck", 90_000, "salary");
		addEntry("bonus-reversal", -1_500, "bonus");
		addEntry("gift", 700);
		addEntry("fee", -250);

		expect(load().positiveInflowCategories()).toEqual([
			{
				categoryId: "supplies",
				categoryName: "Supplies",
				groupName: "Living",
				amount: 9_000,
			},
			{
				categoryId: "dining",
				categoryName: "Dining",
				groupName: "Living",
				amount: 5_000,
			},
			{
				categoryId: "rent",
				categoryName: "Rent",
				groupName: "Living",
				amount: 5_000,
			},
		]);
	});

	it.each([
		{
			includeSpendFromGoal: false,
			supplies: { leftOut: [-4_000, 2] },
			totalSpending: 9_000,
			positiveInflows: [["supplies", 4_000]],
			spendFromGoalLeftOut: { "goal-supplies": "expense" },
		},
		{
			includeSpendFromGoal: true,
			supplies: { counted: [5_000, 3] },
			totalSpending: 14_000,
			positiveInflows: [],
			spendFromGoalLeftOut: {},
		},
	])(
		"worked example: every report agrees on Total Spending with Include Spend from Goal $includeSpendFromGoal",
		({ includeSpendFromGoal, supplies, totalSpending, ...expected }) => {
			addEntry("paycheck", 100_000, "salary");
			addEntry("groceries", -9_000, "groceries");
			addEntry("supplies", -2_000, "supplies");
			addEntry("supplies-refund", 6_000, "supplies");
			addEntry("goal-supplies", -9_000, "supplies", FROM_TRIP);
			const filters = reportFiltersInput.parse(
				includeSpendFromGoal ? { includeSpendFromGoal } : {},
			);

			const report = load(filters);
			const { counted, leftOut } = report.netByCategory("expense");
			expect({
				counted: flows(counted).supplies,
				leftOut: flows(leftOut).supplies,
			}).toEqual(supplies);
			expect(
				report
					.positiveInflowCategories()
					.map(({ categoryId, amount }) => [categoryId, amount]),
			).toEqual(expected.positiveInflows);
			expect(roles(report.spendFromGoalLeftOut)).toEqual(
				expected.spendFromGoalLeftOut,
			);

			const reports = new ReportService(db);
			const period = monthsReportPeriod("2026-03", "2026-03");
			expect({
				breakdown: reports.getSpendingBreakdown("budget", period, filters)
					.total,
				cashFlow: reports.getCashFlow("budget", period, filters).totalExpenses,
				drillDown: reports.getDrillDown("budget", period, filters, {
					target: { role: "net_spending", filters: NO_REPORT_FILTERS },
					search: "",
					cursor: null,
				}).total,
			}).toEqual({
				breakdown: totalSpending,
				cashFlow: totalSpending,
				drillDown: totalSpending,
			});
		},
	);
});
