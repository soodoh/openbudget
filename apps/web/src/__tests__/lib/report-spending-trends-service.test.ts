import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode } from "@/lib/contracts/common";
import type { SpendingTrendsReport } from "@/lib/contracts/planning";
import { reportDrillDownTargetInput } from "@/lib/contracts/report-drill-down";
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

const MARCH = monthsReportPeriod("2026-03", "2026-03");

describe.each<BudgetMode>(["zero_based", "forecast"])(
	"ReportService Spending Trends (%s)",
	(mode) => {
		let db: BunSQLiteDatabase<typeof schema>;
		let entries: number;

		beforeEach(() => {
			db = createTestDb();
			entries = 0;
			db.insert(schema.user)
				.values({ id: "user", name: "Ana", email: "ana@example.com" })
				.run();
			db.insert(schema.budget)
				.values({
					id: "budget",
					name: "Home",
					mode,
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
				])
				.run();
			db.insert(schema.categoryGroup)
				.values([
					{
						id: "pay",
						budgetId: "budget",
						name: "Pay",
						kind: "income",
						sortOrder: 0,
					},
					{ id: "food", budgetId: "budget", name: "Food", sortOrder: 1 },
					{ id: "home", budgetId: "budget", name: "Home", sortOrder: 2 },
					{ id: "travel", budgetId: "budget", name: "Travel", sortOrder: 3 },
				])
				.run();
			db.insert(schema.category)
				.values([
					{ id: "salary", groupId: "pay", name: "Salary" },
					{ id: "groceries", groupId: "food", name: "Groceries", sortOrder: 0 },
					{ id: "dining", groupId: "food", name: "Dining", sortOrder: 1 },
					{ id: "rent", groupId: "home", name: "Rent" },
					{ id: "flights", groupId: "travel", name: "Flights" },
				])
				.run();
		});

		function addEntry(
			categoryId: string | null,
			amount: number,
			date = "2026-03-10",
			accountId = "checking",
		) {
			entries += 1;
			db.insert(schema.transaction)
				.values({ id: `entry-${entries}`, accountId, categoryId, amount, date })
				.run();
		}

		/** The ticket's March 2026 ledger. */
		function addWorkedExample() {
			addEntry("groceries", -60_000);
			addEntry("dining", 4_000);
			addEntry("rent", -200_000);
			addEntry("flights", 30_000);
		}

		function trends(
			period: ReportPeriod = MARCH,
			filters: ReportFiltersInput = {},
		): SpendingTrendsReport {
			return new ReportService(db).getSpendingTrends(
				"budget",
				period,
				reportFiltersInput.parse(filters),
			);
		}

		/** Each group's and its Categories' amounts, by name. */
		function amounts({ groups }: SpendingTrendsReport) {
			return Object.fromEntries(
				groups.map((group) => [
					group.name ?? "Uncategorized",
					{
						amounts: group.amounts,
						categories: Object.fromEntries(
							group.categories.map((category) => [
								category.name ?? "Uncategorized",
								category.amounts,
							]),
						),
					},
				]),
			);
		}

		it("nets refunds by Category Group and Category, keeping net refunds negative", () => {
			addWorkedExample();

			const report = trends();

			expect(report.months).toEqual(["2026-03"]);
			expect(report.groups.map(({ name }) => name)).toEqual([
				"Food",
				"Home",
				"Travel",
			]);
			expect(amounts(report)).toEqual({
				Food: {
					amounts: [56_000],
					categories: { Groceries: [60_000], Dining: [-4_000] },
				},
				Home: { amounts: [200_000], categories: { Rent: [200_000] } },
				Travel: { amounts: [-30_000], categories: { Flights: [-30_000] } },
			});
		});

		it("keeps months without spending and reports refund-only months", () => {
			addEntry("groceries", -1_000, "2026-01-15");
			addEntry("groceries", 700, "2026-03-15");
			addEntry("rent", -500, "2026-02-15");
			addEntry("rent", 500, "2026-02-20");

			const report = trends(monthsReportPeriod("2026-01", "2026-04"));

			expect(report.months).toEqual([
				"2026-01",
				"2026-02",
				"2026-03",
				"2026-04",
			]);
			expect(amounts(report)).toEqual({
				Food: {
					amounts: [1_000, 0, -700, 0],
					categories: { Groceries: [1_000, 0, -700, 0] },
				},
			});
		});

		it("lists no groups when nothing was spent, and still has each month", () => {
			addEntry("salary", 100_000);

			const report = trends(monthsReportPeriod("2026-02", "2026-03"));

			expect(report.months).toEqual(["2026-02", "2026-03"]);
			expect(report.groups).toEqual([]);
		});

		it("counts only the days of a month that are in range", () => {
			addEntry("groceries", -100, "2026-01-14");
			addEntry("groceries", -200, "2026-01-15");
			addEntry("groceries", -400, "2026-02-10");
			addEntry("groceries", -800, "2026-02-11");

			const report = trends({
				kind: "fixed",
				startDate: "2026-01-15",
				endDate: "2026-02-10",
			});

			expect(amounts(report).Food?.amounts).toEqual([200, 400]);
		});

		it("puts uncategorized spending last and leaves out uncategorized inflows", () => {
			addEntry("rent", -1_000);
			addEntry(null, -250);
			addEntry(null, 9_000);

			const report = trends();

			expect(report.groups.map(({ id }) => id)).toEqual(["home", null]);
			expect(report.groups[1]).toEqual({
				id: null,
				name: null,
				colorIndex: null,
				amounts: [250],
				categories: [
					{ id: null, name: null, colorIndex: null, amounts: [250] },
				],
			});
		});

		it("applies the filters to groups and Categories alike", () => {
			addWorkedExample();
			addEntry("groceries", -5_000, "2026-03-20", "visa");

			expect(
				amounts(
					trends(MARCH, {
						include: { accountIds: ["visa"] },
					}),
				),
			).toEqual({
				Food: { amounts: [5_000], categories: { Groceries: [5_000] } },
			});
			expect(
				amounts(trends(MARCH, { exclude: { categoryIds: ["groceries"] } }))
					.Food,
			).toEqual({ amounts: [-4_000], categories: { Dining: [-4_000] } });
		});

		it("keeps a group's and a Category's color when a filter removes others", () => {
			addWorkedExample();
			const all = trends();
			const filtered = trends(MARCH, {
				exclude: { categoryIds: ["groceries", "rent"] },
			});

			expect(all.groups.map(({ colorIndex }) => colorIndex)).toEqual([0, 1, 2]);
			expect(filtered.groups.map(({ colorIndex }) => colorIndex)).toEqual([
				0, 2,
			]);
			expect(filtered.groups[0]?.categories[0]).toMatchObject({
				name: "Dining",
				colorIndex: 1,
			});
		});

		it("drills down to the lines behind a group's and a Category's month", () => {
			addWorkedExample();
			addEntry("groceries", -700, "2026-04-02");

			const total = (filters: ReportFiltersInput) =>
				new ReportService(db).getDrillDown(
					"budget",
					monthsReportPeriod("2026-03", "2026-04"),
					reportFiltersInput.parse({}),
					{
						target: reportDrillDownTargetInput.parse({
							role: "expense",
							month: "2026-03",
							filters,
						}),
						search: "",
						cursor: null,
					},
				).total;

			expect(total({ include: { categoryIds: ["groceries"] } })).toBe(60_000);
			expect(total({ include: { categoryGroupIds: ["food"] } })).toBe(56_000);
			expect(total({ include: { categoryGroupIds: ["travel"] } })).toBe(
				-30_000,
			);
			expect(total({})).toBe(226_000);
		});
	},
);
