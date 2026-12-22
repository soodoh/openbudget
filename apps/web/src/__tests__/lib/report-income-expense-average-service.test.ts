import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode } from "@/lib/contracts/common";
import {
	averagedMonthCount,
	reportAverage,
} from "@/lib/contracts/report-average";
import {
	type ReportDrillDownTargetInput,
	reportDrillDownTargetInput,
} from "@/lib/contracts/report-drill-down";
import { NO_REPORT_FILTERS } from "@/lib/contracts/report-filters";
import type { ReportGroupingMode } from "@/lib/contracts/report-grouping";
import {
	monthsReportPeriod,
	type ReportPeriod,
} from "@/lib/contracts/report-period";
import { ReportService } from "@/lib/services/report-service";
import { createTestDb } from "../test-utils";

const JANUARY_TO_APRIL = monthsReportPeriod("2026-01", "2026-04");

describe("ReportService Income vs. Expense averages and income grouping", () => {
	let db: BunSQLiteDatabase<typeof schema>;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "user", name: "Ana", email: "ana@example.com" })
			.run();
	});

	function createBudget(mode: BudgetMode) {
		db.insert(schema.budget)
			.values({
				id: "budget",
				name: "Budget",
				currency: "USD",
				createdBy: "user",
				timezone: "America/Los_Angeles",
				mode,
			})
			.run();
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
				{ id: "food", budgetId: "budget", name: "Food" },
				{ id: "pay", budgetId: "budget", name: "Pay", kind: "income" },
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: "groceries", groupId: "food", name: "Groceries" },
				{ id: "dining", groupId: "food", name: "Dining" },
				{ id: "salary", groupId: "pay", name: "Salary", sortOrder: 0 },
				{ id: "bonus", groupId: "pay", name: "Bonus", sortOrder: 1 },
			])
			.run();
		db.insert(schema.payee)
			.values([
				{ id: "acme", budgetId: "budget", name: "Acme" },
				{ id: "beta", budgetId: "budget", name: "Beta" },
			])
			.run();
	}

	function addEntry(
		date: string,
		amount: number,
		entry: Partial<typeof schema.transaction.$inferInsert> = {},
	) {
		db.insert(schema.transaction)
			.values({
				id: `${date}-${amount}-${entry.categoryId ?? "none"}`,
				accountId: "checking",
				date,
				amount,
				...entry,
			})
			.run();
	}

	const reports = (now: string) =>
		new ReportService(db, undefined, undefined, () => new Date(now));

	const incomeExpense = (
		period: ReportPeriod,
		grouping?: ReportGroupingMode,
		now = "2026-04-10T19:00:00Z",
	) =>
		reports(now).getIncomeExpense(
			"budget",
			period,
			NO_REPORT_FILTERS,
			grouping,
		);

	it("worked example: averages Groceries and Dining over the ended months, or all four", () => {
		createBudget("zero_based");
		for (const [month, amount] of [
			["01", -60_000],
			["02", -50_000],
			["03", -70_000],
			["04", -10_000],
		] as const) {
			addEntry(`2026-${month}-05`, amount, { categoryId: "groceries" });
		}
		addEntry("2026-02-06", -9_000, { categoryId: "dining" });

		const report = incomeExpense(JANUARY_TO_APRIL);
		expect(report.completedMonths).toBe(3);
		const [food] = report.expenseGroups;
		const figures = (includeCurrentMonth: boolean) =>
			[...food.categories, food].map((row) => [
				row.total,
				reportAverage(
					row.amounts,
					averagedMonthCount(report, includeCurrentMonth),
				),
			]);
		expect(figures(false)).toEqual([
			[9_000, 3_000],
			[190_000, 60_000],
			[199_000, 63_000],
		]);
		expect(figures(true)).toEqual([
			[9_000, 2_250],
			[190_000, 47_500],
			[199_000, 49_750],
		]);
	});

	it.each([
		// Still April 30 in the Budget's timezone.
		["2026-05-01T03:00:00Z", JANUARY_TO_APRIL, 3],
		["2026-05-01T08:00:00Z", JANUARY_TO_APRIL, 4],
		["2026-04-10T19:00:00Z", monthsReportPeriod("2026-04", "2026-04"), 0],
		["2026-04-10T19:00:00Z", monthsReportPeriod("2026-05", "2026-06"), 0],
		["2026-04-10T19:00:00Z", monthsReportPeriod("2026-02", "2026-07"), 2],
	])(
		"counts the months that have ended at %s in the Budget's timezone",
		(now, period, completed) => {
			createBudget("forecast");
			expect(incomeExpense(period, "category", now).completedMonths).toBe(
				completed,
			);
		},
	);

	it("groups Forecast income by Payee without changing totals, and each cell drills down to its amount", () => {
		createBudget("forecast");
		addEntry("2026-01-05", 300_000, { categoryId: "salary", payeeId: "acme" });
		addEntry("2026-02-05", 100_000, { categoryId: "salary", payeeId: "beta" });
		addEntry("2026-02-09", 50_000, { categoryId: "bonus", payeeId: "acme" });
		addEntry("2026-03-05", 2_000);

		const byCategory = incomeExpense(JANUARY_TO_APRIL);
		const byPayee = incomeExpense(JANUARY_TO_APRIL, "payee");

		expect(byCategory.incomeRows.map(({ source, id }) => [source, id])).toEqual(
			[
				["category", "salary"],
				["category", "bonus"],
				["category", null],
			],
		);
		expect(
			byPayee.incomeRows.map(({ source, id, amounts }) => [
				source,
				id,
				amounts,
			]),
		).toEqual([
			["payee", "acme", [300_000, 50_000, 0, 0]],
			["payee", "beta", [0, 100_000, 0, 0]],
			["payee", null, [0, 0, 2_000, 0]],
		]);
		expect(byPayee.total).toEqual(byCategory.total);
		expect(byPayee.rows).toEqual(byCategory.rows);

		const drillDownTotal = (target: ReportDrillDownTargetInput) =>
			reports("2026-04-10T19:00:00Z").getDrillDown(
				"budget",
				JANUARY_TO_APRIL,
				NO_REPORT_FILTERS,
				{
					target: reportDrillDownTargetInput.parse(target),
					search: "",
					cursor: null,
				},
			).total;
		for (const [report, filter] of [
			[byCategory, "categoryIds"],
			[byPayee, "payeeIds"],
		] as const) {
			for (const { id, amounts, total } of report.incomeRows) {
				const target = {
					role: "income" as const,
					filters: { include: { [filter]: [id] } },
				};
				expect(drillDownTotal(target)).toBe(total);
				for (const [index, { month }] of report.rows.entries()) {
					expect(drillDownTotal({ ...target, month })).toBe(amounts[index]);
				}
			}
		}
	});

	it("groups Zero-Based income by Payee whatever grouping is asked for", () => {
		createBudget("zero_based");
		addEntry("2026-01-05", 300_000, { payeeId: "acme" });

		expect(
			incomeExpense(JANUARY_TO_APRIL, "category").incomeRows.map(
				({ source, id }) => [source, id],
			),
		).toEqual([["payee", "acme"]]);
	});
});
