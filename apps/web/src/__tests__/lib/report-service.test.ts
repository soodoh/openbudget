import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { monthsReportPeriod } from "@/lib/contracts/report-period";
import { generateId } from "@/lib/id";
import { ReportService } from "@/lib/services/report-service";
import { createTestDb } from "../test-utils";

describe("ReportService", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let service: ReportService;
	let userId: string;
	let budgetId: string;
	let otherBudgetId: string;
	let checkingId: string;
	let savingsId: string;
	let creditCardId: string;
	let trackingId: string;
	let otherAccountId: string;
	let groceriesId: string;
	let diningId: string;
	let rentId: string;

	beforeEach(() => {
		db = createTestDb();
		service = new ReportService(db);

		userId = generateId();
		budgetId = generateId();
		otherBudgetId = generateId();
		checkingId = generateId();
		savingsId = generateId();
		creditCardId = generateId();
		trackingId = generateId();
		otherAccountId = generateId();
		const groupId = generateId();
		groceriesId = generateId();
		diningId = generateId();
		rentId = generateId();
		const now = new Date();

		db.insert(schema.user)
			.values({
				id: userId,
				name: "Report User",
				email: "report@example.com",
				emailVerified: false,
				createdAt: now,
				updatedAt: now,
			})
			.run();

		db.insert(schema.budget)
			.values([
				{
					id: budgetId,
					name: "Main Budget",
					currency: "USD",
					createdBy: userId,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: otherBudgetId,
					name: "Other Budget",
					currency: "USD",
					createdBy: userId,
					createdAt: now,
					updatedAt: now,
				},
			])
			.run();

		db.insert(schema.financialAccount)
			.values([
				{
					id: checkingId,
					budgetId,
					name: "Checking",
					type: "checking",
					onBudget: true,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: savingsId,
					budgetId,
					name: "Savings",
					type: "savings",
					onBudget: true,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: creditCardId,
					budgetId,
					name: "Visa",
					type: "credit_card",
					onBudget: true,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: trackingId,
					budgetId,
					name: "401k",
					type: "other_asset",
					onBudget: false,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: otherAccountId,
					budgetId: otherBudgetId,
					name: "Other Checking",
					type: "checking",
					onBudget: true,
					createdAt: now,
					updatedAt: now,
				},
			])
			.run();

		db.insert(schema.categoryGroup)
			.values({
				id: groupId,
				budgetId,
				name: "Budget",
				sortOrder: 0,
				createdAt: now,
				updatedAt: now,
			})
			.run();

		db.insert(schema.category)
			.values([
				{
					id: groceriesId,
					groupId,
					name: "Groceries",
					sortOrder: 0,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: diningId,
					groupId,
					name: "Dining",
					sortOrder: 1,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: rentId,
					groupId,
					name: "Rent",
					sortOrder: 2,
					createdAt: now,
					updatedAt: now,
				},
			])
			.run();
	});

	describe("fixed date validation", () => {
		const reports: Array<[string, (start: string, end: string) => unknown]> = [
			[
				"getSpendingBreakdown",
				(startDate, endDate) =>
					service.getSpendingBreakdown(budgetId, {
						kind: "fixed",
						startDate,
						endDate,
					}),
			],
			[
				"getIncomeExpense",
				(startDate, endDate) =>
					service.getIncomeExpense(budgetId, {
						kind: "fixed",
						startDate,
						endDate,
					}),
			],
			[
				"getNetWorth",
				(startDate, endDate) =>
					service.getNetWorth(budgetId, { kind: "fixed", startDate, endDate }),
			],
		];

		it.each(reports)(
			"%s accepts 60 months and rejects longer, invalid and reversed ranges",
			async (_name, run) => {
				// getNetWorth is async (it caches FX rates first); the others are not.
				expect(await run("2020-01-01", "2024-12-31")).toMatchObject({
					startDate: "2020-01-01",
					endDate: "2024-12-31",
				});
				for (const [start, end, message] of [
					["2020-01-31", "2025-01-01", /60 months/],
					["0001-01-01", "9999-12-31", /60 months/],
					["2026-02-30", "2026-03-01", /valid start and end date/],
					["2026-01-01", "not-a-day", /valid start and end date/],
					["2026-05-02", "2026-05-01", /on or before/],
				] as const) {
					await expect(async () => run(start, end)).rejects.toThrow(
						expect.objectContaining({
							name: "ReportServiceError",
							status: 400,
							message: expect.stringMatching(message),
						}),
					);
				}
			},
		);
	});

	describe("getSpendingBreakdown", () => {
		it("excludes transfers, opening/adjustment entries, off-budget accounts, and split parents without double-counting", () => {
			const now = new Date();
			const splitTxId = generateId();
			const transferOutId = generateId();
			const transferInId = generateId();

			db.insert(schema.transaction)
				.values([
					// Opening balance (must be excluded)
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-03-01",
						amount: -50000,
						categoryId: rentId,
						entryKind: "opening",
						createdAt: now,
						updatedAt: now,
					},
					// Reconciliation adjustment (must be excluded)
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-03-02",
						amount: -10000,
						categoryId: rentId,
						entryKind: "adjustment",
						createdAt: now,
						updatedAt: now,
					},
					// Transfer pair (must be excluded)
					{
						id: transferOutId,
						accountId: checkingId,
						date: "2026-03-03",
						amount: -30000,
						categoryId: null,
						transferTransactionId: transferInId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: transferInId,
						accountId: savingsId,
						date: "2026-03-03",
						amount: 30000,
						categoryId: null,
						transferTransactionId: transferOutId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Off-budget tracking account expense (must be excluded)
					{
						id: generateId(),
						accountId: trackingId,
						date: "2026-03-04",
						amount: -99900,
						categoryId: rentId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Other budget expense (must be excluded)
					{
						id: generateId(),
						accountId: otherAccountId,
						date: "2026-03-05",
						amount: -88800,
						categoryId: null,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Paycheck (uncategorized inflow - must not cancel spending)
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-03-01",
						amount: 500000,
						categoryId: null,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Normal Rent spending
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-03-05",
						amount: -150000,
						categoryId: rentId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Split transaction parent (even with categoryId set, parent must NOT be counted!)
					{
						id: splitTxId,
						accountId: checkingId,
						date: "2026-03-10",
						amount: -10000,
						categoryId: rentId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Refund to Groceries reducing net Groceries spending
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-03-12",
						amount: 1500,
						categoryId: groceriesId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Refund-only to Dining? Actually Dining has -4000 in split + 5000 refund => net +1000 => excluded!
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-03-14",
						amount: 5000,
						categoryId: diningId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Out-of-range month (must be excluded)
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-04-01",
						amount: -150000,
						categoryId: rentId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			db.insert(schema.transactionSplit)
				.values([
					{
						id: generateId(),
						transactionId: splitTxId,
						categoryId: groceriesId,
						amount: -6000,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						transactionId: splitTxId,
						categoryId: diningId,
						amount: -4000,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			const report = service.getSpendingBreakdown(
				budgetId,
				monthsReportPeriod("2026-03", "2026-03"),
			);

			expect(report.startDate).toBe("2026-03-01");
			expect(report.endDate).toBe("2026-03-31");
			// Rent: 150000, Groceries: 6000 - 1500 = 4500, Dining: 4000 - 5000 = -1000 (excluded)
			expect(report.items).toEqual([
				{ categoryId: rentId, categoryName: "Rent", amount: 150000 },
				{ categoryId: groceriesId, categoryName: "Groceries", amount: 4500 },
			]);
			expect(report.total).toBe(154500);
		});
	});

	describe("getIncomeExpense", () => {
		it("returns every month in range, excludes transfers/opening/adjustment/off-budget, and uses split lines", () => {
			const now = new Date();
			const splitTxId = generateId();

			db.insert(schema.transaction)
				.values([
					// Jan: paycheck + rent + opening (excluded) + adjustment (excluded) + tracking (excluded) + transfer (excluded)
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-01-01",
						amount: 1000000,
						entryKind: "opening",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-01-05",
						amount: 500000,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-01-10",
						amount: -180000,
						categoryId: rentId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-01-15",
						amount: -5000,
						entryKind: "adjustment",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-01-20",
						amount: -50000,
						transferTransactionId: "linked-tx",
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						accountId: trackingId,
						date: "2026-01-25",
						amount: 200000,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Feb: no activity at all (should still appear with zeros)
					// Mar: split transaction (gross income +500000, deduction -100000 => parent +400000)
					{
						id: splitTxId,
						accountId: checkingId,
						date: "2026-03-01",
						amount: 400000,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			db.insert(schema.transactionSplit)
				.values([
					{
						id: generateId(),
						transactionId: splitTxId,
						categoryId: null,
						amount: 500000,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						transactionId: splitTxId,
						categoryId: groceriesId,
						amount: -100000,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			const report = service.getIncomeExpense(
				budgetId,
				monthsReportPeriod("2026-01", "2026-03"),
			);

			expect(report.rows).toEqual([
				{ month: "2026-01", income: 500000, expenses: 180000, net: 320000 },
				{ month: "2026-02", income: 0, expenses: 0, net: 0 },
				{ month: "2026-03", income: 500000, expenses: 100000, net: 400000 },
			]);
		});

		it("nets expense-category refunds (including splits and net-positive refund edge cases) without inflating Income in Zero-Based Mode", () => {
			const now = new Date();
			const refundSplitId = generateId();

			db.insert(schema.transaction)
				.values([
					// Jan: Paycheck +500000, Rent -150000, Groceries -6000, Dining -4000,
					// Groceries partial refund +1500, Dining over-refund +5000 (net +1000),
					// Split reimbursement +3000 (+2000 Groceries, +1000 Dining),
					// Uncategorized outflow -2500
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-01-01",
						amount: 500000,
						categoryId: null,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-01-03",
						amount: -150000,
						categoryId: rentId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-01-05",
						amount: -6000,
						categoryId: groceriesId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-01-06",
						amount: -4000,
						categoryId: diningId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-01-10",
						amount: 1500,
						categoryId: groceriesId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-01-12",
						amount: 5000,
						categoryId: diningId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: refundSplitId,
						accountId: checkingId,
						date: "2026-01-15",
						amount: 3000,
						categoryId: null,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-01-20",
						amount: -2500,
						categoryId: null,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Feb: Cross-month return / refund-only month (+10000 to Rent, zero income)
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-02-05",
						amount: 10000,
						categoryId: rentId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			db.insert(schema.transactionSplit)
				.values([
					{
						id: generateId(),
						transactionId: refundSplitId,
						categoryId: groceriesId,
						amount: 2000,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						transactionId: refundSplitId,
						categoryId: diningId,
						amount: 1000,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			const incomeExpense = service.getIncomeExpense(
				budgetId,
				monthsReportPeriod("2026-01", "2026-02"),
			);
			// Jan: income = 500000 (Ready to Assign only)
			// Jan expenses = 150000 + 6000 + 4000 + 2500 - 1500 - 5000 - 2000 - 1000 = 153000
			// Jan net = 500000 - 153000 = 347000
			// Feb: income = 0, expenses = -10000 (net refund), net = 10000
			expect(incomeExpense.rows).toEqual([
				{ month: "2026-01", income: 500000, expenses: 153000, net: 347000 },
				{ month: "2026-02", income: 0, expenses: -10000, net: 10000 },
			]);

			const janBreakdown = service.getSpendingBreakdown(
				budgetId,
				monthsReportPeriod("2026-01", "2026-01"),
			);
			// Rent: 150000, Groceries: 6000 - 1500 - 2000 = 2500, Uncategorized: 2500, Dining: 4000 - 5000 - 1000 = -2000 (excluded)
			expect(janBreakdown.items).toEqual([
				{ categoryId: rentId, categoryName: "Rent", amount: 150000 },
				{ categoryId: null, categoryName: null, amount: 2500 },
				{ categoryId: groceriesId, categoryName: "Groceries", amount: 2500 },
			]);
			expect(janBreakdown.total).toBe(155000);

			const febBreakdown = service.getSpendingBreakdown(
				budgetId,
				monthsReportPeriod("2026-02", "2026-02"),
			);
			expect(febBreakdown.items).toEqual([]);
			expect(febBreakdown.total).toBe(0);

			// Multi-month Spending Breakdown nets Feb's +10000 Rent refund against Jan's -150000 Rent
			const twoMonthBreakdown = service.getSpendingBreakdown(
				budgetId,
				monthsReportPeriod("2026-01", "2026-02"),
			);
			expect(twoMonthBreakdown.items).toEqual([
				{ categoryId: rentId, categoryName: "Rent", amount: 140000 },
				{ categoryId: null, categoryName: null, amount: 2500 },
				{ categoryId: groceriesId, categoryName: "Groceries", amount: 2500 },
			]);
			expect(twoMonthBreakdown.total).toBe(145000);
		});

		it("classifies Forecast Mode true income (income-group + uncategorized) and nets expense refunds without inflating income", () => {
			const now = new Date();
			const forecastBudgetId = generateId();
			const forecastCheckingId = generateId();
			const forecastIncomeGroupId = generateId();
			const forecastExpenseGroupId = generateId();
			const paycheckCatId = generateId();
			const interestCatId = generateId();
			const groceriesCatId = generateId();
			const diningCatId = generateId();
			const splitDepositId = generateId();

			db.insert(schema.budget)
				.values({
					id: forecastBudgetId,
					name: "Forecast Budget",
					currency: "USD",
					mode: "forecast",
					createdBy: userId,
					createdAt: now,
					updatedAt: now,
				})
				.run();

			db.insert(schema.financialAccount)
				.values({
					id: forecastCheckingId,
					budgetId: forecastBudgetId,
					name: "Checking",
					type: "checking",
					onBudget: true,
					createdAt: now,
					updatedAt: now,
				})
				.run();

			db.insert(schema.categoryGroup)
				.values([
					{
						id: forecastIncomeGroupId,
						budgetId: forecastBudgetId,
						name: "Income",
						kind: "income",
						sortOrder: 0,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: forecastExpenseGroupId,
						budgetId: forecastBudgetId,
						name: "Everyday Spending",
						kind: "expense",
						sortOrder: 1,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			db.insert(schema.category)
				.values([
					{
						id: paycheckCatId,
						groupId: forecastIncomeGroupId,
						name: "Paycheck",
						sortOrder: 0,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: interestCatId,
						groupId: forecastIncomeGroupId,
						name: "Interest & Dividends",
						sortOrder: 1,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: groceriesCatId,
						groupId: forecastExpenseGroupId,
						name: "Groceries",
						sortOrder: 0,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: diningCatId,
						groupId: forecastExpenseGroupId,
						name: "Dining",
						sortOrder: 1,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			db.insert(schema.transaction)
				.values([
					// Income-group paycheck
					{
						id: generateId(),
						accountId: forecastCheckingId,
						date: "2026-03-01",
						amount: 400000,
						categoryId: paycheckCatId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Income-group reversal (-5000 nets against income, not spending)
					{
						id: generateId(),
						accountId: forecastCheckingId,
						date: "2026-03-02",
						amount: -5000,
						categoryId: paycheckCatId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Uncategorized Budget Account inflow (also true income in Forecast Mode)
					{
						id: generateId(),
						accountId: forecastCheckingId,
						date: "2026-03-03",
						amount: 15000,
						categoryId: null,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Split deposit: +25000 Interest (income group) + +3000 Groceries refund (expense group)
					{
						id: splitDepositId,
						accountId: forecastCheckingId,
						date: "2026-03-05",
						amount: 28000,
						categoryId: null,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Expense spending
					{
						id: generateId(),
						accountId: forecastCheckingId,
						date: "2026-03-10",
						amount: -60000,
						categoryId: groceriesCatId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Net-positive refund to Dining (-2000 spend + 4500 refund => +2500)
					{
						id: generateId(),
						accountId: forecastCheckingId,
						date: "2026-03-11",
						amount: -2000,
						categoryId: diningCatId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						accountId: forecastCheckingId,
						date: "2026-03-12",
						amount: 4500,
						categoryId: diningCatId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			db.insert(schema.transactionSplit)
				.values([
					{
						id: generateId(),
						transactionId: splitDepositId,
						categoryId: interestCatId,
						amount: 25000,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						transactionId: splitDepositId,
						categoryId: groceriesCatId,
						amount: 3000,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			const incomeExpense = service.getIncomeExpense(
				forecastBudgetId,
				monthsReportPeriod("2026-03", "2026-03"),
			);
			// Income: 400000 - 5000 + 15000 + 25000 = 435000
			// Expenses: 60000 - 3000 + 2000 - 4500 = 54500
			// Net: 435000 - 54500 = 380500
			expect(incomeExpense.rows).toEqual([
				{ month: "2026-03", income: 435000, expenses: 54500, net: 380500 },
			]);

			const breakdown = service.getSpendingBreakdown(
				forecastBudgetId,
				monthsReportPeriod("2026-03", "2026-03"),
			);
			// Groceries: 60000 - 3000 = 57000; Dining: -2500 (excluded); Paycheck/Interest excluded
			expect(breakdown.items).toEqual([
				{
					categoryId: groceriesCatId,
					categoryName: "Groceries",
					amount: 57000,
				},
			]);
			expect(breakdown.total).toBe(57000);
		});

		it("reflects categorized cross-boundary transfers consistently and excludes Budget-to-Budget and uncategorized Forecast cross-boundary transfers", () => {
			const now = new Date();
			// Zero-Based Mode: Budget<->Budget transfer (excluded) + categorized cross-boundary outflow & refund
			const zbInternalOut = generateId();
			const zbInternalIn = generateId();
			const zbCrossOutBudget = generateId();
			const zbCrossOutTrack = generateId();
			const zbCrossInBudget = generateId();
			const zbCrossInTrack = generateId();

			db.insert(schema.transaction)
				.values([
					// Budget <-> Budget transfer (must be excluded)
					{
						id: zbInternalOut,
						accountId: checkingId,
						date: "2026-04-01",
						amount: -40000,
						categoryId: null,
						transferTransactionId: zbInternalIn,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: zbInternalIn,
						accountId: savingsId,
						date: "2026-04-01",
						amount: 40000,
						categoryId: null,
						transferTransactionId: zbInternalOut,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Categorized Budget -> Tracking outflow (-25000 Rent)
					{
						id: zbCrossOutBudget,
						accountId: checkingId,
						date: "2026-04-05",
						amount: -25000,
						categoryId: rentId,
						transferTransactionId: zbCrossOutTrack,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: zbCrossOutTrack,
						accountId: trackingId,
						date: "2026-04-05",
						amount: 25000,
						categoryId: null,
						transferTransactionId: zbCrossOutBudget,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Categorized Tracking -> Budget inflow (+5000 Rent refund, must reduce Rent spending and not inflate Income)
					{
						id: zbCrossInBudget,
						accountId: checkingId,
						date: "2026-04-10",
						amount: 5000,
						categoryId: rentId,
						transferTransactionId: zbCrossInTrack,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: zbCrossInTrack,
						accountId: trackingId,
						date: "2026-04-10",
						amount: -5000,
						categoryId: null,
						transferTransactionId: zbCrossInBudget,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			expect(
				service.getIncomeExpense(
					budgetId,
					monthsReportPeriod("2026-04", "2026-04"),
				).rows,
			).toEqual([
				{ month: "2026-04", income: 0, expenses: 20000, net: -20000 },
			]);
			expect(
				service.getSpendingBreakdown(
					budgetId,
					monthsReportPeriod("2026-04", "2026-04"),
				),
			).toEqual({
				startDate: "2026-04-01",
				endDate: "2026-04-30",
				total: 20000,
				items: [{ categoryId: rentId, categoryName: "Rent", amount: 20000 }],
				positiveInflowCategories: [],
			});

			// Forecast Mode: uncategorized cross-boundary transfers excluded; categorized expense & income transfers included
			const forecastBudgetId = generateId();
			const forecastCheckingId = generateId();
			const forecastSavingsId = generateId();
			const forecastTrackingId = generateId();
			const forecastIncomeGroupId = generateId();
			const forecastExpenseGroupId = generateId();
			const dividendsCatId = generateId();
			const loanPaymentCatId = generateId();

			db.insert(schema.budget)
				.values({
					id: forecastBudgetId,
					name: "Forecast Transfers",
					currency: "USD",
					mode: "forecast",
					createdBy: userId,
					createdAt: now,
					updatedAt: now,
				})
				.run();
			db.insert(schema.financialAccount)
				.values([
					{
						id: forecastCheckingId,
						budgetId: forecastBudgetId,
						name: "Checking",
						type: "checking",
						onBudget: true,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: forecastSavingsId,
						budgetId: forecastBudgetId,
						name: "Savings",
						type: "savings",
						onBudget: true,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: forecastTrackingId,
						budgetId: forecastBudgetId,
						name: "Brokerage",
						type: "other_asset",
						onBudget: false,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();
			db.insert(schema.categoryGroup)
				.values([
					{
						id: forecastIncomeGroupId,
						budgetId: forecastBudgetId,
						name: "Income",
						kind: "income",
						sortOrder: 0,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: forecastExpenseGroupId,
						budgetId: forecastBudgetId,
						name: "Bills",
						kind: "expense",
						sortOrder: 1,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();
			db.insert(schema.category)
				.values([
					{
						id: dividendsCatId,
						groupId: forecastIncomeGroupId,
						name: "Interest & Dividends",
						sortOrder: 0,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: loanPaymentCatId,
						groupId: forecastExpenseGroupId,
						name: "Loan Payment",
						sortOrder: 0,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			const fIntOut = generateId();
			const fIntIn = generateId();
			const fUncatOutBudget = generateId();
			const fUncatOutTrack = generateId();
			const fUncatInBudget = generateId();
			const fUncatInTrack = generateId();
			const fCatOutBudget = generateId();
			const fCatOutTrack = generateId();
			const fCatIncBudget = generateId();
			const fCatIncTrack = generateId();

			db.insert(schema.transaction)
				.values([
					// Budget <-> Budget (excluded)
					{
						id: fIntOut,
						accountId: forecastCheckingId,
						date: "2026-04-01",
						amount: -50000,
						categoryId: null,
						transferTransactionId: fIntIn,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: fIntIn,
						accountId: forecastSavingsId,
						date: "2026-04-01",
						amount: 50000,
						categoryId: null,
						transferTransactionId: fIntOut,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Uncategorized Budget -> Tracking (excluded from spending in Forecast Mode)
					{
						id: fUncatOutBudget,
						accountId: forecastCheckingId,
						date: "2026-04-02",
						amount: -30000,
						categoryId: null,
						transferTransactionId: fUncatOutTrack,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: fUncatOutTrack,
						accountId: forecastTrackingId,
						date: "2026-04-02",
						amount: 30000,
						categoryId: null,
						transferTransactionId: fUncatOutBudget,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Uncategorized Tracking -> Budget (excluded from income & spending in Forecast Mode)
					{
						id: fUncatInBudget,
						accountId: forecastCheckingId,
						date: "2026-04-03",
						amount: 12000,
						categoryId: null,
						transferTransactionId: fUncatInTrack,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: fUncatInTrack,
						accountId: forecastTrackingId,
						date: "2026-04-03",
						amount: -12000,
						categoryId: null,
						transferTransactionId: fUncatInBudget,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Categorized Budget -> Tracking expense (-18000 Loan Payment)
					{
						id: fCatOutBudget,
						accountId: forecastCheckingId,
						date: "2026-04-05",
						amount: -18000,
						categoryId: loanPaymentCatId,
						transferTransactionId: fCatOutTrack,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: fCatOutTrack,
						accountId: forecastTrackingId,
						date: "2026-04-05",
						amount: 18000,
						categoryId: null,
						transferTransactionId: fCatOutBudget,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Categorized Tracking -> Budget income (+22000 Interest & Dividends)
					{
						id: fCatIncBudget,
						accountId: forecastCheckingId,
						date: "2026-04-08",
						amount: 22000,
						categoryId: dividendsCatId,
						transferTransactionId: fCatIncTrack,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: fCatIncTrack,
						accountId: forecastTrackingId,
						date: "2026-04-08",
						amount: -22000,
						categoryId: null,
						transferTransactionId: fCatIncBudget,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			expect(
				service.getIncomeExpense(
					forecastBudgetId,
					monthsReportPeriod("2026-04", "2026-04"),
				).rows,
			).toEqual([
				{ month: "2026-04", income: 22000, expenses: 18000, net: 4000 },
			]);
			expect(
				service.getSpendingBreakdown(
					forecastBudgetId,
					monthsReportPeriod("2026-04", "2026-04"),
				),
			).toEqual({
				startDate: "2026-04-01",
				endDate: "2026-04-30",
				total: 18000,
				items: [
					{
						categoryId: loanPaymentCatId,
						categoryName: "Loan Payment",
						amount: 18000,
					},
				],
				positiveInflowCategories: [],
			});
		});
	});

	describe("getNetWorth", () => {
		it("includes tracking accounts, opening/adjustment entries, transfers, and prior balances accurately", async () => {
			const now = new Date();
			const tOut = generateId();
			const tIn = generateId();

			db.insert(schema.transaction)
				.values([
					// Prior month (Dec 2025): tracking account opening balance +500000
					{
						id: generateId(),
						accountId: trackingId,
						date: "2025-12-15",
						amount: 500000,
						entryKind: "opening",
						createdAt: now,
						updatedAt: now,
					},
					// Jan 2026: Checking opening +100000, Credit Card opening -20000
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-01-01",
						amount: 100000,
						entryKind: "opening",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						accountId: creditCardId,
						date: "2026-01-01",
						amount: -20000,
						entryKind: "opening",
						createdAt: now,
						updatedAt: now,
					},
					// Feb 2026: Transfer -20000 from Checking to Credit Card (pays off liability!)
					// Assets drop by 20000, liabilities drop by 20000, net worth unchanged from transfer
					{
						id: tOut,
						accountId: checkingId,
						date: "2026-02-10",
						amount: -20000,
						transferTransactionId: tIn,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					{
						id: tIn,
						accountId: creditCardId,
						date: "2026-02-10",
						amount: 20000,
						transferTransactionId: tOut,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Feb 2026: Tracking account market gain adjustment +50000
					{
						id: generateId(),
						accountId: trackingId,
						date: "2026-02-28",
						amount: 50000,
						entryKind: "adjustment",
						createdAt: now,
						updatedAt: now,
					},
					// Mar 2026: Credit card spending -15000
					{
						id: generateId(),
						accountId: creditCardId,
						date: "2026-03-15",
						amount: -15000,
						categoryId: groceriesId,
						entryKind: "normal",
						createdAt: now,
						updatedAt: now,
					},
					// Other budget transaction (must not leak)
					{
						id: generateId(),
						accountId: otherAccountId,
						date: "2026-01-01",
						amount: 999999,
						entryKind: "opening",
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			const report = await service.getNetWorth(
				budgetId,
				monthsReportPeriod("2026-01", "2026-03"),
			);

			expect(report.points).toMatchObject([
				// Jan: Tracking 500k + Checking 100k = 600k assets; CC -20k = 20k liabilities; NW = 580k
				{
					month: "2026-01",
					assets: 600000,
					liabilities: 20000,
					netWorth: 580000,
				},
				// Feb: Tracking 550k + Checking 80k = 630k assets; CC 0 = 0 liabilities; NW = 630k
				{ month: "2026-02", assets: 630000, liabilities: 0, netWorth: 630000 },
				// Mar: Tracking 550k + Checking 80k = 630k assets; CC -15k = 15k liabilities; NW = 615k
				{
					month: "2026-03",
					assets: 630000,
					liabilities: 15000,
					netWorth: 615000,
				},
			]);
		});
	});

	describe("per-transaction isHidden semantics (ADR-0002)", () => {
		it("excludes hidden transactions and their splits from Spending Breakdown and Income vs. Expense while keeping them in Net Worth (Zero-Based Mode)", async () => {
			const now = new Date();
			const hiddenSplitId = generateId();
			const hiddenTransferOutId = generateId();
			const hiddenTransferInId = generateId();

			db.insert(schema.transaction)
				.values([
					// Opening balance: 100,000
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-03-01",
						amount: 100000,
						entryKind: "opening",
						createdAt: now,
						updatedAt: now,
					},
					// Visible income: +50,000
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-03-02",
						amount: 50000,
						categoryId: null,
						entryKind: "normal",
						isHidden: false,
						createdAt: now,
						updatedAt: now,
					},
					// Hidden income: +20,000 (excluded from Income vs Expense, included in Net Worth)
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-03-03",
						amount: 20000,
						categoryId: null,
						entryKind: "normal",
						isHidden: true,
						createdAt: now,
						updatedAt: now,
					},
					// Visible groceries spending: -12,000
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-03-05",
						amount: -12000,
						categoryId: groceriesId,
						entryKind: "normal",
						isHidden: false,
						createdAt: now,
						updatedAt: now,
					},
					// Hidden groceries spending: -8,000
					{
						id: generateId(),
						accountId: checkingId,
						date: "2026-03-06",
						amount: -8000,
						categoryId: groceriesId,
						entryKind: "normal",
						isHidden: true,
						createdAt: now,
						updatedAt: now,
					},
					// Hidden split transaction: -15,000 split across dining & rent
					{
						id: hiddenSplitId,
						accountId: checkingId,
						date: "2026-03-07",
						amount: -15000,
						categoryId: null,
						entryKind: "normal",
						isHidden: true,
						createdAt: now,
						updatedAt: now,
					},
					// Hidden categorized cross-boundary transfer Checking -> Tracking: -10,000
					{
						id: hiddenTransferOutId,
						accountId: checkingId,
						date: "2026-03-08",
						amount: -10000,
						categoryId: rentId,
						transferTransactionId: hiddenTransferInId,
						entryKind: "normal",
						isHidden: true,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: hiddenTransferInId,
						accountId: trackingId,
						date: "2026-03-08",
						amount: 10000,
						categoryId: null,
						transferTransactionId: hiddenTransferOutId,
						entryKind: "normal",
						isHidden: false,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			db.insert(schema.transactionSplit)
				.values([
					{
						id: generateId(),
						transactionId: hiddenSplitId,
						categoryId: diningId,
						amount: -9000,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						transactionId: hiddenSplitId,
						categoryId: rentId,
						amount: -6000,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			const spending = service.getSpendingBreakdown(
				budgetId,
				monthsReportPeriod("2026-03", "2026-03"),
			);
			expect(spending.total).toBe(12000);
			expect(spending.items).toEqual([
				{ categoryId: groceriesId, categoryName: "Groceries", amount: 12000 },
			]);

			const incomeExpense = service.getIncomeExpense(
				budgetId,
				monthsReportPeriod("2026-03", "2026-03"),
			);
			expect(incomeExpense.rows).toEqual([
				{ month: "2026-03", income: 50000, expenses: 12000, net: 38000 },
			]);

			// Net Worth MUST include all hidden transactions:
			// Checking = 100000 + 50000 + 20000 - 12000 - 8000 - 15000 - 10000 = 125000
			// Tracking = +10000
			// Total assets = 135000
			const netWorth = await service.getNetWorth(
				budgetId,
				monthsReportPeriod("2026-03", "2026-03"),
			);
			expect(netWorth.points).toMatchObject([
				{ month: "2026-03", assets: 135000, liabilities: 0, netWorth: 135000 },
			]);
		});

		it("excludes hidden income and expense transactions from Forecast Mode reports while keeping them in Net Worth", async () => {
			const now = new Date();
			const forecastBudgetId = generateId();
			const forecastCheckingId = generateId();
			const incomeGroupId = generateId();
			const expenseGroupId = generateId();
			const salaryCatId = generateId();
			const foodCatId = generateId();

			db.insert(schema.budget)
				.values({
					id: forecastBudgetId,
					name: "Forecast Reports",
					currency: "USD",
					mode: "forecast",
					createdBy: userId,
					createdAt: now,
					updatedAt: now,
				})
				.run();
			db.insert(schema.financialAccount)
				.values({
					id: forecastCheckingId,
					budgetId: forecastBudgetId,
					name: "Checking",
					type: "checking",
					onBudget: true,
					createdAt: now,
					updatedAt: now,
				})
				.run();
			db.insert(schema.categoryGroup)
				.values([
					{
						id: incomeGroupId,
						budgetId: forecastBudgetId,
						name: "Income",
						kind: "income",
						sortOrder: 0,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: expenseGroupId,
						budgetId: forecastBudgetId,
						name: "Expenses",
						kind: "expense",
						sortOrder: 1,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();
			db.insert(schema.category)
				.values([
					{
						id: salaryCatId,
						groupId: incomeGroupId,
						name: "Salary",
						sortOrder: 0,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: foodCatId,
						groupId: expenseGroupId,
						name: "Food",
						sortOrder: 0,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			db.insert(schema.transaction)
				.values([
					{
						id: generateId(),
						accountId: forecastCheckingId,
						date: "2026-03-01",
						amount: 300000,
						categoryId: salaryCatId,
						entryKind: "normal",
						isHidden: false,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						accountId: forecastCheckingId,
						date: "2026-03-02",
						amount: 100000,
						categoryId: salaryCatId,
						entryKind: "normal",
						isHidden: true,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						accountId: forecastCheckingId,
						date: "2026-03-05",
						amount: -40000,
						categoryId: foodCatId,
						entryKind: "normal",
						isHidden: false,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: generateId(),
						accountId: forecastCheckingId,
						date: "2026-03-06",
						amount: -25000,
						categoryId: foodCatId,
						entryKind: "normal",
						isHidden: true,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();

			expect(
				service.getSpendingBreakdown(
					forecastBudgetId,
					monthsReportPeriod("2026-03", "2026-03"),
				),
			).toMatchObject({
				total: 40000,
				items: [{ categoryId: foodCatId, categoryName: "Food", amount: 40000 }],
			});
			expect(
				service.getIncomeExpense(
					forecastBudgetId,
					monthsReportPeriod("2026-03", "2026-03"),
				).rows,
			).toEqual([
				{ month: "2026-03", income: 300000, expenses: 40000, net: 260000 },
			]);
			// Net worth includes hidden +100k and -25k: 300k + 100k - 40k - 25k = 335k
			expect(
				(
					await service.getNetWorth(
						forecastBudgetId,
						monthsReportPeriod("2026-03", "2026-03"),
					)
				).points,
			).toMatchObject([
				{ month: "2026-03", assets: 335000, liabilities: 0, netWorth: 335000 },
			]);
		});
	});
});
