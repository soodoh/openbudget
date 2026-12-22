import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { DashboardPreferencesService } from "@/lib/services/dashboard-preferences-service";
import { DashboardService } from "@/lib/services/dashboard-service";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { ForecastRolloverService } from "@/lib/services/forecast-rollover-settings";
import { ForecastSettingsService } from "@/lib/services/forecast-settings-service";
import { MemberService } from "@/lib/services/member-service";
import { PayeeService } from "@/lib/services/payee-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TargetService } from "@/lib/services/target-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

describe("DashboardService", () => {
	let db: ReturnType<typeof createTestDb>;
	let ownerId: string;
	let editorId: string;
	let viewerId: string;
	let outsiderId: string;

	function createUser(email: string): string {
		const id = generateId();
		db.insert(schema.user)
			.values({
				id,
				name: email.split("@")[0],
				email,
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		return id;
	}

	function recordSqlQueries(testDb: ReturnType<typeof createTestDb>): {
		queries: string[];
		restore: () => void;
	} {
		const queries: string[] = [];
		const client = testDb.$client;
		const proto = Object.getPrototypeOf(client) as {
			query: typeof client.query;
			prepare: typeof client.prepare;
		};
		const querySpy = vi.spyOn(client, "query").mockImplementation(((
			sql: string,
		) => {
			queries.push(sql);
			return proto.query.call(client, sql);
		}) as typeof client.query);
		const prepareSpy = vi.spyOn(client, "prepare").mockImplementation(((
			sql: string,
		) => {
			queries.push(sql);
			return proto.prepare.call(client, sql);
		}) as typeof client.prepare);
		return {
			queries,
			restore: () => {
				querySpy.mockRestore();
				prepareSpy.mockRestore();
			},
		};
	}

	beforeEach(() => {
		db = createTestDb();
		ownerId = createUser("owner@example.com");
		editorId = createUser("editor@example.com");
		viewerId = createUser("viewer@example.com");
		outsiderId = createUser("outsider@example.com");
	});

	it("aggregates Zero-Based Budget Snapshot (Ready to Assign, overspent, underfunded, Targets Summary progress) and Accounts Summary", async () => {
		const budgets = new BudgetService(db);
		const accounts = new AccountService(db);
		const categories = new CategoryService(db);
		const grid = new BudgetGridService(db);
		const targets = new TargetService(db);
		const transactions = new TransactionService(db);

		const created = budgets.create(ownerId, {
			name: "Home Zero-Based",
			currency: "USD",
			mode: "zero_based",
			timezone: "UTC",
		});
		budgets.update(created.id, { referenceMonthlyIncome: 200_000 }, "owner");

		const checking = accounts.create(
			created.id,
			{
				name: "Checking",
				type: "checking",
				openingBalance: 100_000,
				openingDate: "2026-03-01",
			},
			"owner",
		);
		accounts.create(
			created.id,
			{
				name: "Savings",
				type: "savings",
				openingBalance: 50_000,
				openingDate: "2026-03-01",
			},
			"owner",
		);
		accounts.create(
			created.id,
			{
				name: "Visa",
				type: "credit_card",
				openingBalance: -25_000,
				openingDate: "2026-03-01",
			},
			"owner",
		);
		accounts.create(
			created.id,
			{
				name: "Home Equity",
				type: "real_estate",
				openingBalance: 500_000,
				openingDate: "2026-03-01",
			},
			"owner",
		);
		const closedAccount = accounts.create(
			created.id,
			{
				name: "Old Checking",
				type: "checking",
				openingBalance: 99_999,
				openingDate: "2026-03-01",
			},
			"owner",
		);
		accounts.update(created.id, closedAccount.id, { closed: true }, "owner");

		const group = categories.createGroup(created.id, { name: "Bills" });
		const rent = categories.createCategory(created.id, group.id, {
			name: "Rent",
		});
		const groceries = categories.createCategory(created.id, group.id, {
			name: "Groceries",
		});
		const fun = categories.createCategory(created.id, group.id, {
			name: "Fun",
		});

		// Rent target: $800, fully funded ($800 assigned)
		targets.upsert(
			created.id,
			rent.id,
			{ cadence: "monthly", rolloverBehavior: "set_aside", amount: 80_000 },
			"owner",
		);
		grid.assignMoney(created.id, rent.id, "2026-03", 80_000, ownerId);

		// Groceries target: $400, partially funded ($100 assigned -> underfunded by $300)
		targets.upsert(
			created.id,
			groceries.id,
			{ cadence: "monthly", rolloverBehavior: "set_aside", amount: 40_000 },
			"owner",
		);
		grid.assignMoney(created.id, groceries.id, "2026-03", 10_000, ownerId);

		// Fun target: $200, snoozed in 2026-03, plus overspent by $50 cash
		targets.upsert(
			created.id,
			fun.id,
			{ cadence: "monthly", rolloverBehavior: "set_aside", amount: 20_000 },
			"owner",
		);
		targets.setSnoozed(created.id, fun.id, "2026-03", true, "owner");
		transactions.create(
			created.id,
			{
				accountId: checking.id,
				categoryId: fun.id,
				date: "2026-03-10",
				amount: -5_000,
			},
			"owner",
		);

		const dashboard = await new DashboardService(db).getDashboard(
			ownerId,
			created.id,
			{ now: new Date("2026-03-15T12:00:00Z") },
		);

		expect(dashboard.mode).toBe("zero_based");
		expect(dashboard.month).toBe("2026-03");
		expect(dashboard.today).toBe("2026-03-15");
		expect(dashboard.widgets.map((w) => [w.id, w.visible])).toEqual([
			["budget_snapshot", true],
			["upcoming_recurring", true],
			["recent_transactions", true],
			["cash_flow", true],
			["net_worth", true],
			["accounts_summary", true],
		]);

		expect(dashboard.payloads.budget_snapshot).toMatchObject({
			mode: "zero_based",
			month: "2026-03",
			// 100_000 + 50_000 + 99_999 (closed checking still had cash inflow) - 90_000 assigned = 159_999
			readyToAssign: 159_999,
			overspentCount: 1,
			underfundedCount: 1,
			totalUnderfunded: 30_000,
			targets: {
				totalCount: 3,
				activeCount: 2,
				fundedCount: 1,
				currentMonthTotal: 140_000,
				activeTargetTotal: 120_000,
				fundedTotal: 90_000,
				progressPercent: 75,
				snoozedCount: 1,
				snoozedSubtotal: 20_000,
				referenceMonthlyIncome: 200_000,
				incomeDelta: 60_000,
			},
		});

		// Closed checking account ($999.99) MUST be excluded from Accounts Summary open families.
		// Checking ($1,000 - $50 spend = $950) + Savings ($500) = $1,450 Cash; -$250 CC; $5,000 Tracking = $6,200 total.
		expect(dashboard.payloads.accounts_summary).toEqual({
			totalBalance: 620_000,
			openAccountCount: 4,
			families: [
				{ family: "cash", label: "Cash", balance: 145_000, accountCount: 2 },
				{
					family: "credit_cards",
					label: "Credit Cards",
					balance: -25_000,
					accountCount: 1,
				},
				{ family: "loans", label: "Loans", balance: 0, accountCount: 0 },
				{
					family: "investments",
					label: "Investments",
					balance: 0,
					accountCount: 0,
				},
				{
					family: "tracking",
					label: "Tracking",
					balance: 500_000,
					accountCount: 1,
				},
			],
		});
	});

	it("aggregates Forecast Mode Budget Snapshot in Flex Layout with budget-timezone pacing tick and Category Layout progress", async () => {
		const budgets = new BudgetService(db);
		const accounts = new AccountService(db);
		const categories = new CategoryService(db);
		const forecast = new ForecastPlanningService(db);
		const forecastSettings = new ForecastSettingsService(db);
		const transactions = new TransactionService(db);

		const created = budgets.create(ownerId, {
			name: "Forecast Household",
			currency: "USD",
			mode: "forecast",
			timezone: "Pacific/Honolulu", // UTC-10: 2026-03-16T04:00:00Z is still 2026-03-15 in Honolulu!
		});

		const checking = accounts.create(
			created.id,
			{
				name: "Checking",
				type: "checking",
				openingBalance: 250_000,
				openingDate: "2026-03-01",
			},
			"owner",
		);
		const incomeGroup = categories.createGroup(created.id, {
			name: "Income",
			kind: "income",
		});
		const salary = categories.createCategory(created.id, incomeGroup.id, {
			name: "Salary",
		});
		const expenseGroup = categories.createGroup(created.id, {
			name: "Living",
			kind: "expense",
		});
		const rent = categories.createCategory(created.id, expenseGroup.id, {
			name: "Rent",
		});
		const dining = categories.createCategory(created.id, expenseGroup.id, {
			name: "Dining",
		});
		forecastSettings.setFlexBucket(
			created.id,
			{ target: { kind: "category", categoryId: rent.id }, bucket: "fixed" },
			"owner",
		);

		forecast.setPlanned(
			created.id,
			{
				target: { kind: "category", categoryId: salary.id },
				month: "2026-03",
				amount: 500_000,
			},
			"owner",
		);
		forecast.setPlanned(
			created.id,
			{
				target: { kind: "category", categoryId: rent.id },
				month: "2026-03",
				amount: 200_000,
			},
			"owner",
		);
		forecast.setPlanned(
			created.id,
			{ target: { kind: "flex_budget" }, month: "2026-03", amount: 100_000 },
			"owner",
		);
		// Spending $400 on Dining (flex bucket) and $2,100 on Rent (fixed)
		transactions.create(
			created.id,
			{
				accountId: checking.id,
				categoryId: dining.id,
				date: "2026-03-10",
				amount: -40_000,
			},
			"owner",
		);
		transactions.create(
			created.id,
			{
				accountId: checking.id,
				categoryId: rent.id,
				date: "2026-03-02",
				amount: -210_000,
			},
			"owner",
		);

		const service = new DashboardService(db);
		const flexDashboard = await service.getDashboard(ownerId, created.id, {
			now: new Date("2026-03-16T04:00:00Z"),
		});
		expect(flexDashboard.today).toBe("2026-03-15");
		expect(flexDashboard.month).toBe("2026-03");
		expect(flexDashboard.payloads.budget_snapshot).toEqual({
			mode: "forecast",
			month: "2026-03",
			layout: "flex",
			expectedIncome: 500_000,
			plannedExpenses: 300_000,
			plannedGoals: 0,
			leftToBudget: 200_000,
			actualIncome: 0,
			actualExpenses: 250_000,
			flex: {
				planned: 100_000,
				actual: 40_000,
				remaining: 60_000,
				rolloverActive: false,
				rolloverCarry: 0,
				fixedPlanned: 200_000,
				nonMonthlyPlanned: 0,
				pacing: {
					today: "2026-03-15",
					dayOfMonth: 15,
					daysInMonth: 31,
					monthProgressPercent: 48,
				},
			},
			category: null,
		});

		// Switch to Category Layout and plan $500 on Dining
		forecastSettings.setLayout(created.id, { layout: "category" }, "owner");
		forecast.setPlanned(
			created.id,
			{
				target: { kind: "category", categoryId: dining.id },
				month: "2026-03",
				amount: 50_000,
			},
			"owner",
		);

		const categoryDashboard = await service.getDashboard(ownerId, created.id, {
			now: new Date("2026-03-16T04:00:00Z"),
		});
		expect(categoryDashboard.payloads.budget_snapshot).toEqual({
			mode: "forecast",
			month: "2026-03",
			layout: "category",
			expectedIncome: 500_000,
			plannedExpenses: 250_000,
			plannedGoals: 0,
			leftToBudget: 250_000,
			actualIncome: 0,
			actualExpenses: 250_000,
			flex: null,
			category: {
				expensePlanned: 250_000,
				expenseActual: 250_000,
				expenseRolloverCarry: 0,
				expenseRemaining: 0,
				overBudgetCount: 1, // Rent: 200_000 planned, 210_000 actual
				onTrackCount: 1, // Dining: 50_000 planned, 40_000 actual
				totalCategoryCount: 2,
			},
		});
	});

	it("includes active Rollover carry in Flex Layout and aligns Category Layout counts with hidden active expense categories", async () => {
		const budgets = new BudgetService(db);
		const accounts = new AccountService(db);
		const categories = new CategoryService(db);
		const forecast = new ForecastPlanningService(db);
		const rollover = new ForecastRolloverService(db);
		const forecastSettings = new ForecastSettingsService(db);
		const transactions = new TransactionService(db);

		const created = budgets.create(ownerId, {
			name: "Rollover Forecast",
			currency: "USD",
			mode: "forecast",
			timezone: "UTC",
		});
		const checking = accounts.create(
			created.id,
			{
				name: "Checking",
				type: "checking",
				openingBalance: 500_000,
				openingDate: "2026-03-01",
			},
			"owner",
		);
		const expenseGroup = categories.createGroup(created.id, {
			name: "Living",
			kind: "expense",
		});
		const dining = categories.createCategory(created.id, expenseGroup.id, {
			name: "Dining",
		});
		const legacyHidden = categories.createCategory(
			created.id,
			expenseGroup.id,
			{
				name: "Legacy",
			},
		);

		// Flex Layout: Planned $1,000, Rollover starting balance $200, Actual $400 -> $800 remaining
		forecast.setPlanned(
			created.id,
			{ target: { kind: "flex_budget" }, month: "2026-03", amount: 100_000 },
			"owner",
		);
		rollover.setRollover(
			created.id,
			{
				target: { kind: "flex_budget" },
				enabled: true,
				startMonth: "2026-03",
				startBalance: 20_000,
			},
			"owner",
		);
		transactions.create(
			created.id,
			{
				accountId: checking.id,
				categoryId: dining.id,
				date: "2026-03-10",
				amount: -40_000,
			},
			"owner",
		);

		const service = new DashboardService(db);
		const flexWithRollover = await service.getDashboard(ownerId, created.id, {
			now: new Date("2026-03-15T12:00:00Z"),
		});
		expect(flexWithRollover.payloads.budget_snapshot).toMatchObject({
			mode: "forecast",
			layout: "flex",
			flex: {
				planned: 100_000,
				actual: 40_000,
				rolloverActive: true,
				rolloverCarry: 20_000,
				remaining: 80_000,
			},
		});

		// Category Layout: Dining ($500 planned + $150 rollover - $400 actual = $250 remaining, on track)
		// plus hidden Legacy category with $100 unbudgeted spend (-$100 remaining, over budget)
		forecastSettings.setLayout(created.id, { layout: "category" }, "owner");
		forecast.setPlanned(
			created.id,
			{
				target: { kind: "category", categoryId: dining.id },
				month: "2026-03",
				amount: 50_000,
			},
			"owner",
		);
		rollover.setRollover(
			created.id,
			{
				target: { kind: "category", categoryId: dining.id },
				enabled: true,
				startMonth: "2026-03",
				startBalance: 15_000,
			},
			"owner",
		);
		categories.updateCategory(created.id, legacyHidden.id, { isHidden: true });
		transactions.create(
			created.id,
			{
				accountId: checking.id,
				categoryId: legacyHidden.id,
				date: "2026-03-11",
				amount: -10_000,
			},
			"owner",
		);

		const categoryWithRollover = await service.getDashboard(
			ownerId,
			created.id,
			{
				now: new Date("2026-03-15T12:00:00Z"),
			},
		);
		expect(categoryWithRollover.payloads.budget_snapshot).toMatchObject({
			mode: "forecast",
			layout: "category",
			category: {
				expensePlanned: 50_000,
				expenseActual: 50_000,
				expenseRolloverCarry: 15_000,
				expenseRemaining: 15_000,
				overBudgetCount: 1, // hidden Legacy category is counted alongside its spend
				onTrackCount: 1, // Dining
				totalCategoryCount: 2,
			},
		});
	});

	it("skips hidden widget payloads and avoids running their underlying SQL queries", async () => {
		const budgets = new BudgetService(db);
		const prefs = new DashboardPreferencesService(db);
		const dashboardService = new DashboardService(db);

		const zb = budgets.create(ownerId, {
			name: "ZB",
			currency: "USD",
			mode: "zero_based",
			timezone: "UTC",
		});

		// 1) Hide budget_snapshot -> accounts_summary runs, budget grid / target / category queries must NOT run.
		prefs.update(ownerId, zb.id, {
			hiddenWidgetIds: [
				"budget_snapshot",
				"upcoming_recurring",
				"recent_transactions",
				"net_worth",
				"cash_flow",
			],
		});
		const rec1 = recordSqlQueries(db);
		const onlyAccounts = await dashboardService.getDashboard(ownerId, zb.id, {
			now: new Date("2026-03-15T00:00:00Z"),
		});
		rec1.restore();

		expect("budget_snapshot" in onlyAccounts.payloads).toBe(false);
		expect(onlyAccounts.payloads.accounts_summary).toBeDefined();
		expect(onlyAccounts.widgets).toEqual([
			expect.objectContaining({ id: "budget_snapshot", visible: false }),
			expect.objectContaining({ id: "upcoming_recurring", visible: false }),
			expect.objectContaining({ id: "recent_transactions", visible: false }),
			expect.objectContaining({ id: "cash_flow", visible: false }),
			expect.objectContaining({ id: "net_worth", visible: false }),
			expect.objectContaining({ id: "accounts_summary", visible: true }),
		]);
		expect(
			rec1.queries.filter((sql) =>
				/\b(monthly_budget|forecast_plan_entry|"target"|"target_snooze")\b/i.test(
					sql,
				),
			),
		).toEqual([]);

		// 2) Hide accounts_summary -> budget_snapshot runs, accounts summary query must NOT run.
		prefs.update(ownerId, zb.id, {
			hiddenWidgetIds: [
				"accounts_summary",
				"upcoming_recurring",
				"recent_transactions",
				"net_worth",
				"cash_flow",
			],
		});
		const rec2 = recordSqlQueries(db);
		const onlyBudget = await dashboardService.getDashboard(ownerId, zb.id, {
			now: new Date("2026-03-15T00:00:00Z"),
		});
		rec2.restore();

		expect(onlyBudget.payloads.budget_snapshot).toBeDefined();
		expect("accounts_summary" in onlyBudget.payloads).toBe(false);
		expect(
			rec2.queries.some((sql) =>
				/\bsort_order\b.*\bcleared\b|\bcleared\b.*\bsort_order\b/i.test(sql),
			),
		).toBe(false);

		// 3) Hide ALL -> ZERO ledger, account, category, or scheduled transaction queries run.
		prefs.update(ownerId, zb.id, {
			hiddenWidgetIds: [
				"budget_snapshot",
				"upcoming_recurring",
				"recent_transactions",
				"net_worth",
				"cash_flow",
				"accounts_summary",
			],
		});
		const rec3 = recordSqlQueries(db);
		const noneVisible = await dashboardService.getDashboard(ownerId, zb.id, {
			now: new Date("2026-03-15T00:00:00Z"),
		});
		rec3.restore();

		expect(noneVisible.payloads).toEqual({});
		// The one account query counts open Investment Accounts, which decides
		// whether the Widget Dock lists Investments Summary.
		expect(
			rec3.queries.filter((sql) =>
				/\b(financial_account|transaction|category|monthly_budget|scheduled_transaction|forecast_plan_entry|target)\b/i.test(
					sql,
				),
			),
		).toEqual([
			expect.stringMatching(/^select count\(\*\) from "financial_account"/),
		]);
	});

	it("isolates layout and visibility per member and allows Owner, Editor, and Viewer while rejecting non-members", async () => {
		const budgets = new BudgetService(db);
		const members = new MemberService(db);
		const prefs = new DashboardPreferencesService(db);
		const dashboardService = new DashboardService(db);

		const created = budgets.create(ownerId, {
			name: "Shared",
			mode: "forecast",
			timezone: "UTC",
		});
		members.addByEmail(created.id, {
			email: "editor@example.com",
			role: "editor",
		});
		members.addByEmail(created.id, {
			email: "viewer@example.com",
			role: "viewer",
		});

		// Viewer puts accounts_summary first and hides budget_snapshot
		prefs.update(viewerId, created.id, {
			widgetOrder: [
				"accounts_summary",
				"net_worth",
				"cash_flow",
				"goals_progress",
				"upcoming_recurring",
				"recent_transactions",
				"budget_snapshot",
				"investments_summary",
			],
			hiddenWidgetIds: ["budget_snapshot"],
		});

		const viewerDash = await dashboardService.getDashboard(
			viewerId,
			created.id,
			{
				now: new Date("2026-03-15T00:00:00Z"),
			},
		);
		expect(viewerDash.widgets.map((w) => [w.id, w.visible])).toEqual([
			["accounts_summary", true],
			["net_worth", true],
			["cash_flow", true],
			["upcoming_recurring", true],
			["recent_transactions", true],
			["budget_snapshot", false],
		]);
		expect("budget_snapshot" in viewerDash.payloads).toBe(false);
		expect(viewerDash.payloads.accounts_summary).toBeDefined();

		// Owner and Editor still see the mode default order with both visible
		for (const memberId of [ownerId, editorId]) {
			const dash = await dashboardService.getDashboard(memberId, created.id, {
				now: new Date("2026-03-15T00:00:00Z"),
			});
			expect(dash.widgets.map((w) => [w.id, w.visible])).toEqual([
				["budget_snapshot", true],
				["net_worth", true],
				["cash_flow", true],
				["upcoming_recurring", true],
				["recent_transactions", true],
				["accounts_summary", true],
			]);
			expect(dash.payloads.budget_snapshot).toBeDefined();
			expect(dash.payloads.accounts_summary).toBeDefined();
		}

		// Non-member is rejected with 403; missing budget with 404
		await expect(
			dashboardService.getDashboard(outsiderId, created.id),
		).rejects.toThrow(expect.objectContaining({ status: 403 }));
		await expect(
			dashboardService.getDashboard(ownerId, "missing-id"),
		).rejects.toThrow(expect.objectContaining({ status: 404 }));
	});

	it("completes the worked acceptance example (T2 + T3): skips the hidden Net Worth Trend and excludes the transfer to Tracking from Cash Flow", async () => {
		const accounts = new AccountService(db);
		const transactions = new TransactionService(db);
		const budget = new BudgetService(db).create(ownerId, {
			name: "Worked Example",
			currency: "USD",
			mode: "zero_based",
			timezone: "UTC",
		});
		const open = (
			name: string,
			type: "checking" | "credit_card" | "real_estate",
			openingBalance: number,
		) =>
			accounts.create(
				budget.id,
				{ name, type, openingBalance, openingDate: "2026-03-01" },
				"owner",
			);
		const checking = open("Checking", "checking", 500_000);
		open("Visa", "credit_card", -120_000);
		const house = open("House", "real_estate", 20_000_000);
		for (const amount of [600_000, -400_000]) {
			transactions.create(
				budget.id,
				{ accountId: checking.id, date: "2026-03-10", amount },
				"owner",
			);
		}
		const categories = new CategoryService(db);
		const { id: categoryId } = categories.createCategory(
			budget.id,
			categories.createGroup(budget.id, { name: "Savings" }).id,
			{ name: "Home" },
		);
		transactions.create(
			budget.id,
			{
				accountId: checking.id,
				categoryId,
				date: "2026-03-11",
				amount: -50_000,
				transferAccountId: house.id,
			},
			"owner",
		);
		// Zero-Based Mode no longer lets a new transfer to a Tracking Account go
		// uncategorized, but a stored one still stays out of Cash Flow.
		db.update(schema.transaction)
			.set({ categoryId: null })
			.where(eq(schema.transaction.categoryId, categoryId))
			.run();
		new DashboardPreferencesService(db).update(ownerId, budget.id, {
			hiddenWidgetIds: ["net_worth"],
		});

		const recording = recordSqlQueries(db);
		const dashboard = await new DashboardService(db).getDashboard(
			ownerId,
			budget.id,
			{ now: new Date("2026-03-15T12:00:00Z") },
		);
		recording.restore();

		expect("net_worth" in dashboard.payloads).toBe(false);
		// Only the Net Worth report reads Account Balance Snapshots here.
		expect(
			recording.queries.filter((sql) => /account_balance_snapshot/i.test(sql)),
		).toEqual([]);
		expect(dashboard.payloads.cash_flow).toMatchObject({
			month: "2026-03",
			income: 600_000,
			expenses: 400_000,
			net: 200_000,
		});
		expect(dashboard.payloads.cash_flow?.savingsRate).toBeCloseTo(1 / 3, 10);
		expect(dashboard.payloads.cash_flow?.months).toEqual([
			{ month: "2025-10", income: 0, expenses: 0, net: 0 },
			{ month: "2025-11", income: 0, expenses: 0, net: 0 },
			{ month: "2025-12", income: 0, expenses: 0, net: 0 },
			{ month: "2026-01", income: 0, expenses: 0, net: 0 },
			{ month: "2026-02", income: 0, expenses: 0, net: 0 },
			{ month: "2026-03", income: 600_000, expenses: 400_000, net: 200_000 },
		]);
	});

	it("trends Net Worth over six months across Budget and Tracking Accounts, with the change and the account families", async () => {
		const accounts = new AccountService(db);
		const budget = new BudgetService(db).create(ownerId, {
			name: "Net Worth",
			currency: "USD",
			mode: "zero_based",
			timezone: "UTC",
		});
		const open = (
			name: string,
			type: "checking" | "credit_card" | "real_estate",
			openingBalance: number,
		) =>
			accounts.create(
				budget.id,
				{ name, type, openingBalance, openingDate: "2025-12-01" },
				"owner",
			);
		const checking = open("Checking", "checking", 500_000);
		open("Visa", "credit_card", -120_000);
		open("House", "real_estate", 20_000_000);
		new TransactionService(db).create(
			budget.id,
			{ accountId: checking.id, date: "2026-04-10", amount: 100_000 },
			"owner",
		);

		const dashboard = await new DashboardService(db).getDashboard(
			ownerId,
			budget.id,
			{ now: new Date("2026-06-15T12:00:00Z") },
		);

		expect(dashboard.payloads.net_worth).toEqual({
			netWorth: 20_480_000,
			change: {
				amount: 100_000,
				ratio: 100_000 / 20_380_000,
				sinceMonth: "2026-01",
			},
			families: [
				{ family: "cash", label: "Cash", netWorth: 600_000 },
				{ family: "credit_cards", label: "Credit Cards", netWorth: -120_000 },
				{ family: "tracking", label: "Tracking", netWorth: 20_000_000 },
			],
			points: [
				{ month: "2026-01", isToday: false, netWorth: 20_380_000 },
				{ month: "2026-02", isToday: false, netWorth: 20_380_000 },
				{ month: "2026-03", isToday: false, netWorth: 20_380_000 },
				{ month: "2026-04", isToday: false, netWorth: 20_480_000 },
				{ month: "2026-05", isToday: false, netWorth: 20_480_000 },
				{ month: "2026-06", isToday: true, netWorth: 20_480_000 },
			],
		});
	});

	it("applies Forecast Mode refund and hidden-transaction rules to Cash Flow, with no Savings Rate without income", async () => {
		const categories = new CategoryService(db);
		const transactions = new TransactionService(db);
		const budget = new BudgetService(db).create(ownerId, {
			name: "Forecast Cash Flow",
			currency: "USD",
			mode: "forecast",
			timezone: "UTC",
		});
		const checking = new AccountService(db).create(
			budget.id,
			{
				name: "Checking",
				type: "checking",
				openingBalance: 500_000,
				openingDate: "2026-01-01",
			},
			"owner",
		);
		const group = categories.createGroup(budget.id, {
			name: "Living",
			kind: "expense",
		});
		const dining = categories.createCategory(budget.id, group.id, {
			name: "Dining",
		});
		const post = (amount: number, isHidden = false) =>
			transactions.create(
				budget.id,
				{
					accountId: checking.id,
					categoryId: dining.id,
					date: "2026-03-05",
					amount,
					isHidden,
				},
				"owner",
			);
		post(-30_000);
		post(5_000);
		post(-99_000, true);

		const dashboard = await new DashboardService(db).getDashboard(
			ownerId,
			budget.id,
			{ now: new Date("2026-03-15T12:00:00Z") },
		);

		expect(dashboard.payloads.cash_flow).toMatchObject({
			income: 0,
			expenses: 25_000,
			net: -25_000,
			savingsRate: null,
		});
	});

	/**
	 * The worked acceptance example (T2 + T4): on 2026-03-25, Rent was due on
	 * the 20th and never posted, Internet is due next month, and one visible and
	 * one hidden transaction need review.
	 */
	function seedActivityExample() {
		const budget = new BudgetService(db).create(ownerId, {
			name: "Activity",
			currency: "USD",
			mode: "zero_based",
			timezone: "UTC",
		});
		new MemberService(db).addByEmail(budget.id, {
			email: "editor@example.com",
			role: "editor",
		});
		const checking = new AccountService(db).create(
			budget.id,
			{
				name: "Checking",
				type: "checking",
				openingBalance: 500_000,
				openingDate: "2026-03-01",
			},
			"owner",
		);
		const schedules = new ScheduledTransactionService(db);
		const schedule = (name: string, amount: number, nextDate: string) =>
			schedules.create(budget.id, {
				accountId: checking.id,
				payeeId: new PayeeService(db).create(budget.id, { name }, "owner").id,
				frequency: "monthly",
				nextDate,
				amount,
				autoPost: false,
			});
		const rent = schedule("Rent", -150_000, "2026-03-20");
		const internet = schedule("Internet", -8_000, "2026-04-05");
		const transactions = new TransactionService(db);
		const market = transactions.create(
			budget.id,
			{
				accountId: checking.id,
				date: "2026-03-24",
				amount: -4_500,
				payeeName: "Market",
				reviewStatus: "needs_review",
			},
			"owner",
		);
		transactions.create(
			budget.id,
			{
				accountId: checking.id,
				date: "2026-03-24",
				amount: -999,
				payeeName: "Secret",
				reviewStatus: "needs_review",
				isHidden: true,
			},
			"owner",
		);
		return { budget, checking, rent, internet, market };
	}

	const exampleNow = { now: new Date("2026-03-25T12:00:00Z") };

	it("lists the missed and upcoming Scheduled Transactions across the month boundary with the total due", async () => {
		const { budget, rent, internet } = seedActivityExample();

		const dashboard = await new DashboardService(db).getDashboard(
			editorId,
			budget.id,
			exampleNow,
		);

		expect(dashboard.payloads.upcoming_recurring).toMatchObject({
			through: "2026-04-24",
			totalDue: 158_000,
			occurrences: [
				{ scheduleId: rent.id, dueDate: "2026-03-20", status: "missed" },
				{ scheduleId: internet.id, dueDate: "2026-04-05", status: "upcoming" },
			],
		});
		expect(dashboard.payloads.upcoming_recurring?.occurrences).toHaveLength(2);
	});

	it("returns the latest visible register rows with the Budget's Needs Review count", async () => {
		const { budget, market } = seedActivityExample();
		const service = new DashboardService(db);

		const before = await service.getDashboard(editorId, budget.id, exampleNow);

		expect(before.payloads.recent_transactions?.needsReviewCount).toBe(1);
		expect(
			before.payloads.recent_transactions?.transactions.map(
				(row) => row.payeeName,
			),
		).not.toContain("Secret");
		expect(before.payloads.recent_transactions?.transactions[0]).toMatchObject({
			id: market.id,
			date: "2026-03-24",
			amount: -4_500,
			payeeName: "Market",
			categoryName: null,
			accountName: "Checking",
			reviewStatus: "needs_review",
			accountClosed: false,
			isTransfer: false,
			splitCount: 0,
		});

		new TransactionService(db).update(
			budget.id,
			market.id,
			{ reviewStatus: "reviewed" },
			"editor",
		);
		const after = await service.getDashboard(editorId, budget.id, exampleNow);
		expect(after.payloads.recent_transactions?.needsReviewCount).toBe(0);
		expect(
			after.payloads.recent_transactions?.transactions[0].reviewStatus,
		).toBe("reviewed");
	});

	it("keeps every occurrence in the window until one is missed, and counts no income in the total due", async () => {
		const { budget, checking } = seedActivityExample();
		const schedules = new ScheduledTransactionService(db);
		for (const schedule of schedules.list(budget.id)) {
			schedules.delete(budget.id, schedule.id);
		}
		const salary = schedules.create(budget.id, {
			accountId: checking.id,
			frequency: "weekly",
			nextDate: "2026-03-27",
			amount: 100_000,
			autoPost: false,
		});
		const gym = schedules.create(budget.id, {
			accountId: checking.id,
			frequency: "weekly",
			nextDate: "2026-03-11",
			amount: -1_000,
			autoPost: false,
		});

		const dashboard = await new DashboardService(db).getDashboard(
			ownerId,
			budget.id,
			exampleNow,
		);

		const payload = dashboard.payloads.upcoming_recurring;
		const dates = (scheduleId: string) =>
			payload?.occurrences
				.filter((occurrence) => occurrence.scheduleId === scheduleId)
				.map((occurrence) => occurrence.dueDate);
		// Gym is behind: what is missed or due today shows; later ones wait.
		expect(dates(gym.id)).toEqual(["2026-03-11", "2026-03-18", "2026-03-25"]);
		expect(dates(salary.id)).toEqual([
			"2026-03-27",
			"2026-04-03",
			"2026-04-10",
			"2026-04-17",
			"2026-04-24",
		]);
		expect(payload?.totalDue).toBe(3_000);
	});

	it("skips both activity bands and their queries when hidden", async () => {
		const { budget } = seedActivityExample();
		new DashboardPreferencesService(db).update(ownerId, budget.id, {
			hiddenWidgetIds: [
				"budget_snapshot",
				"net_worth",
				"cash_flow",
				"accounts_summary",
				"upcoming_recurring",
				"recent_transactions",
			],
		});

		const recording = recordSqlQueries(db);
		const dashboard = await new DashboardService(db).getDashboard(
			ownerId,
			budget.id,
			exampleNow,
		);
		recording.restore();

		expect(dashboard.payloads).toEqual({});
		expect(
			recording.queries.filter((sql) =>
				/\b(transaction|scheduled_transaction)\b/i.test(sql),
			),
		).toEqual([]);
	});
});
