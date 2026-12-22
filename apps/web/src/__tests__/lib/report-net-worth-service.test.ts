import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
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
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { ReportService } from "@/lib/services/report-service";
import { createTestDb } from "../test-utils";

const APRIL_TO_JUNE = monthsReportPeriod("2026-04", "2026-06");
const fixed = (startDate: string, endDate: string): ReportPeriod => ({
	kind: "fixed",
	startDate,
	endDate,
});

describe("ReportService Net Worth", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let now: Date;
	const reports = () => new ReportService(db, undefined, undefined, () => now);

	beforeEach(() => {
		db = createTestDb();
		now = new Date("2026-06-15T19:00:00Z");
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
	});

	function addAccount(
		id: string,
		type: (typeof schema.financialAccount.$inferInsert)["type"],
		values: Partial<typeof schema.financialAccount.$inferInsert> = {},
	) {
		db.insert(schema.financialAccount)
			.values({ id, budgetId: "budget", name: id, type, ...values })
			.run();
	}

	function addEntry(
		accountId: string,
		date: string,
		amount: number,
		entry: Partial<typeof schema.transaction.$inferInsert> = {},
	) {
		db.insert(schema.transaction)
			.values({ id: generateId(), accountId, date, amount, ...entry })
			.run();
	}
	const opening = { entryKind: "opening" } as const;
	const adjustment = { entryKind: "adjustment" } as const;

	function addSnapshot(accountId: string, date: string, balance: number) {
		db.insert(schema.accountBalanceSnapshot)
			.values({ id: generateId(), accountId, date, balance })
			.run();
	}

	/** The ticket's five accounts, in cents. */
	function addWorkedExample() {
		addAccount("checking", "checking");
		addEntry("checking", "2026-03-01", 100_000, opening);
		addEntry("checking", "2026-04-20", 50_000, { id: "paycheck" });
		addEntry("checking", "2026-06-10", -20_000, { id: "groceries" });

		addAccount("visa", "credit_card");
		addEntry("visa", "2026-03-01", -50_000, opening);

		addAccount("house", "real_estate", { onBudget: false });
		addSnapshot("house", "2026-03-31", 30_000_000);
		addSnapshot("house", "2026-04-30", 30_500_000);
		addEntry("house", "2026-05-15", 31_000_000, {
			...opening,
			id: "appraised",
		});

		addAccount("401k", "inv_401k_403b", {
			onBudget: false,
			valuationMode: "balance_only",
		});
		addEntry("401k", "2026-01-01", 1_000_000, opening);
		addSnapshot("401k", "2026-04-30", 1_180_000);
		addEntry("401k", "2026-05-02", 200_000, { ...adjustment, id: "corrected" });

		addAccount("brokerage", "inv_brokerage", {
			onBudget: false,
			cashSettlementBalance: 2_200_000,
		});
		addSnapshot("brokerage", "2026-04-30", 2_000_000);
		addEntry("brokerage", "2026-03-10", 100_000);
	}

	const getNetWorth = (
		period: ReportPeriod,
		filters: ReportFiltersInput = {},
	) =>
		reports().getNetWorth("budget", period, reportFiltersInput.parse(filters));

	/** Net Worth at each point, by month, or under `today`. */
	async function netWorth(period: ReportPeriod, filters?: ReportFiltersInput) {
		const { points } = await getNetWorth(period, filters);
		return points.map((point) => [
			point.isToday ? "today" : point.month,
			point.netWorth,
		]);
	}

	it("worked example: April and May month-ends, then Today", async () => {
		addWorkedExample();

		expect(await netWorth(APRIL_TO_JUNE)).toEqual([
			["2026-04", 33_780_000],
			["2026-05", 34_300_000],
			["today", 34_480_000],
		]);
		expect(
			await netWorth(APRIL_TO_JUNE, {
				exclude: { accountFamilies: ["tracking"] },
			}),
		).toEqual([
			["2026-04", 3_280_000],
			["2026-05", 3_300_000],
			["today", 3_480_000],
		]);
	});

	it("breaks assets and liabilities down by the families that have an account", async () => {
		addWorkedExample();
		// An overpaid card is an asset, beside the other card's debt.
		addAccount("amex", "credit_card");
		addEntry("amex", "2026-04-02", 2_500);

		const { points } = await getNetWorth(APRIL_TO_JUNE);
		expect(points[0]).toEqual({
			month: "2026-04",
			isToday: false,
			assets: 33_832_500,
			liabilities: 50_000,
			netWorth: 33_782_500,
			families: [
				{ family: "cash", assets: 150_000, liabilities: 0 },
				{ family: "credit_cards", assets: 2_500, liabilities: 50_000 },
				{ family: "investments", assets: 3_180_000, liabilities: 0 },
				{ family: "tracking", assets: 30_500_000, liabilities: 0 },
			],
		});
		const filtered = await getNetWorth(APRIL_TO_JUNE, {
			include: { accountFamilies: ["credit_cards"], accountIds: ["house"] },
			exclude: { accountIds: ["amex"] },
		});
		expect(filtered.points.at(-1)).toEqual({
			month: "2026-06",
			isToday: true,
			assets: 31_000_000,
			liabilities: 50_000,
			netWorth: 30_950_000,
			families: [
				{ family: "credit_cards", assets: 0, liabilities: 50_000 },
				{ family: "tracking", assets: 31_000_000, liabilities: 0 },
			],
		});
	});

	it("shows only month-ends inside the range that have passed, and Today only when it is", async () => {
		addAccount("checking", "checking");
		addEntry("checking", "2026-04-30", 100);
		addEntry("checking", "2026-05-31", 20);
		addEntry("checking", "2026-06-15", 3);
		// Counted in the sidebar's balance, so in Today's.
		addEntry("checking", "2026-06-20", 4_000);

		for (const [period, points] of [
			[
				fixed("2026-04-10", "2026-05-31"),
				[
					["2026-04", 100],
					["2026-05", 120],
				],
			],
			[fixed("2026-04-10", "2026-05-30"), [["2026-04", 100]]],
			[fixed("2026-05-02", "2026-05-30"), []],
			[fixed("2026-05-31", "2026-06-14"), [["2026-05", 120]]],
			[
				fixed("2026-05-31", "2026-06-15"),
				[
					["2026-05", 120],
					["today", 4_123],
				],
			],
			[fixed("2026-06-15", "2026-08-31"), [["today", 4_123]]],
			[fixed("2026-06-16", "2026-08-31"), []],
		] as const) {
			expect(await netWorth(period)).toEqual(points);
		}

		// The last day of a month is Today, not also a month-end. It is still
		// June 30 in the Budget's timezone, though July 1 in UTC.
		now = new Date("2026-07-01T03:00:00Z");
		expect(await netWorth(monthsReportPeriod("2026-05", "2026-06"))).toEqual([
			["2026-05", 120],
			["today", 4_123],
		]);
	});

	it("adds the entries dated after the latest snapshot, but not those of its own day", async () => {
		addAccount("savings", "savings");
		addEntry("savings", "2026-01-05", 1_000, opening);
		addSnapshot("savings", "2026-02-10", 5_000);
		addEntry("savings", "2026-02-10", 70);
		addEntry("savings", "2026-02-10", 900, adjustment);
		addEntry("savings", "2026-02-11", 200, { isHidden: true });
		addEntry("savings", "2026-03-31", -30);
		addSnapshot("savings", "2026-04-15", 8_000);
		addEntry("savings", "2026-05-20", 4);

		expect(await netWorth(monthsReportPeriod("2026-01", "2026-06"))).toEqual([
			["2026-01", 1_000],
			["2026-02", 5_200],
			["2026-03", 5_170],
			["2026-04", 8_000],
			["2026-05", 8_004],
			// Today is the ledger balance, as in the sidebar.
			["today", 2_144],
		]);
		// A snapshot from before the range still counts.
		expect(await netWorth(monthsReportPeriod("2026-03", "2026-03"))).toEqual([
			["2026-03", 5_170],
		]);
	});

	it("returns to the ledger after an opening or adjustment entry, until the next snapshot", async () => {
		addAccount("car", "vehicle", { onBudget: false });
		addSnapshot("car", "2026-01-31", 20_000);
		addEntry("car", "2026-02-10", 19_000, opening);
		addEntry("car", "2026-02-10", -100);
		addEntry("car", "2026-03-10", -900, adjustment);
		addSnapshot("car", "2026-04-10", 17_000);
		addEntry("car", "2026-04-11", -50);

		expect(await netWorth(monthsReportPeriod("2025-12", "2026-04"))).toEqual([
			["2025-12", 0],
			["2026-01", 20_000],
			["2026-02", 18_900],
			["2026-03", 18_000],
			["2026-04", 16_950],
		]);
	});

	it("values a Holdings account from snapshots alone, or its live valuation before any", async () => {
		addAccount("ira", "inv_ira", {
			onBudget: false,
			cashSettlementBalance: 9_000,
		});
		addEntry("ira", "2026-01-01", 100, opening);
		addEntry("ira", "2026-04-20", 70);
		addSnapshot("ira", "2026-04-10", 6_000);
		addAccount("unrecorded", "inv_crypto", {
			onBudget: false,
			cashSettlementBalance: 500,
		});
		addEntry("unrecorded", "2026-04-20", 70);

		expect(await netWorth(monthsReportPeriod("2026-03", "2026-06"))).toEqual([
			["2026-03", 9_500],
			["2026-04", 6_500],
			["2026-05", 6_500],
			["today", 9_500],
		]);
	});

	it("goes negative when debts exceed assets", async () => {
		addAccount("checking", "checking");
		addEntry("checking", "2026-04-01", 1_000, opening);
		addAccount("mortgage", "other_liability", { onBudget: false });
		addSnapshot("mortgage", "2026-04-30", -90_000);
		addEntry("mortgage", "2026-05-01", 500);

		const { points } = await getNetWorth(
			monthsReportPeriod("2026-04", "2026-05"),
		);
		expect(points).toMatchObject([
			{ assets: 1_000, liabilities: 90_000, netWorth: -89_000 },
			{ assets: 1_000, liabilities: 89_500, netWorth: -88_500 },
		]);
	});

	it("shows the live balances the sidebar shows for Today", async () => {
		addWorkedExample();
		const sidebar = new AccountService(db)
			.list("budget")
			.reduce((sum, { workingBalance }) => sum + workingBalance, 0);

		const { points } = await getNetWorth({
			kind: "relative",
			preset: "last_7_days",
		});
		expect(points).toMatchObject([{ isToday: true, netWorth: sidebar }]);
	});

	it("gives /api/v1 a month-end point for every month, by the same balance rules", async () => {
		addWorkedExample();
		addEntry("checking", "2026-06-20", 4_000);

		const { points } = await reports().getMonthEndNetWorth(
			"budget",
			"2026-04",
			"2026-07",
		);
		expect(
			points.map(({ month, isToday, netWorth }) => [month, isToday, netWorth]),
		).toEqual([
			["2026-04", false, 33_780_000],
			["2026-05", false, 34_300_000],
			// Brokerage carries its last snapshot; a later entry dated in June counts.
			["2026-06", false, 34_284_000],
			["2026-07", false, 34_284_000],
		]);
	});

	describe("closed accounts", () => {
		const MARCH_TO_JUNE = monthsReportPeriod("2026-03", "2026-06");
		const accounts = () =>
			new AccountService(db, undefined, undefined, () => now);

		/** Closes the account as of noon on `day`, then returns to `now`. */
		function closeOn(day: string, accountId: string) {
			const today = now;
			now = new Date(`${day}T19:00:00Z`);
			accounts().update("budget", accountId, { closed: true });
			now = today;
		}

		/** Old Savings closes on April 20 with its $5,000 still in it. */
		function addClosedSavings() {
			addAccount("checking", "checking");
			addEntry("checking", "2026-01-01", 100_000, {
				...opening,
				id: "checking-opening",
			});
			addAccount("old-savings", "savings");
			addEntry("old-savings", "2026-01-01", 500_000, {
				...opening,
				id: "savings-opening",
			});
			addEntry("old-savings", "2026-04-02", 0, { id: "last-interest" });
			closeOn("2026-04-20", "old-savings");
		}

		it("counts an account at the points dated before it closed, until it is reopened", async () => {
			addClosedSavings();

			expect(await netWorth(MARCH_TO_JUNE)).toEqual([
				["2026-03", 600_000],
				["2026-04", 100_000],
				["2026-05", 100_000],
				["today", 100_000],
			]);
			expect(
				await netWorth(MARCH_TO_JUNE, {
					exclude: { accountIds: ["old-savings"] },
				}),
			).toMatchObject([["2026-03", 100_000], {}, {}, {}]);

			accounts().update("budget", "old-savings", { closed: false });
			expect(await netWorth(MARCH_TO_JUNE)).toEqual([
				["2026-03", 600_000],
				["2026-04", 600_000],
				["2026-05", 600_000],
				["today", 600_000],
			]);
		});

		it("leaves it out on its closure date itself", async () => {
			addAccount("checking", "checking");
			addEntry("checking", "2026-01-01", 700, opening);

			closeOn("2026-04-30", "checking");
			expect(await netWorth(monthsReportPeriod("2026-03", "2026-04"))).toEqual([
				["2026-03", 700],
				["2026-04", 0],
			]);
		});

		it("counts a closed Holdings account's snapshot values before closure and nothing after", async () => {
			addAccount("ira", "inv_ira", {
				onBudget: false,
				cashSettlementBalance: 9_000,
			});
			addSnapshot("ira", "2026-03-31", 6_000);
			addSnapshot("ira", "2026-04-30", 7_000);

			closeOn("2026-05-10", "ira");

			const { points } = await getNetWorth(MARCH_TO_JUNE);
			expect(points).toMatchObject([
				{ month: "2026-03", netWorth: 6_000 },
				{ month: "2026-04", netWorth: 7_000 },
				{ month: "2026-05", netWorth: 0, families: [] },
				{ isToday: true, netWorth: 0, families: [] },
			]);
		});

		it("applies the closure date to /api/v1's month-end points", async () => {
			addClosedSavings();

			const { points } = await reports().getMonthEndNetWorth(
				"budget",
				"2026-03",
				"2026-07",
			);
			expect(points.map(({ netWorth }) => netWorth)).toEqual([
				600_000, 100_000, 100_000, 100_000, 100_000,
			]);
		});

		it("drills down to the entries of the accounts the point counts", () => {
			addClosedSavings();
			const drillDown = (month: string) =>
				reports()
					.getDrillDown("budget", MARCH_TO_JUNE, reportFiltersInput.parse({}), {
						target: reportDrillDownTargetInput.parse({
							role: "net_worth",
							month,
						}),
						search: "",
						cursor: null,
					})
					.rows.map(({ id }) => id)
					.sort();

			expect(drillDown("2026-01")).toEqual([
				"checking-opening",
				"savings-opening",
			]);
			expect(drillDown("2026-04")).toEqual([]);
		});

		it("keeps a closed account's transactions in the spending and income reports", () => {
			addAccount("old-checking", "checking");
			addEntry("old-checking", "2026-03-05", 90_000, { id: "salary" });
			addEntry("old-checking", "2026-03-06", -4_000, { id: "rent" });
			const report = () => ({
				income: reports().getIncomeExpense("budget", MARCH_TO_JUNE),
				spending: reports().getSpendingBreakdown("budget", MARCH_TO_JUNE),
			});
			const open = report();

			closeOn("2026-04-20", "old-checking");

			expect(report()).toEqual(open);
			expect(open.spending).toMatchObject({ total: 4_000 });
		});
	});

	describe("drill-down", () => {
		function drillDown(
			month: string,
			{
				period = APRIL_TO_JUNE,
				filters = {},
				search = "",
			}: {
				period?: ReportPeriod;
				filters?: ReportFiltersInput;
				search?: string;
			} = {},
		) {
			const target: ReportDrillDownTargetInput = { role: "net_worth", month };
			return reports().getDrillDown(
				"budget",
				period,
				reportFiltersInput.parse(filters),
				{
					target: reportDrillDownTargetInput.parse(target),
					search,
					cursor: null,
				},
			);
		}
		const ids = ({ rows }: { rows: { id: string }[] }) =>
			rows.map(({ id }) => id);

		it("lists every ledger entry dated in the point's month, whatever its kind", () => {
			addWorkedExample();

			expect(drillDown("2026-04")).toMatchObject({
				startDate: "2026-04-01",
				endDate: "2026-04-30",
				total: 50_000,
				rows: [{ id: "paycheck", accountName: "checking" }],
			});
			const may = drillDown("2026-05");
			expect(ids(may)).toEqual(["appraised", "corrected"]);
			expect(may).toMatchObject({ total: 31_200_000, count: 2 });
			expect(
				ids(
					drillDown("2026-05", {
						filters: { exclude: { accountFamilies: ["tracking"] } },
					}),
				),
			).toEqual(["corrected"]);
		});

		it("covers the whole month of a range that starts inside it, and the current month to date", () => {
			addAccount("checking", "checking");
			addEntry("checking", "2026-03-31", 1);
			addEntry("checking", "2026-04-01", 20, { id: "april-start" });
			addEntry("checking", "2026-04-30", 300, { id: "april-end" });
			addEntry("checking", "2026-06-01", 4_000, { id: "june-start" });
			addEntry("checking", "2026-06-15", 50_000, { id: "june-today" });
			addEntry("checking", "2026-06-16", 600_000);
			const period = fixed("2026-04-15", "2026-06-15");

			expect(ids(drillDown("2026-04", { period }))).toEqual([
				"april-end",
				"april-start",
			]);
			expect(drillDown("2026-06", { period })).toMatchObject({
				endDate: "2026-06-15",
				total: 54_000,
				count: 2,
			});
		});

		it("includes both sides of a transfer, hidden entries and split lines once", () => {
			addAccount("checking", "checking");
			addAccount("savings", "savings");
			addAccount("house", "real_estate", { onBudget: false });
			addEntry("checking", "2026-04-02", -700, {
				id: "out",
				transferTransactionId: "in",
			});
			addEntry("savings", "2026-04-02", 700, {
				id: "in",
				transferTransactionId: "out",
			});
			addEntry("checking", "2026-04-03", -40, { id: "hidden", isHidden: true });
			addEntry("checking", "2026-04-04", -900, { id: "parent" });
			addEntry("house", "2026-04-04", 800, {
				id: "to-house",
				transferTransactionId: "parent",
			});
			db.insert(schema.transactionSplit)
				.values([
					{
						id: "line-1",
						transactionId: "parent",
						amount: -100,
						memo: "Tiles",
					},
					{
						id: "line-2",
						transactionId: "parent",
						amount: -800,
						transferTransactionId: "to-house",
					},
				])
				.run();

			const all = drillDown("2026-04");
			expect(all).toMatchObject({ total: -140, count: 6 });
			expect(
				Object.fromEntries(
					all.rows.map(({ id, isTransfer }) => [id, isTransfer]),
				),
			).toEqual({
				out: true,
				in: true,
				hidden: false,
				"line-1": false,
				"line-2": true,
				"to-house": true,
			});
			// One side of the transfer explains a filtered balance.
			expect(
				drillDown("2026-04", {
					filters: { include: { accountIds: ["savings"] } },
				}),
			).toMatchObject({ total: 700, rows: [{ id: "in" }] });
			expect(drillDown("2026-04", { search: "tiles" })).toMatchObject({
				total: -140,
				count: 6,
				matchCount: 1,
				rows: [{ id: "line-1", transactionId: "parent" }],
			});
		});

		it("follows the point's filters: the account's Member Attribution, and no Category or Payee", () => {
			db.insert(schema.budgetMember)
				.values({
					id: "ana",
					budgetId: "budget",
					userId: "user",
					role: "owner",
				})
				.run();
			addAccount("anas", "checking", { attributedUserId: "user" });
			addAccount("shared", "checking");
			// The entry's own attribution differs from its account's.
			addEntry("anas", "2026-04-02", 10, { id: "in-anas" });
			addEntry("shared", "2026-04-02", 5, {
				id: "in-shared",
				attributedUserId: "user",
			});

			expect(
				ids(
					drillDown("2026-04", {
						filters: {
							include: { attributedUserIds: ["user"], payeeIds: [null] },
							exclude: { categoryIds: [null] },
						},
					}),
				),
			).toEqual(["in-anas"]);
		});

		it("needs the point's month", () => {
			expect(
				reportDrillDownTargetInput.safeParse({ role: "net_worth" }).success,
			).toBe(false);
		});
	});
});
