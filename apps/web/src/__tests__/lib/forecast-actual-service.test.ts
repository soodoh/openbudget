import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { monthsReportPeriod } from "@/lib/contracts/report-period";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import {
	ForecastActualService,
	ForecastActualServiceError,
} from "@/lib/services/forecast-actual-service";
import { ReportService } from "@/lib/services/report-service";
import { createTestDb } from "../test-utils";

describe("ForecastActualService (shared Forecast budget Actual query contract)", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let service: ForecastActualService;
	let accounts: AccountService;
	let reports: ReportService;
	let userId: string;
	let forecastBudgetId: string;
	let zbBudgetId: string;
	let checkingId: string;
	let savingsId: string;
	let trackingId: string;
	let salaryId: string;
	let groceriesId: string;
	let diningId: string;

	beforeEach(() => {
		db = createTestDb();
		service = new ForecastActualService(db);
		accounts = new AccountService(db);
		reports = new ReportService(db);
		const now = new Date();

		userId = generateId();
		forecastBudgetId = generateId();
		zbBudgetId = generateId();
		checkingId = generateId();
		savingsId = generateId();
		trackingId = generateId();
		const incomeGroupId = generateId();
		const expenseGroupId = generateId();
		salaryId = generateId();
		groceriesId = generateId();
		diningId = generateId();

		db.insert(schema.user)
			.values({
				id: userId,
				name: "Forecast User",
				email: "forecast@example.com",
				emailVerified: false,
				createdAt: now,
				updatedAt: now,
			})
			.run();

		db.insert(schema.budget)
			.values([
				{
					id: forecastBudgetId,
					name: "Forecast Budget",
					currency: "USD",
					mode: "forecast",
					createdBy: userId,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: zbBudgetId,
					name: "Zero-Based Budget",
					currency: "USD",
					mode: "zero_based",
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
					budgetId: forecastBudgetId,
					name: "Checking",
					type: "checking",
					onBudget: true,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: savingsId,
					budgetId: forecastBudgetId,
					name: "Savings",
					type: "savings",
					onBudget: true,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: trackingId,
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
					id: salaryId,
					groupId: incomeGroupId,
					name: "Salary",
					sortOrder: 0,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: groceriesId,
					groupId: expenseGroupId,
					name: "Groceries",
					sortOrder: 0,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: diningId,
					groupId: expenseGroupId,
					name: "Dining",
					sortOrder: 1,
					createdAt: now,
					updatedAt: now,
				},
			])
			.run();
	});

	it("rejects Zero-Based budgets with 422, missing budgets with 404, and invalid month ranges with 400", () => {
		expect(() =>
			service.getMonthlyActuals(zbBudgetId, "2026-03", "2026-03"),
		).toThrow(
			expect.objectContaining({
				name: "ForecastActualServiceError",
				status: 422,
			}),
		);

		expect(() =>
			service.getMonthlyActuals("missing-budget", "2026-03", "2026-03"),
		).toThrow(expect.objectContaining({ status: 404 }));

		for (const [start, end] of [
			["2026-13", "2026-13"],
			["2026-04", "2026-03"],
		]) {
			try {
				service.getMonthlyActuals(forecastBudgetId, start, end);
				expect.unreachable("Should have thrown 400");
			} catch (err) {
				expect(err).toBeInstanceOf(ForecastActualServiceError);
				expect((err as ForecastActualServiceError).status).toBe(400);
			}
		}
	});

	it("excludes hidden transactions (regular, splits, refunds, transfers) from Forecast Actual while keeping them in account balances and Net Worth", async () => {
		const now = new Date();
		const visibleSplitId = generateId();
		const hiddenSplitId = generateId();
		const internalOutId = generateId();
		const internalInId = generateId();
		const crossOutVisibleId = generateId();
		const crossInVisibleId = generateId();
		const crossOutHiddenId = generateId();
		const crossInHiddenId = generateId();

		db.insert(schema.transaction)
			.values([
				// Opening balance (excluded from Actual, included in balance/Net Worth): +200,000
				{
					id: generateId(),
					accountId: checkingId,
					date: "2026-03-01",
					amount: 200000,
					entryKind: "opening",
					createdAt: now,
					updatedAt: now,
				},
				// Visible salary: +400,000
				{
					id: generateId(),
					accountId: checkingId,
					date: "2026-03-02",
					amount: 400000,
					categoryId: salaryId,
					entryKind: "normal",
					isHidden: false,
					createdAt: now,
					updatedAt: now,
				},
				// Hidden salary bonus: +150,000 (excluded from Actual)
				{
					id: generateId(),
					accountId: checkingId,
					date: "2026-03-03",
					amount: 150000,
					categoryId: salaryId,
					entryKind: "normal",
					isHidden: true,
					createdAt: now,
					updatedAt: now,
				},
				// Visible groceries outflow (-30,000) + visible refund (+5,000) => net 25,000
				{
					id: generateId(),
					accountId: checkingId,
					date: "2026-03-05",
					amount: -30000,
					categoryId: groceriesId,
					entryKind: "normal",
					isHidden: false,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: generateId(),
					accountId: checkingId,
					date: "2026-03-06",
					amount: 5000,
					categoryId: groceriesId,
					entryKind: "normal",
					isHidden: false,
					createdAt: now,
					updatedAt: now,
				},
				// Hidden groceries outflow (-45,000) => excluded from Actual
				{
					id: generateId(),
					accountId: checkingId,
					date: "2026-03-07",
					amount: -45000,
					categoryId: groceriesId,
					entryKind: "normal",
					isHidden: true,
					createdAt: now,
					updatedAt: now,
				},
				// Visible split transaction: -10,000 groceries + -8,000 dining
				{
					id: visibleSplitId,
					accountId: checkingId,
					date: "2026-03-08",
					amount: -18000,
					categoryId: null,
					entryKind: "normal",
					isHidden: false,
					createdAt: now,
					updatedAt: now,
				},
				// Hidden split transaction: -50,000 dining (excluded from Actual)
				{
					id: hiddenSplitId,
					accountId: checkingId,
					date: "2026-03-09",
					amount: -50000,
					categoryId: null,
					entryKind: "normal",
					isHidden: true,
					createdAt: now,
					updatedAt: now,
				},
				// Budget <-> Budget transfer (always excluded from Actual): -20,000
				{
					id: internalOutId,
					accountId: checkingId,
					date: "2026-03-10",
					amount: -20000,
					categoryId: null,
					transferTransactionId: internalInId,
					entryKind: "normal",
					isHidden: false,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: internalInId,
					accountId: savingsId,
					date: "2026-03-10",
					amount: 20000,
					categoryId: null,
					transferTransactionId: internalOutId,
					entryKind: "normal",
					isHidden: false,
					createdAt: now,
					updatedAt: now,
				},
				// Visible categorized cross-boundary transfer Checking -> Tracking: -12,000 dining
				{
					id: crossOutVisibleId,
					accountId: checkingId,
					date: "2026-03-11",
					amount: -12000,
					categoryId: diningId,
					transferTransactionId: crossInVisibleId,
					entryKind: "normal",
					isHidden: false,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: crossInVisibleId,
					accountId: trackingId,
					date: "2026-03-11",
					amount: 12000,
					categoryId: null,
					transferTransactionId: crossOutVisibleId,
					entryKind: "normal",
					isHidden: false,
					createdAt: now,
					updatedAt: now,
				},
				// Hidden categorized cross-boundary transfer Checking -> Tracking: -9,000 dining (excluded)
				{
					id: crossOutHiddenId,
					accountId: checkingId,
					date: "2026-03-12",
					amount: -9000,
					categoryId: diningId,
					transferTransactionId: crossInHiddenId,
					entryKind: "normal",
					isHidden: true,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: crossInHiddenId,
					accountId: trackingId,
					date: "2026-03-12",
					amount: 9000,
					categoryId: null,
					transferTransactionId: crossOutHiddenId,
					entryKind: "normal",
					isHidden: false,
					createdAt: now,
					updatedAt: now,
				},
				// Visible uncategorized income (+3,000) & hidden uncategorized expense (-4,000)
				{
					id: generateId(),
					accountId: checkingId,
					date: "2026-03-13",
					amount: 3000,
					categoryId: null,
					entryKind: "normal",
					isHidden: false,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: generateId(),
					accountId: checkingId,
					date: "2026-03-14",
					amount: -4000,
					categoryId: null,
					entryKind: "normal",
					isHidden: true,
					createdAt: now,
					updatedAt: now,
				},
			])
			.run();

		db.insert(schema.transactionSplit)
			.values([
				{
					id: generateId(),
					transactionId: visibleSplitId,
					categoryId: groceriesId,
					amount: -10000,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: generateId(),
					transactionId: visibleSplitId,
					categoryId: diningId,
					amount: -8000,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: generateId(),
					transactionId: hiddenSplitId,
					categoryId: diningId,
					amount: -50000,
					createdAt: now,
					updatedAt: now,
				},
			])
			.run();

		const result = service.getMonthlyActuals(
			forecastBudgetId,
			"2026-03",
			"2026-03",
		);

		expect(result.months).toEqual([
			{
				month: "2026-03",
				categories: [
					{
						categoryId: salaryId,
						categoryName: "Salary",
						groupKind: "income",
						actual: 400000,
					},
					{
						categoryId: groceriesId,
						categoryName: "Groceries",
						groupKind: "expense",
						// 30,000 - 5,000 refund + 10,000 split = 35,000
						actual: 35000,
					},
					{
						categoryId: diningId,
						categoryName: "Dining",
						groupKind: "expense",
						// 8,000 split + 12,000 visible cross-boundary transfer = 20,000
						actual: 20000,
					},
				],
				uncategorizedIncome: 3000,
				uncategorizedExpenses: 0,
				totalIncomeActual: 403000,
				totalExpenseActual: 55000,
			},
		]);

		// Matches Income vs. Expense report totals 1:1 in Forecast Mode
		expect(
			reports.getIncomeExpense(
				forecastBudgetId,
				monthsReportPeriod("2026-03", "2026-03"),
			).rows,
		).toEqual([
			{ month: "2026-03", income: 403000, expenses: 55000, net: 348000 },
		]);

		// Account balances & Net Worth STILL include all hidden transactions:
		// Checking = 200000 + 400000 + 150000 - 30000 + 5000 - 45000 - 18000 - 50000 - 20000 - 12000 - 9000 + 3000 - 4000 = 570000
		// Savings = 20000
		// Tracking = 12000 + 9000 = 21000
		// Net Worth = 611000
		expect(accounts.getById(forecastBudgetId, checkingId).workingBalance).toBe(
			570000,
		);
		expect(
			(
				await reports.getNetWorth(
					forecastBudgetId,
					monthsReportPeriod("2026-03", "2026-03"),
				)
			).points,
		).toMatchObject([
			{ month: "2026-03", assets: 611000, liabilities: 0, netWorth: 611000 },
		]);
	});
});
