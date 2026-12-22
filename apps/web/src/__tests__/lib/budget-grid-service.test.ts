import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type {
	AssignmentBatchInput,
	MoveMoneyInput,
} from "@/lib/contracts/budget";
import type { AccountType, Month } from "@/lib/contracts/common";
import { monthsReportPeriod } from "@/lib/contracts/report-period";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { AutoAssignService } from "@/lib/services/auto-assign-service";
import {
	AssignmentConflictError,
	BudgetGridService,
} from "@/lib/services/budget-grid-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { ReportService } from "@/lib/services/report-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TargetService } from "@/lib/services/target-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

function budgetGridForMember(
	db: BunSQLiteDatabase<typeof schema>,
	userId: string,
) {
	const service = new BudgetGridService(db);
	return {
		getGridData: (budgetId: string, month: Month) =>
			service.getGridData(budgetId, month),
		assignMoney: (
			budgetId: string,
			categoryId: string,
			month: Month,
			amount: number,
		) => service.assignMoney(budgetId, categoryId, month, amount, userId),
		applyAssignmentBatch: (budgetId: string, input: AssignmentBatchInput) =>
			service.applyAssignmentBatch(budgetId, input, userId),
		moveMoney: (budgetId: string, input: MoveMoneyInput) =>
			service.moveMoney(budgetId, input, userId),
	};
}

describe("BudgetGridService", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let gridService: ReturnType<typeof budgetGridForMember>;
	let categoryService: CategoryService;
	let budgetId: string;
	let userId: string;
	let accountId: string;

	beforeEach(() => {
		db = createTestDb();
		categoryService = new CategoryService(db);

		userId = generateId();
		gridService = budgetGridForMember(db, userId);
		budgetId = generateId();
		accountId = generateId();
		const now = new Date();

		db.insert(schema.user)
			.values({
				id: userId,
				name: "Test User",
				email: "test@example.com",
				emailVerified: false,
				createdAt: now,
				updatedAt: now,
			})
			.run();

		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: "Test Budget",
				currency: "USD",
				createdBy: userId,
				createdAt: now,
				updatedAt: now,
			})
			.run();

		db.insert(schema.budgetMember)
			.values({ id: generateId(), budgetId, userId, role: "owner" })
			.run();

		db.insert(schema.financialAccount)
			.values({
				id: accountId,
				budgetId,
				name: "Checking",
				type: "checking",
				onBudget: true,
				createdAt: now,
				updatedAt: now,
			})
			.run();
	});

	it("returns zeroes cleanly for a fresh budget with no data", () => {
		const grid = gridService.getGridData(budgetId, "2026-03");
		expect(grid.readyToAssign).toBe(0);
		expect(grid.currency).toBe("USD");
		expect(grid.month).toBe("2026-03");
		expect(grid.groups).toHaveLength(0);
	});

	it("returns groups with nested categories ordered by sortOrder", () => {
		const g1 = categoryService.createGroup(budgetId, { name: "Housing" });
		const g2 = categoryService.createGroup(budgetId, { name: "Food" });
		categoryService.createCategory(budgetId, g1.id, { name: "Rent" });
		categoryService.createCategory(budgetId, g1.id, { name: "Utilities" });
		categoryService.createCategory(budgetId, g2.id, { name: "Groceries" });
		const grid = gridService.getGridData(budgetId, "2026-03");
		expect(grid.groups).toHaveLength(2);
		expect(grid.groups[0].name).toBe("Housing");
		expect(grid.groups[0].categories).toHaveLength(2);
		expect(grid.groups[0].categories[0].name).toBe("Rent");
		expect(grid.groups[1].name).toBe("Food");
		expect(grid.groups[1].categories).toHaveLength(1);
	});

	it("returns correct assigned amounts from monthlyBudget", () => {
		const group = categoryService.createGroup(budgetId, { name: "Housing" });
		const cat = categoryService.createCategory(budgetId, group.id, {
			name: "Rent",
		});
		gridService.assignMoney(budgetId, cat.id, "2026-03", 180000);
		const grid = gridService.getGridData(budgetId, "2026-03");
		expect(grid.groups[0].categories[0].assigned).toBe(180000);
	});

	it("computes activity from transactions", () => {
		const group = categoryService.createGroup(budgetId, { name: "Housing" });
		const cat = categoryService.createCategory(budgetId, group.id, {
			name: "Rent",
		});
		db.insert(schema.transaction)
			.values({
				id: generateId(),
				accountId,
				date: "2026-03-15",
				amount: -180000,
				categoryId: cat.id,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		const grid = gridService.getGridData(budgetId, "2026-03");
		expect(grid.groups[0].categories[0].activity).toBe(-180000);
	});

	it("computes available as cumulative assigned + cumulative activity", () => {
		const group = categoryService.createGroup(budgetId, { name: "Housing" });
		const cat = categoryService.createCategory(budgetId, group.id, {
			name: "Rent",
		});
		gridService.assignMoney(budgetId, cat.id, "2026-02", 180000);
		gridService.assignMoney(budgetId, cat.id, "2026-03", 180000);
		db.insert(schema.transaction)
			.values({
				id: generateId(),
				accountId,
				date: "2026-02-15",
				amount: -180000,
				categoryId: cat.id,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		const grid = gridService.getGridData(budgetId, "2026-03");
		expect(grid.groups[0].categories[0].available).toBe(180000);
	});

	it("computes Ready to Assign correctly (income - total assigned)", () => {
		const group = categoryService.createGroup(budgetId, { name: "Housing" });
		const cat = categoryService.createCategory(budgetId, group.id, {
			name: "Rent",
		});
		db.insert(schema.transaction)
			.values({
				id: generateId(),
				accountId,
				date: "2026-03-01",
				amount: 500000,
				categoryId: null,
				transferTransactionId: null,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		gridService.assignMoney(budgetId, cat.id, "2026-03", 180000);
		const grid = gridService.getGridData(budgetId, "2026-03");
		expect(grid.readyToAssign).toBe(320000);
	});

	it("Ready to Assign goes negative when over-assigned", () => {
		const group = categoryService.createGroup(budgetId, { name: "Housing" });
		const cat = categoryService.createCategory(budgetId, group.id, {
			name: "Rent",
		});
		db.insert(schema.transaction)
			.values({
				id: generateId(),
				accountId,
				date: "2026-03-01",
				amount: 100000,
				categoryId: null,
				transferTransactionId: null,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		gridService.assignMoney(budgetId, cat.id, "2026-03", 200000);
		const grid = gridService.getGridData(budgetId, "2026-03");
		expect(grid.readyToAssign).toBe(-100000);
	});

	it("assignMoney creates new monthlyBudget row when none exists", () => {
		const group = categoryService.createGroup(budgetId, { name: "Housing" });
		const cat = categoryService.createCategory(budgetId, group.id, {
			name: "Rent",
		});
		gridService.assignMoney(budgetId, cat.id, "2026-03", 180000);
		const rows = db.select().from(schema.monthlyBudget).all();
		expect(rows).toHaveLength(1);
		expect(rows[0].assigned).toBe(180000);
		expect(rows[0].categoryId).toBe(cat.id);
		expect(rows[0].month).toBe("2026-03");
	});

	it("assignMoney updates existing monthlyBudget row (upsert)", () => {
		const group = categoryService.createGroup(budgetId, { name: "Housing" });
		const cat = categoryService.createCategory(budgetId, group.id, {
			name: "Rent",
		});
		gridService.assignMoney(budgetId, cat.id, "2026-03", 180000);
		gridService.assignMoney(budgetId, cat.id, "2026-03", 200000);
		const grid = gridService.getGridData(budgetId, "2026-03");
		expect(grid.groups[0].categories[0].assigned).toBe(200000);
	});

	it("moveMoney adjusts both categories atomically", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const cat1 = categoryService.createCategory(budgetId, group.id, {
			name: "Rent",
		});
		const cat2 = categoryService.createCategory(budgetId, group.id, {
			name: "Food",
		});
		gridService.assignMoney(budgetId, cat1.id, "2026-03", 180000);
		gridService.assignMoney(budgetId, cat2.id, "2026-03", 40000);
		gridService.moveMoney(budgetId, {
			fromCategoryId: cat1.id,
			toCategoryId: cat2.id,
			month: "2026-03",
			amount: 50000,
		});
		const grid = gridService.getGridData(budgetId, "2026-03");
		// biome-ignore lint/style/noNonNullAssertion: test data is known to exist
		const rent = grid.groups[0].categories.find((c) => c.name === "Rent")!;
		// biome-ignore lint/style/noNonNullAssertion: test data is known to exist
		const food = grid.groups[0].categories.find((c) => c.name === "Food")!;
		expect(rent.assigned).toBe(130000);
		expect(food.assigned).toBe(90000);
	});

	it("rejects zero-amount moves without changing assignments", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const cat1 = categoryService.createCategory(budgetId, group.id, {
			name: "Rent",
		});
		const cat2 = categoryService.createCategory(budgetId, group.id, {
			name: "Food",
		});
		gridService.assignMoney(budgetId, cat1.id, "2026-03", 180000);
		expect(() =>
			gridService.moveMoney(budgetId, {
				fromCategoryId: cat1.id,
				toCategoryId: cat2.id,
				month: "2026-03",
				amount: 0,
			}),
		).toThrow(expect.objectContaining({ status: 400 }));
		const grid = gridService.getGridData(budgetId, "2026-03");
		// biome-ignore lint/style/noNonNullAssertion: test data is known to exist
		const rent = grid.groups[0].categories.find((c) => c.name === "Rent")!;
		expect(rent.assigned).toBe(180000);
	});

	it("correctly handles split transactions (activity attributed to split categories)", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const cat1 = categoryService.createCategory(budgetId, group.id, {
			name: "Groceries",
		});
		const cat2 = categoryService.createCategory(budgetId, group.id, {
			name: "Household",
		});
		const txId = generateId();
		db.insert(schema.transaction)
			.values({
				id: txId,
				accountId,
				date: "2026-03-15",
				amount: -10000,
				categoryId: null,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		db.insert(schema.transactionSplit)
			.values([
				{
					id: generateId(),
					transactionId: txId,
					categoryId: cat1.id,
					amount: -6000,
					createdAt: new Date(),
					updatedAt: new Date(),
				},
				{
					id: generateId(),
					transactionId: txId,
					categoryId: cat2.id,
					amount: -4000,
					createdAt: new Date(),
					updatedAt: new Date(),
				},
			])
			.run();
		const grid = gridService.getGridData(budgetId, "2026-03");
		// biome-ignore lint/style/noNonNullAssertion: test data is known to exist
		const groceries = grid.groups[0].categories.find(
			(c) => c.name === "Groceries",
		)!;
		// biome-ignore lint/style/noNonNullAssertion: test data is known to exist
		const household = grid.groups[0].categories.find(
			(c) => c.name === "Household",
		)!;
		expect(groceries.activity).toBe(-6000);
		expect(household.activity).toBe(-4000);
	});

	it("excludes off-budget account transactions from activity", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const cat = categoryService.createCategory(budgetId, group.id, {
			name: "Rent",
		});
		const offBudgetAccountId = generateId();
		db.insert(schema.financialAccount)
			.values({
				id: offBudgetAccountId,
				budgetId,
				name: "Investment",
				type: "other_asset",
				onBudget: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		db.insert(schema.transaction)
			.values({
				id: generateId(),
				accountId: offBudgetAccountId,
				date: "2026-03-15",
				amount: -50000,
				categoryId: cat.id,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		const grid = gridService.getGridData(budgetId, "2026-03");
		expect(grid.groups[0].categories[0].activity).toBe(0);
	});

	it("excludes transfers from Ready to Assign income", () => {
		db.insert(schema.transaction)
			.values({
				id: generateId(),
				accountId,
				date: "2026-03-01",
				amount: 500000,
				categoryId: null,
				transferTransactionId: null,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		const transferId = generateId();
		db.insert(schema.transaction)
			.values({
				id: transferId,
				accountId,
				date: "2026-03-01",
				amount: 100000,
				categoryId: null,
				transferTransactionId: "some-linked-tx",
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		const grid = gridService.getGridData(budgetId, "2026-03");
		expect(grid.readyToAssign).toBe(500000);
	});

	function addTransaction(
		values: Omit<typeof schema.transaction.$inferInsert, "id" | "accountId"> & {
			id?: string;
			accountId?: string;
		},
	) {
		return db
			.insert(schema.transaction)
			.values({ id: generateId(), accountId, ...values })
			.returning()
			.get();
	}

	function addAccount(name: string, type: AccountType, onBudget = true) {
		return db
			.insert(schema.financialAccount)
			.values({ id: generateId(), budgetId, name, type, onBudget })
			.returning()
			.get();
	}

	function addPaymentCategory(groupId: string, cardId: string, name: string) {
		return db
			.insert(schema.category)
			.values({ id: generateId(), groupId, name, linkedAccountId: cardId })
			.returning()
			.get();
	}

	function categoryBalances(month: string) {
		return Object.fromEntries(
			gridService
				.getGridData(budgetId, month)
				.groups.flatMap((group) => group.categories)
				.map((cat) => [cat.id, cat]),
		);
	}

	it("compares monthly Target baselines including snoozed and funded Targets without changing Ready to Assign", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const rent = categoryService.createCategory(budgetId, group.id, {
			name: "Rent",
		});
		const groceries = categoryService.createCategory(budgetId, group.id, {
			name: "Groceries",
		});
		const targets = new TargetService(db);
		targets.upsert(
			budgetId,
			rent.id,
			{
				cadence: "monthly",
				rolloverBehavior: "refill_up_to",
				amount: 10000,
			},
			"editor",
		);
		targets.upsert(
			budgetId,
			groceries.id,
			{
				cadence: "weekly",
				rolloverBehavior: "set_aside",
				dayOfWeek: 0,
				amount: 1000,
			},
			"editor",
		);
		targets.setSnoozed(budgetId, groceries.id, "2026-02", true, "owner");
		addTransaction({ date: "2026-02-01", amount: 50000 });
		addTransaction({ date: "2026-03-01", amount: -6000 });
		gridService.assignMoney(budgetId, rent.id, "2026-02", 8000);
		const read = () => gridService.getGridData(budgetId, "2026-02");
		const before = read();
		expect(before).toMatchObject({
			readyToAssign: 42000,
			summary: { totalUnderfunded: 2000 },
			targetsSummary: {
				currentMonthTotal: 14000,
				snoozedCount: 1,
				snoozedSubtotal: 4000,
				nextMonthTotal: 15000,
				referenceMonthlyIncome: null,
				incomeDelta: null,
			},
		});
		const budgets = new BudgetService(db);
		budgets.update(budgetId, { referenceMonthlyIncome: 20000 }, "editor");
		expect(read()).toMatchObject({
			readyToAssign: 42000,
			readyToAssignBreakdown: before.readyToAssignBreakdown,
			targetsSummary: { incomeDelta: 6000 },
		});
		budgets.update(budgetId, { referenceMonthlyIncome: 0 }, "editor");
		expect(read()).toMatchObject({
			readyToAssign: 42000,
			readyToAssignBreakdown: before.readyToAssignBreakdown,
			targetsSummary: { referenceMonthlyIncome: 0, incomeDelta: -14000 },
		});
		budgets.update(budgetId, { referenceMonthlyIncome: null }, "editor");
		expect(read()).toEqual(before);
		expect(gridService.getGridData(budgetId, "2026-03")).toMatchObject({
			targetsSummary: {
				currentMonthTotal: 15000,
				snoozedCount: 0,
				snoozedSubtotal: 0,
				nextMonthTotal: 14000,
			},
		});
	});

	it("uses the same payoff Target baseline for next month as when viewing that month", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const card = addAccount("Visa", "credit_card");
		const payment = addPaymentCategory(group.id, card.id, "Visa Payment");
		addTransaction({ date: "2026-02-01", amount: 50000 });
		addTransaction({ accountId: card.id, date: "2026-02-01", amount: -30000 });
		addTransaction({ accountId: card.id, date: "2026-03-01", amount: -2000 });
		new TargetService(db).upsert(
			budgetId,
			payment.id,
			{
				cadence: "custom",
				rolloverBehavior: "cc_payoff_by_date",
				targetDate: "2026-04-30",
			},
			"editor",
		);
		gridService.assignMoney(budgetId, payment.id, "2026-02", 4000);
		expect(gridService.getGridData(budgetId, "2026-02")).toMatchObject({
			targetsSummary: { currentMonthTotal: 10000, nextMonthTotal: 14000 },
		});
		expect(gridService.getGridData(budgetId, "2026-03")).toMatchObject({
			targetsSummary: { currentMonthTotal: 14000 },
		});
	});

	it("compares Yearly and Custom Target funding across resets and one-time completion", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const annual = categoryService.createCategory(budgetId, group.id, {
			name: "Annual Fee",
		});
		const refill = categoryService.createCategory(budgetId, group.id, {
			name: "Quarterly Bill",
		});
		const oneTime = categoryService.createCategory(budgetId, group.id, {
			name: "One-Time Bill",
		});
		const targets = new TargetService(db);
		targets.upsert(
			budgetId,
			annual.id,
			{
				cadence: "yearly",
				rolloverBehavior: "set_aside",
				amount: 1200,
				startMonth: "2026-02",
				targetDate: "2026-03-31",
			},
			"editor",
		);
		targets.upsert(
			budgetId,
			refill.id,
			{
				cadence: "custom",
				rolloverBehavior: "refill_up_to",
				amount: 900,
				startMonth: "2025-12",
				targetDate: "2026-02-28",
				intervalCount: 3,
				intervalUnit: "months",
			},
			"editor",
		);
		targets.upsert(
			budgetId,
			oneTime.id,
			{
				cadence: "custom",
				rolloverBehavior: "have_balance",
				amount: 1000,
				startMonth: "2026-02",
				targetDate: "2026-02-28",
			},
			"editor",
		);
		gridService.assignMoney(budgetId, annual.id, "2026-02", 400);
		gridService.assignMoney(budgetId, refill.id, "2026-01", 300);
		gridService.assignMoney(budgetId, refill.id, "2026-02", 600);
		gridService.assignMoney(budgetId, oneTime.id, "2026-02", 200);

		expect(gridService.getGridData(budgetId, "2026-02")).toMatchObject({
			targetsSummary: { currentMonthTotal: 2200, nextMonthTotal: 800 },
		});
		expect(gridService.getGridData(budgetId, "2026-03")).toMatchObject({
			targetsSummary: { currentMonthTotal: 800, nextMonthTotal: 100 },
		});
	});

	it("omits Zero-Based planning totals in Forecast Mode", () => {
		const forecast = new BudgetService(db).create(userId, {
			name: "Forecast",
			mode: "forecast",
		});
		expect(gridService.getGridData(forecast.id, "2026-02")).toMatchObject({
			targetsSummary: null,
		});
	});

	it("recalculates a payoff Target from debt in the viewed month and shares the shortfall with Auto-Assign", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const card = addAccount("Visa", "credit_card");
		const payment = addPaymentCategory(group.id, card.id, "Visa Payment");
		addTransaction({ date: "2026-02-01", amount: 50000 });
		addTransaction({ accountId: card.id, date: "2026-02-01", amount: -30000 });
		const targets = new TargetService(db);
		targets.upsert(
			budgetId,
			payment.id,
			{
				cadence: "custom",
				rolloverBehavior: "cc_payoff_by_date",
				targetDate: "2026-05-31",
			},
			"editor",
		);
		gridService.assignMoney(budgetId, payment.id, "2026-03", 4000);
		gridService.assignMoney(budgetId, payment.id, "2026-04", 1000);
		addTransaction({ accountId: card.id, date: "2026-04-01", amount: 6000 });
		expect(categoryBalances("2026-03")[payment.id]).toMatchObject({
			available: 4000,
			plan: {
				cardPayment: { debt: 30000, creditOverspent: 0 },
				status: "underfunded",
				needed: 6000,
				targetProgress: {
					baseline: 10000,
					shortfall: 6000,
					dueDate: "2026-05-31",
				},
			},
		});
		const preview = new AutoAssignService(db).preview(budgetId, {
			month: "2026-03",
			strategy: "underfunded",
		});
		expect(preview.items).toEqual([
			expect.objectContaining({
				categoryId: payment.id,
				before: 4000,
				after: 10000,
			}),
		]);
		addTransaction({ accountId: card.id, date: "2026-03-31", amount: 9000 });
		expect(categoryBalances("2026-03")[payment.id].plan).toMatchObject({
			cardPayment: { debt: 21000 },
			status: "underfunded",
			needed: 3000,
			targetProgress: { baseline: 7000, shortfall: 3000 },
		});
		gridService.assignMoney(budgetId, payment.id, "2026-03", 7000);
		expect(categoryBalances("2026-03")[payment.id].plan).toMatchObject({
			status: "funded",
			needed: 0,
			targetProgress: { baseline: 7000, shortfall: 0 },
		});
		expect(
			new AutoAssignService(db).preview(budgetId, {
				month: "2026-03",
				strategy: "underfunded",
			}).items,
		).toEqual([]);
	});

	it("offers only the card's new credit overspending, capped by the debt gap, and leaves old debt quiet", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const groceries = categoryService.createCategory(budgetId, group.id, {
			name: "Groceries",
		});
		const card = addAccount("Visa", "credit_card");
		const otherCard = addAccount("Mastercard", "credit_card");
		const payment = addPaymentCategory(group.id, card.id, "Visa Payment");
		const otherPayment = addPaymentCategory(
			group.id,
			otherCard.id,
			"Mastercard Payment",
		);
		addTransaction({ date: "2026-02-01", amount: 50000 });
		addTransaction({ accountId: card.id, date: "2026-02-01", amount: -10000 });
		addTransaction({
			accountId: otherCard.id,
			date: "2026-02-01",
			amount: -20000,
		});
		addTransaction({
			accountId: card.id,
			categoryId: groceries.id,
			date: "2026-03-05",
			amount: -5000,
		});
		addTransaction({
			accountId: card.id,
			categoryId: groceries.id,
			date: "2026-03-06",
			amount: 500,
		});
		gridService.assignMoney(budgetId, groceries.id, "2026-03", 2000);
		const autoAssign = new AutoAssignService(db);
		const preview = (month: Month) =>
			autoAssign.preview(budgetId, {
				month,
				strategy: "underfunded",
				categoryIds: [payment.id, otherPayment.id],
			});

		const march = categoryBalances("2026-03");
		expect(march[payment.id]).toMatchObject({
			available: 2000,
			plan: {
				cardPayment: { debt: 14500, creditOverspent: 2500 },
				status: "underfunded",
				needed: 2500,
			},
		});
		expect(march[otherPayment.id].plan).toMatchObject({
			cardPayment: { debt: 20000, creditOverspent: 0 },
			status: "none",
			needed: 0,
		});
		expect(preview("2026-03").items).toEqual([
			expect.objectContaining({
				categoryId: payment.id,
				before: 0,
				after: 2500,
			}),
		]);
		expect(categoryBalances("2026-04")[payment.id].plan).toMatchObject({
			cardPayment: { debt: 14500, creditOverspent: 0 },
			status: "none",
			needed: 0,
		});
		expect(preview("2026-04").items).toEqual([]);

		const targets = new TargetService(db);
		targets.upsert(
			budgetId,
			payment.id,
			{
				cadence: "custom",
				rolloverBehavior: "cc_payoff_by_date",
				targetDate: "2026-08-31",
			},
			"editor",
		);
		expect(categoryBalances("2026-03")[payment.id].plan).toMatchObject({
			targetProgress: { shortfall: 2084 },
			needed: 2500,
		});
		targets.delete(budgetId, payment.id, "editor");
		autoAssign.apply(budgetId, "2026-03", preview("2026-03").items, userId);
		expect(categoryBalances("2026-03")[payment.id]).toMatchObject({
			available: 4500,
			plan: {
				cardPayment: { debt: 14500, creditOverspent: 2500 },
				status: "none",
				needed: 0,
			},
		});
		expect(preview("2026-03").items).toEqual([]);

		gridService.assignMoney(budgetId, payment.id, "2026-03", 0);
		gridService.assignMoney(budgetId, payment.id, "2026-02", 12000);
		expect(preview("2026-03").totalChange).toBe(500);
		gridService.assignMoney(budgetId, payment.id, "2026-02", 12500);
		expect(categoryBalances("2026-03")[payment.id].plan).toMatchObject({
			cardPayment: { debt: 14500, creditOverspent: 2500 },
			status: "none",
			needed: 0,
		});
		expect(preview("2026-03").items).toEqual([]);
	});

	it("does not turn cash overspending on a positive card balance into a card payment shortfall", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const groceries = categoryService.createCategory(budgetId, group.id, {
			name: "Groceries",
		});
		const card = addAccount("Visa", "credit_card");
		const payment = addPaymentCategory(group.id, card.id, "Visa Payment");
		addTransaction({ accountId: card.id, date: "2026-02-01", amount: 10000 });
		addTransaction({
			accountId: card.id,
			categoryId: groceries.id,
			date: "2026-03-05",
			amount: -3000,
		});
		new TargetService(db).upsert(
			budgetId,
			payment.id,
			{
				cadence: "custom",
				rolloverBehavior: "cc_payoff_by_date",
				targetDate: "2026-03-31",
			},
			"editor",
		);
		const march = categoryBalances("2026-03");
		expect(march[groceries.id]).toMatchObject({
			cashOverspent: 3000,
			creditOverspent: 0,
			plan: { status: "overspent" },
		});
		expect(march[payment.id].plan).toMatchObject({
			cardPayment: { debt: 0, creditOverspent: 0 },
			status: "funded",
			needed: 0,
			targetProgress: { baseline: 0, shortfall: 0 },
		});
		expect(
			new AutoAssignService(db).preview(budgetId, {
				month: "2026-03",
				strategy: "underfunded",
				categoryIds: [payment.id],
			}).items,
		).toEqual([]);
	});

	it("funds cash first, then chronological card charges after netting each card's monthly refunds", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const groceries = categoryService.createCategory(budgetId, group.id, {
			name: "Groceries",
		});
		const cardA = addAccount("Card A", "credit_card");
		const cardB = addAccount("Card B", "credit_card");
		const paymentA = addPaymentCategory(group.id, cardA.id, "Payment A");
		const paymentB = addPaymentCategory(group.id, cardB.id, "Payment B");
		addTransaction({ date: "2026-03-01", amount: 20000 });
		gridService.assignMoney(budgetId, groceries.id, "2026-03", 14000);
		addTransaction({
			id: "a-first",
			accountId: cardA.id,
			date: "2026-03-02",
			amount: -4000,
			categoryId: groceries.id,
		});
		addTransaction({
			id: "b-second",
			accountId: cardB.id,
			date: "2026-03-02",
			amount: -6000,
			categoryId: groceries.id,
		});
		addTransaction({
			accountId: cardA.id,
			date: "2026-03-04",
			amount: -4000,
			categoryId: groceries.id,
		});
		addTransaction({
			accountId: cardA.id,
			date: "2026-03-05",
			amount: 2000,
			categoryId: groceries.id,
		});
		addTransaction({
			date: "2026-03-31",
			amount: -6500,
			categoryId: groceries.id,
		});

		const march = categoryBalances("2026-03");
		expect(march[groceries.id]).toMatchObject({
			activity: -18500,
			available: -4500,
			cashOverspent: 0,
			creditOverspent: 4500,
		});
		expect(march[paymentA.id]).toMatchObject({
			activity: 4000,
			available: 4000,
		});
		expect(march[paymentB.id]).toMatchObject({
			activity: 3500,
			available: 3500,
		});
		const april = categoryBalances("2026-04");
		expect(april[groceries.id]).toMatchObject({
			available: 0,
			creditOverspent: 0,
		});
		expect(april[paymentA.id].available).toBe(4000);
		expect(april[paymentB.id].available).toBe(3500);
		expect(gridService.getGridData(budgetId, "2026-04").readyToAssign).toBe(
			6000,
		);
	});

	it.each([
		{ refund: 8000, shoppingAvailable: 5000, budgetCash: 10000 },
		{ refund: 11000, shoppingAvailable: 8000, budgetCash: 13000 },
	])(
		"returns reserved funds and any cash surplus to the category on a $refund card refund",
		({ refund, shoppingAvailable, budgetCash }) => {
			const group = categoryService.createGroup(budgetId, { name: "Budget" });
			const shopping = categoryService.createCategory(budgetId, group.id, {
				name: "Shopping",
			});
			const card = addAccount("Card", "credit_card");
			const payment = addPaymentCategory(group.id, card.id, "Payment");
			addTransaction({ date: "2026-03-01", amount: 10000 });
			gridService.assignMoney(budgetId, shopping.id, "2026-03", 5000);
			addTransaction({
				accountId: card.id,
				date: "2026-03-02",
				amount: -8000,
				categoryId: shopping.id,
			});
			addTransaction({
				accountId: card.id,
				date: "2026-04-02",
				amount: refund,
				categoryId: shopping.id,
			});

			const april = categoryBalances("2026-04");
			expect(april[shopping.id]).toMatchObject({
				activity: refund,
				available: shoppingAvailable,
				rollover: 0,
			});
			expect(april[payment.id]).toMatchObject({
				activity: -5000,
				available: 0,
			});
			const grid = gridService.getGridData(budgetId, "2026-04");
			expect(grid.readyToAssign).toBe(5000);
			expect(grid.readyToAssign + grid.summary.totalAvailable).toBe(budgetCash);
		},
	);

	it("ignores starting card debt in RTA and applies payments and reverse transfers only to the linked category", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const card = addAccount("Card", "credit_card");
		const payment = addPaymentCategory(group.id, card.id, "Payment");
		const offBudget = addAccount("Off Budget", "checking", false);
		addTransaction({
			accountId: card.id,
			date: "2026-03-01",
			amount: -50000,
			entryKind: "opening",
		});
		addTransaction({ date: "2026-03-01", amount: 20000 });
		gridService.assignMoney(budgetId, payment.id, "2026-03", 5000);
		addTransaction({
			id: "cash-pay",
			date: "2026-03-02",
			amount: -7500,
			categoryId: payment.id,
			transferTransactionId: "card-pay",
		});
		addTransaction({
			id: "card-pay",
			accountId: card.id,
			date: "2026-03-02",
			amount: 7500,
			transferTransactionId: "cash-pay",
		});
		addTransaction({
			id: "off-pay",
			accountId: offBudget.id,
			date: "2026-03-03",
			amount: -300,
			transferTransactionId: "card-off-pay",
		});
		addTransaction({
			id: "card-off-pay",
			accountId: card.id,
			date: "2026-03-03",
			amount: 300,
			transferTransactionId: "off-pay",
		});
		addTransaction({
			id: "advance-card",
			accountId: card.id,
			date: "2026-04-02",
			amount: -500,
			transferTransactionId: "advance-cash",
		});
		addTransaction({
			id: "advance-cash",
			date: "2026-04-02",
			amount: 500,
			transferTransactionId: "advance-card",
		});

		expect(categoryBalances("2026-03")[payment.id]).toMatchObject({
			activity: -7500,
			available: -2500,
			cashOverspent: 0,
		});
		expect(categoryBalances("2026-04")[payment.id]).toMatchObject({
			activity: 500,
			available: -2000,
		});
		const april = gridService.getGridData(budgetId, "2026-04");
		expect(april.readyToAssign).toBe(15000);
		expect(april.readyToAssignBreakdown.priorCashOverspent).toBe(0);
		expect(april.summary.leftoverFromLastMonth).toBe(-2500);
	});

	it("applies only the debt portion of an overpayment to Payment Available", () => {
		const accounts = new AccountService(db);
		const card = accounts.create(budgetId, {
			name: "Card",
			type: "credit_card",
			openingBalance: -10000,
			openingDate: "2026-03-01",
		});
		const payment = gridService
			.getGridData(budgetId, "2026-03")
			.groups.flatMap((group) => group.categories)
			.find((cat) => cat.linkedAccountId === card.id);
		if (!payment) throw new Error("Missing Credit Card Payment Category");
		addTransaction({ date: "2026-03-01", amount: 20000 });
		gridService.assignMoney(budgetId, payment.id, "2026-03", 10000);
		new TransactionService(db).create(budgetId, {
			accountId,
			date: "2026-03-31",
			amount: -12000,
			transferAccountId: card.id,
		});

		const march = gridService.getGridData(budgetId, "2026-03");
		expect(march.readyToAssign).toBe(10000);
		expect(categoryBalances("2026-03")[payment.id]).toMatchObject({
			activity: -10000,
			available: 0,
		});
		expect(accounts.getById(budgetId, card.id).workingBalance).toBe(2000);
		expect(accounts.getById(budgetId, accountId).workingBalance).toBe(8000);
		expect(march.readyToAssign + march.summary.totalAvailable).toBe(10000);
		const april = gridService.getGridData(budgetId, "2026-04");
		expect(categoryBalances("2026-04")[payment.id].available).toBe(0);
		expect(april.readyToAssign + april.summary.totalAvailable).toBe(10000);
	});

	it.each([
		{
			sourceOpening: 12000,
			destinationOpening: -10000,
			readyToAssign: 2000,
			paymentActivity: -10000,
			budgetCash: 2000,
		},
		{
			sourceOpening: 5000,
			destinationOpening: -2000,
			readyToAssign: 10000,
			paymentActivity: 0,
			budgetCash: 10000,
		},
		{
			sourceOpening: -5000,
			destinationOpening: -15000,
			readyToAssign: 0,
			paymentActivity: 0,
			budgetCash: 0,
		},
	])(
		"reconciles a card transfer with source $sourceOpening and destination $destinationOpening",
		({
			sourceOpening,
			destinationOpening,
			readyToAssign,
			paymentActivity,
			budgetCash,
		}) => {
			const group = categoryService.createGroup(budgetId, { name: "Budget" });
			const source = addAccount("Source card", "credit_card");
			const destination = addAccount("Destination card", "credit_card");
			const sourcePayment = addPaymentCategory(
				group.id,
				source.id,
				"Source payment",
			);
			const destinationPayment = addPaymentCategory(
				group.id,
				destination.id,
				"Destination payment",
			);
			addTransaction({
				accountId: source.id,
				date: "2026-03-01",
				amount: sourceOpening,
				entryKind: "opening",
			});
			addTransaction({
				accountId: destination.id,
				date: "2026-03-01",
				amount: destinationOpening,
				entryKind: "opening",
			});
			if (sourceOpening === 12000)
				gridService.assignMoney(
					budgetId,
					destinationPayment.id,
					"2026-03",
					10000,
				);
			new TransactionService(db).create(budgetId, {
				accountId: source.id,
				date: "2026-03-31",
				amount: -12000,
				transferAccountId: destination.id,
			});

			const march = gridService.getGridData(budgetId, "2026-03");
			const balances = categoryBalances("2026-03");
			expect(march.readyToAssign).toBe(readyToAssign);
			expect(balances[sourcePayment.id]).toMatchObject({
				activity: 0,
				available: 0,
			});
			expect(balances[destinationPayment.id]).toMatchObject({
				activity: paymentActivity,
				available: 0,
			});
			expect(march.readyToAssign + march.summary.totalAvailable).toBe(
				budgetCash,
			);
		},
	);

	it.each([
		{
			parent: "checking",
			movement: "payment",
			transferAmount: -3000,
			activity: 0,
			available: 5000,
			checkingCash: 6500,
			budgetCash: 9500,
		},
		{
			parent: "card",
			movement: "payment",
			transferAmount: 3000,
			activity: 0,
			available: 5000,
			checkingCash: 7000,
			budgetCash: 9500,
		},
		{
			parent: "checking",
			movement: "reversal",
			transferAmount: 3000,
			activity: 3000,
			available: 8000,
			checkingCash: 12500,
			budgetCash: 12500,
		},
		{
			parent: "card",
			movement: "reversal",
			transferAmount: -3000,
			activity: 3000,
			available: 8000,
			checkingCash: 13000,
			budgetCash: 13000,
		},
	])(
		"counts only the linked $movement line when the scheduled split is on $parent",
		({
			parent,
			transferAmount,
			activity,
			available,
			checkingCash,
			budgetCash,
		}) => {
			const group = categoryService.createGroup(budgetId, { name: "Budget" });
			const card = addAccount("Card", "credit_card");
			const payment = addPaymentCategory(group.id, card.id, "Payment");
			const schedules = new ScheduledTransactionService(db);
			addTransaction({ date: "2026-03-01", amount: 10000 });
			gridService.assignMoney(budgetId, payment.id, "2026-03", 5000);
			schedules.create(budgetId, {
				accountId: parent === "card" ? card.id : accountId,
				frequency: "once",
				nextDate: "2026-03-05",
				amount: transferAmount - 500,
				splits: [
					{
						amount: transferAmount,
						transferAccountId: parent === "card" ? accountId : card.id,
					},
					{ amount: -500 },
				],
			});
			schedules.catchUp(budgetId, new Date("2026-03-06T12:00:00Z"));
			expect(categoryBalances("2026-03")[payment.id]).toMatchObject({
				activity,
				available,
			});
			const { workingBalance } = new AccountService(db).getById(
				budgetId,
				accountId,
			);
			expect(workingBalance).toBe(checkingCash);
			const grid = gridService.getGridData(budgetId, "2026-03");
			expect(grid.readyToAssign + grid.summary.totalAvailable).toBe(budgetCash);
		},
	);

	it("does not drain Ready to Assign for uncategorized card split outflows", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const groceries = categoryService.createCategory(budgetId, group.id, {
			name: "Groceries",
		});
		const card = addAccount("Card", "credit_card");
		addTransaction({ date: "2026-03-01", amount: 10000 });
		const charge = addTransaction({
			accountId: card.id,
			date: "2026-03-05",
			amount: -6000,
		});
		db.insert(schema.transactionSplit)
			.values([
				{ id: "charge-uncategorized", transactionId: charge.id, amount: -2500 },
				{
					id: "charge-groceries",
					transactionId: charge.id,
					categoryId: groceries.id,
					amount: -3500,
				},
			])
			.run();

		const march = gridService.getGridData(budgetId, "2026-03");
		expect(march.readyToAssign).toBe(10000);
		expect(march.groups[0].categories[0].activity).toBe(-3500);
	});

	it("adds only the cash surplus of uncategorized card credits to Ready to Assign", () => {
		const card = addAccount("Card", "credit_card");
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const payment = addPaymentCategory(group.id, card.id, "Payment");
		addTransaction({
			accountId: card.id,
			date: "2026-02-01",
			amount: -50000,
			entryKind: "opening",
		});
		addTransaction({ accountId: card.id, date: "2026-02-05", amount: 12000 });
		const february = gridService.getGridData(budgetId, "2026-02");
		expect(february.readyToAssignBreakdown.inflows).toBe(0);
		expect(february.readyToAssign).toBe(0);

		addTransaction({ accountId: card.id, date: "2026-03-05", amount: 42000 });
		const march = gridService.getGridData(budgetId, "2026-03");
		expect(march.readyToAssignBreakdown.inflows).toBe(4000);
		expect(march.readyToAssign).toBe(4000);
		expect(categoryBalances("2026-03")[payment.id].available).toBe(0);
		expect(march.readyToAssign + march.summary.totalAvailable).toBe(4000);
	});

	it("spends carried card cash before shifting only the funded debt portion to Payment Available", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const groceries = categoryService.createCategory(budgetId, group.id, {
			name: "Groceries",
		});
		const card = addAccount("Card", "credit_card");
		const payment = addPaymentCategory(group.id, card.id, "Payment");
		addTransaction({ date: "2026-03-01", amount: 10000 });
		addTransaction({
			accountId: card.id,
			date: "2026-03-01",
			amount: 6000,
			entryKind: "opening",
		});
		gridService.assignMoney(budgetId, groceries.id, "2026-03", 2000);
		addTransaction({
			accountId: card.id,
			date: "2026-03-05",
			amount: -2000,
			categoryId: groceries.id,
		});
		const march = gridService.getGridData(budgetId, "2026-03");
		expect(categoryBalances("2026-03")[payment.id].available).toBe(0);
		expect(march.readyToAssign + march.summary.totalAvailable).toBe(14000);

		gridService.assignMoney(budgetId, groceries.id, "2026-04", 7500);
		new TransactionService(db).create(budgetId, {
			accountId: card.id,
			date: "2026-04-04",
			amount: -6500,
			splits: [
				{ amount: -2000, categoryId: groceries.id },
				{ amount: -4500, categoryId: groceries.id },
			],
		});
		const april = gridService.getGridData(budgetId, "2026-04");
		const balances = categoryBalances("2026-04");
		expect(balances[groceries.id]).toMatchObject({
			activity: -6500,
			available: 1000,
		});
		expect(balances[payment.id]).toMatchObject({
			activity: 2500,
			available: 2500,
		});
		expect(april.readyToAssign + april.summary.totalAvailable).toBe(10000);

		const may = gridService.getGridData(budgetId, "2026-05");
		expect(categoryBalances("2026-05")[payment.id]).toMatchObject({
			activity: 0,
			available: 2500,
		});
		expect(may.summary.leftoverFromLastMonth).toBe(3500);
		expect(may.readyToAssign + may.summary.totalAvailable).toBe(10000);
	});

	it("rolls only the cash overspending of a purchase crossing zero into next month", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const groceries = categoryService.createCategory(budgetId, group.id, {
			name: "Groceries",
		});
		const card = addAccount("Card", "credit_card");
		const payment = addPaymentCategory(group.id, card.id, "Payment");
		addTransaction({ date: "2026-03-01", amount: 10000 });
		addTransaction({ accountId: card.id, date: "2026-03-01", amount: 3000 });
		gridService.assignMoney(budgetId, groceries.id, "2026-04", 1000);
		addTransaction({
			accountId: card.id,
			date: "2026-04-04",
			amount: -8000,
			categoryId: groceries.id,
		});

		const april = categoryBalances("2026-04");
		expect(april[groceries.id]).toMatchObject({
			activity: -8000,
			available: -7000,
			cashOverspent: 2000,
			creditOverspent: 5000,
		});
		expect(april[payment.id].available).toBe(0);
		const may = gridService.getGridData(budgetId, "2026-05");
		expect(may.readyToAssignBreakdown.priorCashOverspent).toBe(2000);
		expect(may.readyToAssign).toBe(10000);
		expect(may.summary.totalAvailable).toBe(0);
		expect(gridService.getGridData(budgetId, "2026-06").readyToAssign).toBe(
			10000,
		);
	});

	it("uses only split lines for split income and activity, including uncategorized lines", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const gifts = categoryService.createCategory(budgetId, group.id, {
			name: "Gifts",
		});
		const income = addTransaction({ date: "2026-03-01", amount: 6000 });
		const spending = addTransaction({
			date: "2026-03-05",
			amount: -500,
			categoryId: gifts.id,
		});
		db.insert(schema.transactionSplit)
			.values([
				{ id: "income-rta", transactionId: income.id, amount: 5000 },
				{
					id: "income-gifts",
					transactionId: income.id,
					categoryId: gifts.id,
					amount: 1000,
				},
				{
					id: "spend-gifts",
					transactionId: spending.id,
					categoryId: gifts.id,
					amount: -500,
				},
			])
			.run();
		const march = gridService.getGridData(budgetId, "2026-03");
		expect(march.readyToAssignBreakdown.inflows).toBe(5000);
		expect(march.readyToAssign).toBe(5000);
		expect(march.groups[0].categories[0].activity).toBe(500);
	});

	it("carries positive balances, resets cash and credit shortfalls, and charges only the cash shortfall once", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const groceries = categoryService.createCategory(budgetId, group.id, {
			name: "Groceries",
		});
		const savings = categoryService.createCategory(budgetId, group.id, {
			name: "Savings",
		});
		const card = addAccount("Card", "credit_card");
		addPaymentCategory(group.id, card.id, "Payment");
		addTransaction({ date: "2026-01-01", amount: 10000 });
		gridService.assignMoney(budgetId, savings.id, "2026-01", 800);
		gridService.assignMoney(budgetId, groceries.id, "2026-01", 500);
		addTransaction({
			date: "2026-01-10",
			amount: -700,
			categoryId: groceries.id,
		});
		addTransaction({
			accountId: card.id,
			date: "2026-01-11",
			amount: -300,
			categoryId: groceries.id,
		});
		expect(categoryBalances("2026-01")[groceries.id]).toMatchObject({
			available: -500,
			cashOverspent: 200,
			creditOverspent: 300,
		});
		const february = gridService.getGridData(budgetId, "2026-02");
		expect(february.readyToAssign).toBe(8500);
		expect(february.readyToAssignBreakdown).toMatchObject({
			leftoverFromPriorMonth: 8700,
			priorCashOverspent: 200,
		});
		expect(february.summary.leftoverFromLastMonth).toBe(800);
		expect(categoryBalances("2026-02")[groceries.id].available).toBe(0);
		const march = gridService.getGridData(budgetId, "2026-03");
		expect(march.readyToAssignBreakdown).toMatchObject({
			leftoverFromPriorMonth: 8500,
			priorCashOverspent: 0,
		});
		expect(march.readyToAssign).toBe(8500);
	});

	it("reserves current dollars for future assignments and reports the lowest future deficit separately", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const rent = categoryService.createCategory(budgetId, group.id, {
			name: "Rent",
		});
		addTransaction({ date: "2026-03-01", amount: 10000 });
		addTransaction({ date: "2026-04-01", amount: 1000 });
		addTransaction({ date: "2026-05-01", amount: 6000 });
		gridService.assignMoney(budgetId, rent.id, "2026-04", 7000);
		gridService.assignMoney(budgetId, rent.id, "2026-05", 1000);
		const before = gridService.getGridData(budgetId, "2026-03");
		expect(before.readyToAssign).toBe(4000);
		expect(before.readyToAssignBreakdown).toMatchObject({
			assignedInFuture: 6000,
			stealingFromFuture: 0,
		});
		gridService.assignMoney(budgetId, rent.id, "2026-03", 4500);
		const after = gridService.getGridData(budgetId, "2026-03");
		expect(after.readyToAssign).toBe(-500);
		expect(after.readyToAssignBreakdown).toEqual({
			inflows: 10000,
			leftoverFromPriorMonth: 0,
			assignedThisMonth: 4500,
			assignedInFuture: 5500,
			priorCashOverspent: 0,
			stealingFromFuture: 500,
		});
	});

	it("restores current Ready to Assign after zeroing next month's assignment despite current cash overspending", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const groceries = categoryService.createCategory(budgetId, group.id, {
			name: "Groceries",
		});
		addTransaction({ date: "2026-03-01", amount: 10000 });
		addTransaction({
			date: "2026-03-05",
			amount: -700,
			categoryId: groceries.id,
		});
		const before = gridService.getGridData(budgetId, "2026-03");
		expect(before.readyToAssign).toBe(10000);
		expect(before.readyToAssignBreakdown.assignedInFuture).toBe(0);

		gridService.assignMoney(budgetId, groceries.id, "2026-04", 2000);
		gridService.assignMoney(budgetId, groceries.id, "2026-04", 0);

		const after = gridService.getGridData(budgetId, "2026-03");
		expect(after.readyToAssign).toBe(before.readyToAssign);
		expect(after.readyToAssignBreakdown.assignedInFuture).toBe(
			before.readyToAssignBreakdown.assignedInFuture,
		);
	});

	it("projects active split outflows and posts only their Budget Account activity in both transfer directions", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const { id: categoryId } = categoryService.createCategory(
			budgetId,
			group.id,
			{ name: "Investing" },
		);
		const savings = addAccount("Savings", "savings");
		const tracking = addAccount("Brokerage", "other_asset", false);
		const schedules = new ScheduledTransactionService(db);
		const dates = { frequency: "once" as const, nextDate: "2026-03-05" };
		addTransaction({ date: "2026-03-01", amount: 5000 });
		const budgetSource = schedules.create(budgetId, {
			...dates,
			accountId,
			amount: 400,
			splits: [
				{ amount: -100, categoryId },
				{ amount: -350, categoryId, transferAccountId: tracking.id },
				{ amount: -550, categoryId, transferAccountId: savings.id },
				{ amount: 1400 },
			],
		});
		const trackingSource = schedules.create(budgetId, {
			...dates,
			accountId: tracking.id,
			amount: 250,
			splits: [
				{ amount: 200, categoryId, transferAccountId: accountId },
				{ amount: 50, categoryId },
			],
		});
		const ordinary = schedules.create(budgetId, {
			...dates,
			accountId: tracking.id,
			amount: 300,
			categoryId,
			transferAccountId: accountId,
		});
		schedules.create(budgetId, {
			...dates,
			accountId,
			status: "paused",
			amount: -4000,
			splits: [{ amount: -4000, categoryId }],
		});
		schedules.create(budgetId, {
			...dates,
			accountId,
			status: "ended",
			amount: -1000,
			splits: [{ amount: -1000, categoryId }],
		});
		const autoAssign = new AutoAssignService(db);
		expect(categoryBalances("2026-03")[categoryId].plan).toMatchObject({
			scheduledOutflow: 950,
			scheduledCount: 3,
		});
		expect(
			autoAssign.preview(budgetId, {
				month: "2026-03",
				strategy: "underfunded",
			}).items,
		).toMatchObject([{ categoryId, after: 950 }]);
		for (const { id, nextDate } of [budgetSource, trackingSource, ordinary])
			schedules.postOccurrence(budgetId, id, nextDate);
		expect(categoryBalances("2026-03")[categoryId]).toMatchObject({
			activity: -950,
			plan: { scheduledOutflow: 0 },
		});
		expect(
			autoAssign.preview(budgetId, {
				month: "2026-04",
				strategy: "spent_last_month",
			}).items,
		).toMatchObject([{ categoryId, after: 950 }]);
		expect(
			new ReportService(db).getSpendingBreakdown(
				budgetId,
				monthsReportPeriod("2026-03", "2026-03"),
			),
		).toMatchObject({ total: 950, items: [{ categoryId, amount: 950 }] });
	});

	it("counts only categorized scheduled outflows in the plan", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const utilities = categoryService.createCategory(budgetId, group.id, {
			name: "Utilities",
		});
		const schedule = {
			accountId,
			categoryId: utilities.id,
			frequency: "once" as const,
			nextDate: "2026-03-05",
		};
		db.insert(schema.scheduledTransaction)
			.values([
				{ ...schedule, id: "outflow", amount: -500 },
				{ ...schedule, id: "inflow", amount: 200 },
				{ ...schedule, id: "zero-amount", amount: 0 },
				{
					...schedule,
					id: "paused-outflow",
					amount: -900,
					status: "paused",
				},
				{
					...schedule,
					id: "ended-outflow",
					amount: -700,
					status: "ended",
				},
			])
			.run();

		expect(categoryBalances("2026-03")[utilities.id].plan).toMatchObject({
			scheduledOutflow: 500,
			scheduledCount: 1,
		});

		// Twice-a-month and anchor-day clamped monthly schedules project accurately
		db.insert(schema.scheduledTransaction)
			.values([
				{
					id: "twice-monthly",
					accountId,
					categoryId: utilities.id,
					frequency: "twice_a_month",
					nextDate: "2026-01-01",
					anchorDay: 1,
					amount: -250,
				},
				{
					id: "clamped-monthly",
					accountId,
					categoryId: utilities.id,
					frequency: "monthly",
					nextDate: "2026-02-28",
					anchorDay: 31,
					endDate: "2026-03-30",
					amount: -1000,
				},
			])
			.run();
		// clamped-monthly anchors to 31 -> March occurrence is 2026-03-31 which is past endDate 2026-03-30 -> 0 occurrences
		// twice-monthly adds 2 occurrences of 250 = 500 -> total 1000 across 3 occurrences
		expect(categoryBalances("2026-03")[utilities.id].plan).toMatchObject({
			scheduledOutflow: 1000,
			scheduledCount: 3,
		});
	});

	it("includes hidden categories, targets, and only on-budget occurrences in plans and totals", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const cat = categoryService.createCategory(budgetId, group.id, {
			name: "Utilities",
		});
		categoryService.updateCategory(budgetId, cat.id, {
			isHidden: true,
			notes: "Review monthly",
		});
		categoryService.toggleGroupHidden(budgetId, group.id);
		gridService.assignMoney(budgetId, cat.id, "2026-03", 1000);
		addTransaction({ date: "2026-03-03", amount: -200, categoryId: cat.id });
		db.insert(schema.target)
			.values({
				id: "target",
				categoryId: cat.id,
				cadence: "monthly",
				rolloverBehavior: "set_aside",
				amount: 1250,
			})
			.run();
		const offBudget = addAccount("Off Budget", "other_asset", false);
		db.insert(schema.scheduledTransaction)
			.values([
				{
					id: "weekly",
					accountId,
					categoryId: cat.id,
					frequency: "weekly",
					nextDate: "2026-03-01",
					amount: -300,
				},
				{
					id: "outside",
					accountId: offBudget.id,
					categoryId: cat.id,
					frequency: "once",
					nextDate: "2026-03-01",
					amount: -400,
				},
			])
			.run();
		const march = gridService.getGridData(budgetId, "2026-03");
		expect(march.groups[0]).toMatchObject({
			isHidden: true,
			assigned: 1000,
			activity: -200,
			available: 800,
		});
		expect(march.groups[0].categories[0]).toMatchObject({
			isHidden: true,
			notes: "Review monthly",
			plan: {
				target: { type: "monthly_funding", amount: 1250 },
				scheduledOutflow: 1500,
				scheduledCount: 5,
				funded: 1000,
				needed: 700,
				status: "upcoming_shortfall",
			},
		});
		expect(march.summary).toEqual({
			leftoverFromLastMonth: 0,
			totalAssigned: 1000,
			totalActivity: -200,
			totalAvailable: 800,
			totalUnderfunded: 700,
		});
	});

	it("moves money to and from Ready to Assign and rejects identical endpoints", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const cat = categoryService.createCategory(budgetId, group.id, {
			name: "Savings",
		});
		const month = "2026-03";
		addTransaction({ date: "2026-03-01", amount: 5000 });
		gridService.moveMoney(budgetId, {
			month,
			amount: 2000,
			fromCategoryId: null,
			toCategoryId: cat.id,
		});
		expect(categoryBalances(month)[cat.id].assigned).toBe(2000);
		expect(gridService.getGridData(budgetId, month).readyToAssign).toBe(3000);
		gridService.moveMoney(budgetId, {
			month,
			amount: 800,
			fromCategoryId: cat.id,
			toCategoryId: null,
		});
		expect(categoryBalances(month)[cat.id].assigned).toBe(1200);
		expect(gridService.getGridData(budgetId, month).readyToAssign).toBe(3800);
		expect(() =>
			gridService.moveMoney(budgetId, {
				month,
				amount: 800,
				fromCategoryId: null,
				toCategoryId: null,
			}),
		).toThrow(expect.objectContaining({ status: 400 }));
	});

	it("rejects foreign category assignments and rolls back batches and moves involving a foreign category", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const local = categoryService.createCategory(budgetId, group.id, {
			name: "Local",
		});
		db.insert(schema.budget)
			.values({ id: "other", name: "Other budget", createdBy: userId })
			.run();
		const otherGroup = categoryService.createGroup("other", { name: "Other" });
		const foreign = categoryService.createCategory("other", otherGroup.id, {
			name: "Foreign",
		});
		const notFound = expect.objectContaining({ status: 404 });
		const month = "2026-03";
		expect(() =>
			gridService.assignMoney(budgetId, foreign.id, month, 99),
		).toThrow(notFound);
		expect(() =>
			gridService.moveMoney(budgetId, {
				month,
				amount: 99,
				fromCategoryId: local.id,
				toCategoryId: foreign.id,
			}),
		).toThrow(notFound);
		expect(() =>
			gridService.applyAssignmentBatch(budgetId, {
				month,
				changes: [
					{ categoryId: local.id, before: 0, after: 99 },
					{ categoryId: foreign.id, before: 0, after: 99 },
				],
			}),
		).toThrow(notFound);
		expect(db.select().from(schema.monthlyBudget).all()).toHaveLength(0);
	});

	it("reports AssignmentConflictError with 409 and makes no partial writes", () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const first = categoryService.createCategory(budgetId, group.id, {
			name: "First",
		});
		const second = categoryService.createCategory(budgetId, group.id, {
			name: "Second",
		});
		const month = "2026-03";
		gridService.assignMoney(budgetId, second.id, month, 25);
		const changes = [
			{ categoryId: first.id, before: 0, after: 10 },
			{ categoryId: second.id, before: 0, after: 20 },
		];
		const apply = () =>
			gridService.applyAssignmentBatch(budgetId, { month, changes });
		expect(apply).toThrow(AssignmentConflictError);
		expect(apply).toThrow(
			expect.objectContaining({ status: 409, categoryId: second.id }),
		);
		expect(categoryBalances(month)[first.id].assigned).toBe(0);
		expect(categoryBalances(month)[second.id].assigned).toBe(25);
		changes[1].before = 25;
		apply();
		expect(categoryBalances(month)[first.id].assigned).toBe(10);
		expect(categoryBalances(month)[second.id].assigned).toBe(20);
	});

	it("returns HTTP 409 from the batch-assign endpoint for stale assignments", async () => {
		const group = categoryService.createGroup(budgetId, { name: "Budget" });
		const cat = categoryService.createCategory(budgetId, group.id, {
			name: "Savings",
		});
		gridService.assignMoney(budgetId, cat.id, "2026-03", 100);
		const requireBudgetAccess = vi.fn(async () => ({ user: { id: userId } }));
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({ requireBudgetAccess }));
		try {
			const { Route } = await import(
				"@/routes/api/budgets/$budgetId/grid.batch-assign"
			);
			const handlers = Route.options.server?.handlers;
			const post =
				handlers && typeof handlers !== "function" ? handlers.POST : undefined;
			if (typeof post !== "function")
				throw new Error("Missing batch assignment POST handler");
			const request = new Request(
				`http://localhost/api/budgets/${budgetId}/grid/batch-assign`,
				{
					method: "POST",
					body: JSON.stringify({
						month: "2026-03",
						changes: [{ categoryId: cat.id, before: 0, after: 200 }],
					}),
				},
			);
			const response = await post({
				request,
				params: { budgetId },
			} as Parameters<typeof post>[0]);
			expect(requireBudgetAccess).toHaveBeenCalledWith(
				request,
				budgetId,
				"editor",
			);
			if (!(response instanceof Response))
				throw new Error("Expected an HTTP response");
			expect(response.status).toBe(409);
			expect(await response.json()).toEqual({
				error: `Assignment changed for category ${cat.id}`,
			});
		} finally {
			vi.doUnmock("@/db");
			vi.doUnmock("@/lib/auth-middleware");
		}
	});

	it("rejects assignMoney, applyAssignmentBatch, and moveMoney with 422 on Forecast Mode budgets", () => {
		const forecastBudgetId = generateId();
		const creator = db
			.select({ createdBy: schema.budget.createdBy })
			.from(schema.budget)
			.get();
		if (!creator) throw new Error("Missing test budget");
		db.insert(schema.budget)
			.values({
				id: forecastBudgetId,
				name: "Forecast Budget",
				currency: "USD",
				mode: "forecast",
				createdBy: creator.createdBy,
			})
			.run();
		db.insert(schema.budgetMember)
			.values({
				id: generateId(),
				budgetId: forecastBudgetId,
				userId,
				role: "owner",
			})
			.run();
		const group = categoryService.createGroup(forecastBudgetId, {
			name: "Expenses",
			kind: "expense",
		});
		const groceries = categoryService.createCategory(
			forecastBudgetId,
			group.id,
			{ name: "Groceries" },
		);
		const dining = categoryService.createCategory(forecastBudgetId, group.id, {
			name: "Dining",
		});

		expect(() =>
			gridService.assignMoney(forecastBudgetId, groceries.id, "2026-03", 5000),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(() =>
			gridService.applyAssignmentBatch(forecastBudgetId, {
				month: "2026-03",
				changes: [{ categoryId: groceries.id, before: 0, after: 5000 }],
			}),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(() =>
			gridService.moveMoney(forecastBudgetId, {
				fromCategoryId: groceries.id,
				toCategoryId: dining.id,
				month: "2026-03",
				amount: 1000,
			}),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(db.select().from(schema.monthlyBudget).all()).toEqual([]);
	});

	it("keeps Forecast Mode grid reads unchanged for credits against card debt", () => {
		const forecast = new BudgetService(db).create(userId, {
			name: "Forecast",
			mode: "forecast",
		});
		const card = new AccountService(db).create(forecast.id, {
			name: "Card",
			type: "credit_card",
			openingBalance: -5000,
			openingDate: "2026-03-01",
		});
		new TransactionService(db).create(forecast.id, {
			accountId: card.id,
			date: "2026-03-05",
			amount: 1000,
		});
		const grid = gridService.getGridData(forecast.id, "2026-03");
		expect(grid.readyToAssignBreakdown.inflows).toBe(1000);
		expect(grid.summary.totalAvailable).toBe(0);
	});

	it("keeps hidden transactions included in Activity, Available, and Ready to Assign in Zero-Based Mode (ADR-0002)", () => {
		const group = categoryService.createGroup(budgetId, { name: "Everyday" });
		const groceries = categoryService.createCategory(budgetId, group.id, {
			name: "Groceries",
		});

		// Visible + hidden income feed Ready to Assign
		addTransaction({ date: "2026-03-01", amount: 50000, isHidden: false });
		addTransaction({ date: "2026-03-02", amount: 25000, isHidden: true });

		gridService.assignMoney(budgetId, groceries.id, "2026-03", 30000);

		// Visible + hidden spending both affect Category Activity and Available
		addTransaction({
			date: "2026-03-05",
			amount: -10000,
			categoryId: groceries.id,
			isHidden: false,
		});
		addTransaction({
			date: "2026-03-06",
			amount: -7500,
			categoryId: groceries.id,
			isHidden: true,
		});

		const march = gridService.getGridData(budgetId, "2026-03");
		expect(march.readyToAssignBreakdown.inflows).toBe(75000);
		expect(march.readyToAssign).toBe(45000);
		expect(march.groups[0].categories[0]).toMatchObject({
			assigned: 30000,
			activity: -17500,
			available: 12500,
		});
		// Cash truthfulness: RTA (45,000) + Available (12,500) === Account balance (57,500)
		expect(march.readyToAssign + march.summary.totalAvailable).toBe(57500);
	});
});
