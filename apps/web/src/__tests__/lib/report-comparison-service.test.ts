import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import {
	REPORT_COMPARISON_KINDS,
	type ReportComparisonKind,
} from "@/lib/contracts/report-comparison";
import { reportFiltersInput } from "@/lib/contracts/report-filters";
import type { ReportPeriod } from "@/lib/contracts/report-period";
import { generateId } from "@/lib/id";
import { ReportService } from "@/lib/services/report-service";
import { createTestDb } from "../test-utils";

const THIS_MONTH: ReportPeriod = { kind: "relative", preset: "this_month" };

describe("ReportService period comparison", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	const now = () => new Date("2026-03-10T20:00:00Z");
	const reports = () => new ReportService(db, undefined, undefined, now);

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "user", name: "Ana", email: "ana@example.com" })
			.run();
		db.insert(schema.budget)
			.values({
				id: "budget",
				name: "Home",
				currency: "USD",
				timezone: "America/Los_Angeles",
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
				{ id: "cash", budgetId: "budget", name: "Cash", type: "cash" },
				{
					id: "loan",
					budgetId: "budget",
					name: "Loan",
					type: "other_liability",
					onBudget: false,
				},
			])
			.run();
	});

	function addEntry(date: string, amount: number, accountId = "checking") {
		db.insert(schema.transaction)
			.values({ id: generateId(), accountId, date, amount })
			.run();
	}

	/** The issue's ledger, which starts in January 2025. */
	function addWorkedExample() {
		addEntry("2025-01-15", 1000000);
		addEntry("2025-12-05", -20000);
		addEntry("2026-01-10", -30000);
		addEntry("2026-02-01", -40000);
		// The rest of February's $1,400, after the 10th.
		addEntry("2026-02-11", -100000);
		addEntry("2026-03-10", -50000);
	}

	const spending = (
		kind: ReportComparisonKind,
		period: ReportPeriod = THIS_MONTH,
	) =>
		reports().getSpendingBreakdown("budget", period, undefined, kind)
			.comparison;

	it("compares the elapsed days of This Month, and never the rest of an earlier month", () => {
		addWorkedExample();
		// Later in March: in the headline, but not yet elapsed.
		addEntry("2026-03-20", -7000);

		expect(spending("prior_period")).toEqual({
			status: "compared",
			range: { startDate: "2026-03-01", endDate: "2026-03-10" },
			earlierRanges: [{ startDate: "2026-02-01", endDate: "2026-02-10" }],
			current: { total: 50000 },
			earlier: { total: 40000 },
		});
		expect(spending("last_year")).toMatchObject({
			current: { total: 50000 },
			earlier: { total: 0 },
		});
		expect(spending("trailing_average")).toMatchObject({
			current: { total: 50000 },
			earlier: { total: 30000 },
		});
		expect(
			reports().getSpendingBreakdown(
				"budget",
				THIS_MONTH,
				undefined,
				"prior_period",
			).total,
		).toBe(57000);
		expect(
			reports().getSpendingTrends(
				"budget",
				THIS_MONTH,
				undefined,
				"trailing_average",
			).comparison,
		).toMatchObject({
			current: { total: 50000 },
			earlier: { total: 30000 },
		});
	});

	it("applies the filters to both sides", () => {
		addWorkedExample();
		addEntry("2026-02-02", -600, "cash");
		addEntry("2026-03-02", -900, "cash");

		expect(
			reports().getSpendingBreakdown(
				"budget",
				THIS_MONTH,
				reportFiltersInput.parse({ include: { accountIds: ["cash"] } }),
				"prior_period",
			).comparison,
		).toMatchObject({ current: { total: 900 }, earlier: { total: 600 } });
	});

	it("compares income, expenses and net", () => {
		addEntry("2026-02-03", 100000);
		addEntry("2026-02-04", -80000);
		addEntry("2026-03-03", 200000);
		addEntry("2026-03-04", -50000);

		expect(
			reports().getIncomeExpense(
				"budget",
				THIS_MONTH,
				undefined,
				undefined,
				"prior_period",
			).comparison,
		).toMatchObject({
			current: { income: 200000, expenses: 50000, net: 150000 },
			earlier: { income: 100000, expenses: 80000, net: 20000 },
		});
	});

	it("compares Net Worth balances at the end of each period", async () => {
		addEntry("2026-01-05", 100000);
		addEntry("2026-01-05", -40000, "loan");
		addEntry("2026-02-05", 5000);
		// After February 10, so not yet in the compared balance.
		addEntry("2026-02-20", 900000);
		addEntry("2026-03-05", -2000);
		const netWorth = async (
			kind: ReportComparisonKind,
			period: ReportPeriod = THIS_MONTH,
		) =>
			(await reports().getNetWorth("budget", period, undefined, kind))
				.comparison;

		expect(await netWorth("prior_period")).toMatchObject({
			current: { netWorth: 963000, assets: 1003000, liabilities: 40000 },
			earlier: { netWorth: 65000, assets: 105000, liabilities: 40000 },
		});
		// Balances on January 10 alone: the others end before the first entry.
		expect(await netWorth("trailing_average")).toMatchObject({
			earlierRanges: [
				{ startDate: "2026-02-01", endDate: "2026-02-10" },
				{ startDate: "2026-01-01", endDate: "2026-01-10" },
			],
			earlier: { netWorth: 62500, assets: 102500, liabilities: 40000 },
		});
		// An ended range compares the balances on its last day.
		expect(
			await netWorth("prior_period", {
				kind: "fixed",
				startDate: "2026-02-01",
				endDate: "2026-02-28",
			}),
		).toMatchObject({
			current: { netWorth: 965000 },
			earlier: { netWorth: 60000 },
		});
	});

	it("has no earlier data before the first ledger entry or snapshot, or for All Time", () => {
		for (const kind of REPORT_COMPARISON_KINDS) {
			expect(spending(kind)).toEqual({ status: "no_earlier_data" });
		}
		addEntry("2024-01-01", -100);
		addEntry("2026-03-02", -100);
		for (const kind of REPORT_COMPARISON_KINDS) {
			// The ledger covers a year before All Time ends, which still isn't
			// an earlier period.
			expect(spending(kind, { kind: "relative", preset: "all_time" })).toEqual({
				status: "no_earlier_data",
			});
		}
	});

	it("counts an Account Balance Snapshot as the start of the data", () => {
		addEntry("2026-03-02", -100);
		expect(spending("prior_period")).toEqual({ status: "no_earlier_data" });

		db.insert(schema.accountBalanceSnapshot)
			.values({
				id: "snapshot",
				accountId: "loan",
				date: "2026-02-10",
				balance: -100,
			})
			.run();

		expect(spending("prior_period")).toMatchObject({
			status: "compared",
			earlier: { total: 0 },
		});
	});

	it("leaves the comparison out unless one is asked for", async () => {
		addWorkedExample();

		expect(
			reports().getSpendingBreakdown("budget", THIS_MONTH).comparison,
		).toBeUndefined();
		expect(
			(await reports().getNetWorth("budget", THIS_MONTH)).comparison,
		).toBeUndefined();
	});
});
