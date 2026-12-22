import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode } from "@/lib/contracts/common";
import type {
	IncomeExpenseAmounts,
	IncomeExpenseReport,
} from "@/lib/contracts/planning";
import {
	type ReportDrillDownTargetInput,
	reportDrillDownTargetInput,
} from "@/lib/contracts/report-drill-down";
import {
	type ReportFiltersInput,
	reportFiltersInput,
} from "@/lib/contracts/report-filters";
import {
	monthsReportPeriod,
	type ReportPeriod,
} from "@/lib/contracts/report-period";
import { ReportService } from "@/lib/services/report-service";
import { createTestDb } from "../test-utils";

const JANUARY = monthsReportPeriod("2026-01", "2026-01");
const QUARTER = monthsReportPeriod("2026-01", "2026-03");

describe("ReportService Income vs. Expense matrix", () => {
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
				{ id: "visa", budgetId: "budget", name: "Visa", type: "credit_card" },
				{
					id: "house",
					budgetId: "budget",
					name: "House",
					type: "real_estate",
					onBudget: false,
				},
			])
			.run();
		// The Budget's own order is neither alphabetical nor the order of entry.
		db.insert(schema.categoryGroup)
			.values([
				{
					id: "food",
					budgetId: "budget",
					name: "Food",
					sortOrder: 2,
				},
				{ id: "home", budgetId: "budget", name: "Home", sortOrder: 1 },
				{
					id: "pay",
					budgetId: "budget",
					name: "Pay",
					kind: "income",
					sortOrder: 0,
				},
				{ id: "unused", budgetId: "budget", name: "Unused", sortOrder: 3 },
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: "bonus", groupId: "pay", name: "Bonus", sortOrder: 1 },
				{ id: "salary", groupId: "pay", name: "Salary", sortOrder: 0 },
				{ id: "dining", groupId: "food", name: "Dining", sortOrder: 1 },
				{ id: "groceries", groupId: "food", name: "Groceries", sortOrder: 0 },
				{ id: "rent", groupId: "home", name: "Rent", flexBucket: "fixed" },
				{ id: "idle", groupId: "unused", name: "Idle" },
			])
			.run();
		db.insert(schema.payee)
			.values(
				[
					["grandma", "Grandma"],
					["acme", "Acme"],
					["cafe", "Cafe"],
				].map(([id, name]) => ({ id, name, budgetId: "budget" })),
			)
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
		entry: Partial<typeof schema.transaction.$inferInsert> = {},
	) {
		db.insert(schema.transaction)
			.values({
				id,
				accountId: "checking",
				date: "2026-01-10",
				amount,
				...entry,
			})
			.run();
	}

	/** The ticket's January 2026 ledger. */
	function addWorkedExample(salaryCategoryId: string | null) {
		addEntry("paycheck", 400_000, {
			categoryId: salaryCategoryId,
			payeeId: "acme",
		});
		addEntry("present", 20_000, { payeeId: "grandma" });
		addEntry("shop", -60_000, { categoryId: "groceries" });
		addEntry("dinner", -15_000, { categoryId: "dining", payeeId: "cafe" });
		addEntry("dinner-refund", 19_000, {
			categoryId: "dining",
			payeeId: "cafe",
		});
	}

	function matrix(period: ReportPeriod, filters: ReportFiltersInput = {}) {
		return new ReportService(db).getIncomeExpense(
			"budget",
			period,
			reportFiltersInput.parse(filters),
		);
	}

	function drillDown(
		period: ReportPeriod,
		target: ReportDrillDownTargetInput,
		filters: ReportFiltersInput = {},
	) {
		return new ReportService(db).getDrillDown(
			"budget",
			period,
			reportFiltersInput.parse(filters),
			{
				target: reportDrillDownTargetInput.parse(target),
				search: "",
				cursor: null,
			},
		);
	}

	const incomeRows = ({ incomeRows }: IncomeExpenseReport) =>
		incomeRows.map(({ source, id, name, amounts, total }) => [
			source,
			id,
			name,
			amounts,
			total,
		]);

	it.each([
		[
			"forecast",
			"salary",
			[
				["category", "salary", "Salary", [400_000], 400_000],
				["category", null, null, [20_000], 20_000],
			],
		],
		[
			"zero_based",
			null,
			[
				["payee", "acme", "Acme", [400_000], 400_000],
				["payee", "grandma", "Grandma", [20_000], 20_000],
			],
		],
	] as const)(
		"worked example: nets the Dining refund against Food in %s mode",
		(mode, salaryCategoryId, expectedIncome) => {
			setMode(mode);
			addWorkedExample(salaryCategoryId);

			const report = matrix(JANUARY);
			expect(incomeRows(report)).toEqual(expectedIncome);
			expect(report.expenseGroups).toEqual([
				{
					groupId: "food",
					groupName: "Food",
					amounts: [56_000],
					total: 56_000,
					categories: [
						{
							categoryId: "groceries",
							categoryName: "Groceries",
							amounts: [60_000],
							total: 60_000,
						},
						{
							categoryId: "dining",
							categoryName: "Dining",
							amounts: [-4_000],
							total: -4_000,
						},
					],
				},
			]);
			expect(report.uncategorizedExpenses).toBeNull();
			expect(report.rows).toEqual([
				{ month: "2026-01", income: 420_000, expenses: 56_000, net: 364_000 },
			]);
			expect(report.total).toEqual({
				income: 420_000,
				expenses: 56_000,
				net: 364_000,
			});

			const food = drillDown(JANUARY, {
				role: "expense",
				month: "2026-01",
				filters: { include: { categoryGroupIds: ["food"] } },
			});
			expect(food.total).toBe(56_000);
			expect(food.rows.map(({ id }) => id).sort()).toEqual([
				"dinner",
				"dinner-refund",
				"shop",
			]);
		},
	);

	/** Three months with refunds, uncategorized lines and lines that never count. */
	function addQuarter() {
		addWorkedExample("salary");
		const february = { date: "2026-02-03" };
		const march = { date: "2026-03-31" };
		addEntry("bonus", 50_000, { ...march, categoryId: "bonus" });
		addEntry("found", 700, february);
		addEntry("big-present", 900_000, { ...march, payeeId: "grandma" });
		addEntry("rent-1", -100_000, { ...february, categoryId: "rent" });
		addEntry("mystery", -1_250, february);
		// February refunds exceed its Food spending.
		addEntry("shop-refund", 8_000, { ...february, categoryId: "groceries" });
		addEntry("mixed", -5_000, { ...march, payeeId: "cafe" });
		db.insert(schema.transactionSplit)
			.values([
				{
					id: "mixed-food",
					transactionId: "mixed",
					amount: -7_000,
					categoryId: "groceries",
				},
				{ id: "mixed-cash", transactionId: "mixed", amount: 2_000 },
			])
			.run();
		addEntry("hidden", -999, { categoryId: "rent", isHidden: true });
		addEntry("to-house", 8_000, { transferTransactionId: "from-house" });
		addEntry("from-house", -8_000, {
			accountId: "house",
			transferTransactionId: "to-house",
		});
	}

	it("follows the Budget's own order, with Uncategorized last and unused rows left out", () => {
		setMode("forecast");
		addQuarter();

		const report = matrix(QUARTER);
		expect(incomeRows(report)).toEqual([
			["category", "salary", "Salary", [400_000, 0, 0], 400_000],
			["category", "bonus", "Bonus", [0, 0, 50_000], 50_000],
			["category", null, null, [20_000, 700, 902_000], 922_700],
		]);
		expect(
			report.expenseGroups.map(({ groupName, amounts, categories }) => [
				groupName,
				amounts,
				categories.map(({ categoryName }) => categoryName),
			]),
		).toEqual([
			["Home", [0, 100_000, 0], ["Rent"]],
			["Food", [56_000, -8_000, 7_000], ["Groceries", "Dining"]],
		]);
		expect(report.uncategorizedExpenses).toEqual({
			amounts: [0, 1_250, 0],
			total: 1_250,
		});
	});

	it("lists Zero-Based income by Payee, largest first and No Payee last", () => {
		setMode("zero_based");
		addQuarter();

		// The split's inflow carries its parent's Payee. A line in an income
		// Category doesn't count in this mode.
		expect(incomeRows(matrix(QUARTER))).toEqual([
			["payee", "grandma", "Grandma", [20_000, 0, 900_000], 920_000],
			["payee", "cafe", "Cafe", [0, 0, 2_000], 2_000],
			["payee", null, null, [0, 700, 0], 700],
		]);
	});

	const sumAmounts = (rows: IncomeExpenseAmounts[], months: number) => ({
		amounts: Array.from({ length: months }, (_, index) =>
			rows.reduce((sum, { amounts }) => sum + amounts[index], 0),
		),
		total: rows.reduce((sum, { total }) => sum + total, 0),
	});

	it.each([
		["zero_based", {}],
		["forecast", {}],
		["forecast", { exclude: { categoryIds: ["groceries"] } }],
		["forecast", { include: { payeeIds: ["cafe", "acme"] } }],
		["forecast", { include: { flexBuckets: ["fixed"] } }],
		["forecast", { exclude: { flexBuckets: ["fixed"] } }],
		["zero_based", { include: { categoryIds: [null] } }],
		["zero_based", { exclude: { payeeIds: [null] } }],
	] as [BudgetMode, ReportFiltersInput][])(
		"adds up, and every cell drills down to its own amount, in %s mode with filters %j",
		(mode, filters) => {
			setMode(mode);
			addQuarter();
			const report = matrix(QUARTER, filters);
			const months = report.rows.map(({ month }) => month);

			for (const { categories, amounts, total } of report.expenseGroups) {
				expect({ amounts, total }).toEqual(sumAmounts(categories, 3));
			}
			const uncategorized = report.uncategorizedExpenses;
			const sections = {
				income: sumAmounts(report.incomeRows, 3),
				expenses: sumAmounts(
					[...report.expenseGroups, ...(uncategorized ? [uncategorized] : [])],
					3,
				),
			};
			for (const key of ["income", "expenses"] as const) {
				expect(report.rows.map((row) => row[key])).toEqual(
					sections[key].amounts,
				);
				expect(report.total[key]).toBe(sections[key].total);
			}
			for (const figures of [...report.rows, report.total]) {
				expect(figures.net).toBe(figures.income - figures.expenses);
			}

			const cells: [IncomeExpenseAmounts, ReportDrillDownTargetInput][] = [
				...report.incomeRows.map((row): (typeof cells)[number] => [
					row,
					{
						role: "income",
						filters: {
							include:
								row.source === "payee"
									? { payeeIds: [row.id] }
									: { categoryIds: [row.id] },
						},
					},
				]),
				...report.expenseGroups.flatMap((group): typeof cells => [
					[
						group,
						{
							role: "expense",
							filters: { include: { categoryGroupIds: [group.groupId] } },
						},
					],
					...group.categories.map((row): (typeof cells)[number] => [
						row,
						{
							role: "expense",
							filters: { include: { categoryIds: [row.categoryId] } },
						},
					]),
				]),
			];
			if (uncategorized) {
				cells.push([
					uncategorized,
					{ role: "expense", filters: { include: { categoryIds: [null] } } },
				]);
			}
			expect(cells.length).toBeGreaterThan(0);
			for (const [{ amounts, total }, target] of cells) {
				expect(
					months.map(
						(month) => drillDown(QUARTER, { ...target, month }, filters).total,
					),
				).toEqual(amounts);
				expect(drillDown(QUARTER, target, filters).total).toBe(total);
			}
		},
	);

	it("keeps rows whose amounts cancel out in the totals, and drops all-zero ones", () => {
		addEntry("shop", -5_000, { categoryId: "groceries" });
		addEntry("dinner-refund", 5_000, { categoryId: "dining" });
		addEntry("rent", -900, { categoryId: "rent" });
		addEntry("rent-refund", 900, { categoryId: "rent" });

		const report = matrix(JANUARY);
		expect(report.total).toEqual({ income: 0, expenses: 0, net: 0 });
		expect(
			report.expenseGroups.map(({ groupId, total, categories }) => [
				groupId,
				total,
				categories.map((row) => row.total),
			]),
		).toEqual([["food", 0, [5_000, -5_000]]]);
	});
});
