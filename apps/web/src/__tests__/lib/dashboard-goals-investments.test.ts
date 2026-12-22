import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode } from "@/lib/contracts/common";
import type {
	DashboardGoal,
	DashboardInvestmentsSummaryPayload,
	DashboardResponse,
} from "@/lib/contracts/dashboard";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { DashboardPreferencesService } from "@/lib/services/dashboard-preferences-service";
import type { DashboardProviders } from "@/lib/services/dashboard-providers";
import { DashboardService } from "@/lib/services/dashboard-service";
import { GoalService } from "@/lib/services/goal-service";
import { InvestmentService } from "@/lib/services/investment-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

const NOW = new Date("2026-03-15T12:00:00Z");

describe("DashboardService Goals Progress and Investments Summary", () => {
	let db: ReturnType<typeof createTestDb>;
	let ownerId: string;

	beforeEach(() => {
		db = createTestDb();
		ownerId = generateId();
		db.insert(schema.user)
			.values({
				id: ownerId,
				name: "owner",
				email: "owner@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
	});

	function createBudget(mode: BudgetMode): string {
		return new BudgetService(db).create(ownerId, {
			name: `${mode} budget`,
			currency: "USD",
			mode,
			timezone: "UTC",
		}).id;
	}

	function createAccount(
		budgetId: string,
		type: "savings" | "credit_card" | "inv_brokerage",
		openingBalance: number,
	): string {
		return new AccountService(db).create(
			budgetId,
			{ name: type, type, openingBalance, openingDate: "2026-03-01" },
			"owner",
		).id;
	}

	function load(
		budgetId: string,
		providers?: Partial<DashboardProviders>,
	): Promise<DashboardResponse> {
		return new DashboardService(db, undefined, providers).getDashboard(
			ownerId,
			budgetId,
			{ now: NOW },
		);
	}

	const widgetIds = (dashboard: DashboardResponse) =>
		dashboard.widgets.map(({ id }) => id);

	it("shows Goals Progress only while the Forecast Budget has an active Goal", async () => {
		const budgetId = createBudget("forecast");
		const goals = new GoalService(db);

		const empty = await load(budgetId);
		expect(widgetIds(empty)).not.toContain("goals_progress");
		expect("goals_progress" in empty.payloads).toBe(false);

		const savings = createAccount(budgetId, "savings", 500_000);
		const emergency = goals.create(
			budgetId,
			{
				name: "Emergency Fund",
				targetAmount: 1_000_000,
				monthlyPlanned: 50_000,
			},
			"owner",
			NOW,
		);
		goals.setAllocation(
			budgetId,
			emergency.id,
			savings,
			{ allocationMode: "fixed_amount", allocatedAmount: 300_000 },
			"owner",
			NOW,
		);
		// Spending the account below the claim over-allocates it.
		new TransactionService(db).create(
			budgetId,
			{ accountId: savings, date: "2026-03-02", amount: -250_000 },
			"owner",
		);
		const card = createAccount(budgetId, "credit_card", -1_000_000);
		// 36% APR charges $300 a month, so a $100 payment never pays it off.
		goals.create(
			budgetId,
			{
				kind: "pay_down",
				name: "Visa Payoff",
				liabilities: [
					{ accountId: card, aprBasisPoints: 3_600, minimumPayment: 10_000 },
				],
			},
			"owner",
			NOW,
		);
		const done = goals.create(
			budgetId,
			{ name: "Done", targetAmount: 100 },
			"owner",
			NOW,
		);
		goals.update(budgetId, done.id, { isCompleted: true }, "owner", NOW);

		const dashboard = await load(budgetId);
		expect(widgetIds(dashboard)).toContain("goals_progress");
		expect(dashboard.payloads.goals_progress?.goals).toEqual([
			expect.objectContaining({
				name: "Emergency Fund",
				kind: "save_up",
				monthlyPlanned: 50_000,
				funding: { funded: 300_000, target: 1_000_000, progressPct: 30 },
				payDown: null,
				overAllocated: true,
			}),
			expect.objectContaining({
				name: "Visa Payoff",
				kind: "pay_down",
				monthlyPlanned: 10_000,
				status: "at_risk",
				funding: null,
				payDown: expect.objectContaining({
					projection: expect.objectContaining({
						combinedDebtBalance: 1_000_000,
						payoffMonth: null,
					}),
				}),
				overAllocated: false,
			}),
		]);
	});

	it("never offers Goals Progress to a Zero-Based Budget, even with active Goals from a provider or a stored preference", async () => {
		const budgetId = createBudget("zero_based");
		db.insert(schema.userBudgetDashboardPref)
			.values({
				id: generateId(),
				userId: ownerId,
				budgetId,
				defaultLandingTab: "auto",
				widgetOrder: ["goals_progress"],
				hiddenWidgetIds: [],
			})
			.run();
		const goals = {
			countActive: vi.fn(() => 2),
			load: vi.fn(() => ({ goals: [] })),
		};

		const dashboard = await load(budgetId, { goals });

		expect(widgetIds(dashboard)).not.toContain("goals_progress");
		expect("goals_progress" in dashboard.payloads).toBe(false);
		expect(dashboard.preferences.widgetOrder).not.toContain("goals_progress");
		expect(goals.countActive).not.toHaveBeenCalled();
		expect(goals.load).not.toHaveBeenCalled();
	});

	it("shows Investments Summary only while an open Investment Account exists", async () => {
		const budgetId = createBudget("zero_based");

		const empty = await load(budgetId);
		expect(widgetIds(empty)).not.toContain("investments_summary");
		expect("investments_summary" in empty.payloads).toBe(false);

		const brokerage = createAccount(budgetId, "inv_brokerage", 0);
		await new InvestmentService(db).createHolding(
			budgetId,
			brokerage,
			{
				name: "Index Fund",
				assetClass: "us_equity",
				quantity: "10",
				averageCostBasis: 10_000,
				pricingSource: "manual",
				manualPrice: 15_000,
			},
			"owner",
		);

		const dashboard = await load(budgetId);
		expect(dashboard.payloads.investments_summary).toEqual({
			openAccountCount: 1,
			totalValue: 150_000,
			totalUnrealizedGainLoss: 50_000,
			totalUnrealizedGainLossPercent: "50.00",
			allocation: [
				{
					assetClass: "us_equity",
					label: "US Equity",
					marketValue: 150_000,
					percentage: "100.00",
				},
			],
		});

		new AccountService(db).update(
			budgetId,
			brokerage,
			{ closed: true },
			"owner",
		);
		const closed = await load(budgetId);
		expect(widgetIds(closed)).not.toContain("investments_summary");
	});

	it("keeps a hidden but eligible band in the Widget Dock without loading it", async () => {
		const budgetId = createBudget("forecast");
		new DashboardPreferencesService(db).update(ownerId, budgetId, {
			hiddenWidgetIds: ["goals_progress", "investments_summary"],
		});
		const providers = {
			goals: { countActive: () => 1, load: vi.fn(() => ({ goals: [] })) },
			investments: {
				countOpenAccounts: () => 1,
				load: vi.fn(async () => {
					throw new Error("hidden bands are not loaded");
				}),
			},
		};

		const dashboard = await load(budgetId, providers);

		expect(
			dashboard.widgets.filter(({ visible }) => !visible).map(({ id }) => id),
		).toEqual(["goals_progress", "investments_summary"]);
		expect(providers.goals.load).not.toHaveBeenCalled();
		expect(providers.investments.load).not.toHaveBeenCalled();
	});

	it("completes the worked acceptance example (T2 + T5) across a Forecast and a Zero-Based Budget", async () => {
		const forecastId = createBudget("forecast");
		const zeroBasedId = createBudget("zero_based");
		const activeGoals: DashboardGoal[] = [
			{
				id: "emergency",
				name: "Emergency Fund",
				kind: "save_up",
				monthlyPlanned: 50_000,
				status: "on_track",
				funding: { funded: 300_000, target: 1_000_000, progressPct: 30 },
				payDown: null,
				overAllocated: false,
			},
			{
				id: "car",
				name: "Car Loan",
				kind: "pay_down",
				monthlyPlanned: 40_000,
				status: "at_risk",
				funding: { funded: 200_000, target: 800_000, progressPct: 25 },
				payDown: null,
				overAllocated: true,
			},
		];
		const portfolio: DashboardInvestmentsSummaryPayload = {
			openAccountCount: 1,
			totalValue: 14_281_000,
			totalUnrealizedGainLoss: 194_000,
			totalUnrealizedGainLossPercent: "1.38",
			allocation: [
				{
					assetClass: "us_equity",
					label: "Equities",
					marketValue: 9_996_700,
					percentage: "70.00",
				},
				{
					assetClass: "fixed_income",
					label: "Bonds",
					marketValue: 4_284_300,
					percentage: "30.00",
				},
			],
		};
		const providers: DashboardProviders = {
			goals: {
				countActive: () => activeGoals.length,
				load: () => ({ goals: activeGoals }),
			},
			investments: {
				countOpenAccounts: (budgetId) => (budgetId === zeroBasedId ? 1 : 0),
				load: async () => portfolio,
			},
		};
		// Goals Progress starts above Cash Flow; the member then drags it below.
		const customOrder = [
			"budget_snapshot",
			"cash_flow",
			"goals_progress",
			"investments_summary",
			"net_worth",
			"upcoming_recurring",
			"recent_transactions",
			"accounts_summary",
		] as const;
		new DashboardPreferencesService(db).update(ownerId, forecastId, {
			widgetOrder: [...customOrder],
		});

		const forecast = await load(forecastId, providers);
		const ids = widgetIds(forecast);
		expect(ids.indexOf("cash_flow")).toBeLessThan(
			ids.indexOf("goals_progress"),
		);
		expect(forecast.payloads.goals_progress?.goals).toEqual(activeGoals);
		expect(ids).not.toContain("investments_summary");
		expect("investments_summary" in forecast.payloads).toBe(false);
		expect(forecast.preferences.widgetOrder).toEqual([...customOrder]);

		const withAccount = await load(forecastId, {
			...providers,
			investments: {
				countOpenAccounts: () => 1,
				load: async () => portfolio,
			},
		});
		expect(widgetIds(withAccount)).toEqual([...customOrder]);

		const zeroBased = await load(zeroBasedId, providers);
		expect(widgetIds(zeroBased)).not.toContain("goals_progress");
		expect("goals_progress" in zeroBased.payloads).toBe(false);
		expect(zeroBased.payloads.investments_summary).toEqual(portfolio);
	});
});
