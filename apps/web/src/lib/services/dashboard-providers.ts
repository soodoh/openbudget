import { and, count, eq, inArray } from "drizzle-orm";
import { financialAccount, goal } from "@/db/schema";
import { INVESTMENT_ACCOUNT_TYPES } from "@/lib/contracts/common";
import type {
	DashboardGoal,
	DashboardGoalsProgressPayload,
	DashboardInvestmentsSummaryPayload,
} from "@/lib/contracts/dashboard";
import type { GoalDto } from "@/lib/contracts/goals";
import type { FxRateRefresher } from "@/lib/market-data/fx-rate-service";
import { GoalService } from "./goal-service";
import { InvestmentService } from "./investment-service";
import { isActiveGoal } from "./pay-down-goals";
import type { LedgerDb } from "./payee-service";

/** Where the **Dashboard** reads **Goals** from, for **Forecast Mode** Budgets. */
export interface DashboardGoalsProvider {
	/** Decides whether Goals Progress is shown, so it must stay cheap. */
	countActive(budgetId: string): number;
	load(
		budgetId: string,
		now: Date,
	): DashboardGoalsProgressPayload | Promise<DashboardGoalsProgressPayload>;
}

/** Where the **Dashboard** reads **Investment Accounts** from. */
export interface DashboardInvestmentsProvider {
	/** Decides whether Investments Summary is shown, so it must stay cheap. */
	countOpenAccounts(budgetId: string): number;
	load(
		budgetId: string,
		now: Date,
	): Promise<DashboardInvestmentsSummaryPayload>;
}

export interface DashboardProviders {
	goals: DashboardGoalsProvider;
	investments: DashboardInvestmentsProvider;
}

function toDashboardGoal(row: GoalDto): DashboardGoal {
	const base = {
		id: row.id,
		name: row.name,
		kind: row.kind,
		monthlyPlanned: row.monthlyPlanned,
	};
	if (row.kind === "pay_down") {
		const { liabilities, projection } = row;
		return {
			...base,
			// A Pay Down Goal has no target to be ahead of: it is at risk when
			// its payments don't pay the debt off.
			status: projection.payoffMonths === null ? "at_risk" : "on_track",
			funding: null,
			payDown: { liabilities, projection },
			overAllocated: false,
		};
	}
	const { netFunded, progressPct, status } = row.projection;
	return {
		...base,
		status,
		funding: { funded: netFunded, target: row.targetAmount, progressPct },
		payDown: null,
		overAllocated: row.hasOverAllocatedAccount,
	};
}

export function createDashboardProviders(
	db: LedgerDb,
	fxRates: FxRateRefresher,
): DashboardProviders {
	return {
		goals: {
			countActive(budgetId) {
				const rows = db
					.select({
						isArchived: goal.isArchived,
						isCompleted: goal.isCompleted,
					})
					.from(goal)
					.where(eq(goal.budgetId, budgetId))
					.all();
				return rows.filter(isActiveGoal).length;
			},
			async load(budgetId, now) {
				// Investment Accounts that fund Goals are valued at today's rates.
				await fxRates.refreshBudgetRates(budgetId);
				const { goals } = new GoalService(db, fxRates).list(budgetId, { now });
				return { goals: goals.filter(isActiveGoal).map(toDashboardGoal) };
			},
		},
		investments: {
			countOpenAccounts(budgetId) {
				const row = db
					.select({ total: count() })
					.from(financialAccount)
					.where(
						and(
							eq(financialAccount.budgetId, budgetId),
							eq(financialAccount.closed, false),
							inArray(financialAccount.type, [...INVESTMENT_ACCOUNT_TYPES]),
						),
					)
					.get();
				return row?.total ?? 0;
			},
			async load(budgetId, now) {
				const portfolio = await new InvestmentService(db, {
					fxRates,
					now: () => now,
				}).getPortfolio(budgetId);
				return {
					openAccountCount: portfolio.accounts.filter(({ closed }) => !closed)
						.length,
					totalValue: portfolio.totalValue,
					totalUnrealizedGainLoss: portfolio.totalUnrealizedGainLoss,
					totalUnrealizedGainLossPercent:
						portfolio.totalUnrealizedGainLossPercent,
					allocation: portfolio.allocation,
				};
			},
		},
	};
}
