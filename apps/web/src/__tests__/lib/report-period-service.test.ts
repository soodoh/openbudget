import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { ReportPeriod } from "@/lib/contracts/report-period";
import { generateId } from "@/lib/id";
import { ReportService } from "@/lib/services/report-service";
import { createTestDb } from "../test-utils";

const relative = (
	preset: Extract<ReportPeriod, { kind: "relative" }>["preset"],
): ReportPeriod => ({ kind: "relative", preset });
const fixed = (startDate: string, endDate: string): ReportPeriod => ({
	kind: "fixed",
	startDate,
	endDate,
});

describe("ReportService periods", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	/** Still May 31 in the Budget's timezone, but June 1 in UTC. */
	const now = () => new Date("2026-06-01T03:00:00Z");
	const reports = () => new ReportService(db, undefined, undefined, now);

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "user", name: "Ana", email: "ana@example.com" })
			.run();
		db.insert(schema.budget)
			.values(
				["budget", "other"].map((id) => ({
					id,
					name: id,
					currency: "USD",
					timezone: "America/Los_Angeles",
					createdBy: "user",
				})),
			)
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
					type: "other_asset",
					onBudget: false,
				},
				{
					id: "elsewhere",
					budgetId: "other",
					name: "Elsewhere",
					type: "checking",
				},
			])
			.run();
	});

	function addEntry(date: string, amount: number, accountId = "checking") {
		db.insert(schema.transaction)
			.values({ id: generateId(), accountId, date, amount })
			.run();
	}

	function addMayExpenses() {
		addEntry("2026-05-09", -1000);
		addEntry("2026-05-10", -2000);
		addEntry("2026-05-20", -4000);
		addEntry("2026-05-21", -8000);
	}

	it("resolves presets with today in the Budget's timezone", () => {
		addMayExpenses();

		expect(
			reports().getSpendingBreakdown("budget", relative("this_month")),
		).toMatchObject({
			startDate: "2026-05-01",
			endDate: "2026-05-31",
			total: 15000,
		});
		expect(
			reports().getIncomeExpense("budget", relative("this_quarter")),
		).toMatchObject({
			startDate: "2026-04-01",
			endDate: "2026-06-30",
			rows: [
				{ month: "2026-04", expenses: 0 },
				{ month: "2026-05", expenses: 15000 },
				{ month: "2026-06", expenses: 0 },
			],
		});
	});

	it("limits every report to a custom day range, both end dates included", async () => {
		addMayExpenses();
		const period = fixed("2026-05-10", "2026-05-20");
		const range = { startDate: "2026-05-10", endDate: "2026-05-20" };

		expect(reports().getSpendingBreakdown("budget", period)).toMatchObject({
			...range,
			total: 6000,
		});
		expect(reports().getIncomeExpense("budget", period)).toMatchObject({
			...range,
			rows: [{ month: "2026-05", income: 0, expenses: 6000, net: -6000 }],
		});
		// The range has no month-end, and today is after it.
		expect(await reports().getNetWorth("budget", period)).toEqual({
			...range,
			points: [],
		});
	});

	it("keeps partial first and last months in a range across months", () => {
		addEntry("2026-03-14", -100);
		addEntry("2026-03-15", -200);
		addEntry("2026-04-10", -400);
		addEntry("2026-05-02", -800);
		addEntry("2026-05-03", -1600);

		expect(
			reports()
				.getIncomeExpense("budget", fixed("2026-03-15", "2026-05-02"))
				.rows.map(({ month, expenses }) => [month, expenses]),
		).toEqual([
			["2026-03", 200],
			["2026-04", 400],
			["2026-05", 800],
		]);
	});

	it("covers a ledger longer than 60 months with All Time", async () => {
		addEntry("2010-01-01", -99, "elsewhere");
		addEntry("2016-02-29", -500);
		addEntry("2026-05-31", -700);
		addEntry("2026-06-01", -900);
		const range = { startDate: "2016-02-29", endDate: "2026-05-31" };

		expect(
			reports().getSpendingBreakdown("budget", relative("all_time")),
		).toMatchObject({ ...range, total: 1200 });
		const incomeExpense = reports().getIncomeExpense(
			"budget",
			relative("all_time"),
		);
		expect(incomeExpense).toMatchObject(range);
		expect(incomeExpense.rows).toHaveLength(124);
		const netWorth = await reports().getNetWorth(
			"budget",
			relative("all_time"),
		);
		expect(netWorth).toMatchObject(range);
		expect(netWorth.points).toHaveLength(124);
		expect(netWorth.points.slice(-2)).toMatchObject([
			{ month: "2026-04", isToday: false, netWorth: -500 },
			// As in the sidebar, today's balance counts June's entry already.
			{ month: "2026-05", isToday: true, netWorth: -2100 },
		]);

		expect(() =>
			reports().getSpendingBreakdown(
				"budget",
				fixed("2016-02-29", "2026-05-31"),
			),
		).toThrow(
			expect.objectContaining({
				status: 400,
				message: expect.stringMatching(/60 months/),
			}),
		);
	});

	it("starts All Time at an Account Balance Snapshot older than the ledger", () => {
		addEntry("2020-07-01", -500);
		db.insert(schema.accountBalanceSnapshot)
			.values({
				id: "snapshot",
				accountId: "house",
				date: "2018-04-05",
				balance: 100,
			})
			.run();

		expect(
			reports().getSpendingBreakdown("budget", relative("all_time")),
		).toMatchObject({ startDate: "2018-04-05", endDate: "2026-05-31" });
	});

	it("resolves All Time to today for an empty Budget", () => {
		expect(
			reports().getSpendingBreakdown("budget", relative("all_time")),
		).toEqual({
			startDate: "2026-05-31",
			endDate: "2026-05-31",
			total: 0,
			items: [],
			positiveInflowCategories: [],
		});
	});
});
