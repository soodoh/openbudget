import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import {
	ReportService,
	ReportServiceError,
} from "@/lib/services/report-service";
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
					type: "tracking",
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

	describe("month validation", () => {
		it("rejects invalid startMonth, invalid endMonth, or startMonth > endMonth with 400", () => {
			const invalidCases: Array<[string, string]> = [
				["2026-13", "2026-13"],
				["2026-01", "not-a-month"],
				["2026-05", "2026-03"],
			];

			for (const [start, end] of invalidCases) {
				for (const fn of [
					() => service.getSpendingBreakdown(budgetId, start, end),
					() => service.getIncomeExpense(budgetId, start, end),
					() => service.getNetWorth(budgetId, start, end),
				]) {
					try {
						fn();
						expect.unreachable("Should have thrown 400");
					} catch (err) {
						expect(err).toBeInstanceOf(ReportServiceError);
						expect((err as ReportServiceError).status).toBe(400);
					}
				}
			}
		});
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
				"2026-03",
				"2026-03",
			);

			expect(report.startMonth).toBe("2026-03");
			expect(report.endMonth).toBe("2026-03");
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

			const report = service.getIncomeExpense(budgetId, "2026-01", "2026-03");

			expect(report.rows).toEqual([
				{ month: "2026-01", income: 500000, expenses: 180000, net: 320000 },
				{ month: "2026-02", income: 0, expenses: 0, net: 0 },
				{ month: "2026-03", income: 500000, expenses: 100000, net: 400000 },
			]);
		});
	});

	describe("getNetWorth", () => {
		it("includes tracking accounts, opening/adjustment entries, transfers, and prior balances accurately", () => {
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

			const report = service.getNetWorth(budgetId, "2026-01", "2026-03");

			expect(report.points).toEqual([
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
});
