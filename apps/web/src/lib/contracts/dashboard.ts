import { z } from "zod";
import {
	type AccountType,
	type BudgetMode,
	DASHBOARD_LANDING_TAB_LABELS,
	DASHBOARD_LANDING_TABS,
	DASHBOARD_WIDGET_IDS,
	type DashboardAccountFamily,
	type DashboardLandingTab,
	type DashboardWidgetId,
	type Day,
	type ForecastLayout,
	type GoalKind,
	type GoalStatus,
	isInvestmentAccountType,
	isLoanAccountType,
	type Minor,
	type Month,
	type ResolvedDashboardLandingTab,
} from "./common";
import type { PayDownGoalDto } from "./goals";
import type { InvestmentPortfolioSummary } from "./investments";
import type { TransactionDto } from "./ledger";
import type { IncomeExpenseMonthRow } from "./planning";
import type { RecurringOccurrenceDto } from "./recurring";

/** Default **Dashboard** widget ordering per **Budget Mode**. */
export const DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE: Record<
	BudgetMode,
	readonly DashboardWidgetId[]
> = {
	zero_based: [
		"budget_snapshot",
		"upcoming_recurring",
		"recent_transactions",
		"cash_flow",
		"net_worth",
		"accounts_summary",
		"investments_summary",
	],
	forecast: [
		"budget_snapshot",
		"net_worth",
		"cash_flow",
		"goals_progress",
		"upcoming_recurring",
		"recent_transactions",
		"accounts_summary",
		"investments_summary",
	],
};

export interface DashboardPreferences {
	defaultLandingTab: DashboardLandingTab;
	resolvedLandingTab: ResolvedDashboardLandingTab;
	widgetOrder: DashboardWidgetId[];
	hiddenWidgetIds: DashboardWidgetId[];
}

export const dashboardLandingTabSchema = z.enum(DASHBOARD_LANDING_TABS);
export const dashboardWidgetIdSchema = z.enum(DASHBOARD_WIDGET_IDS);

export const updateDashboardPreferencesInput = z.object({
	defaultLandingTab: dashboardLandingTabSchema.optional(),
	widgetOrder: z.array(dashboardWidgetIdSchema).optional(),
	hiddenWidgetIds: z.array(dashboardWidgetIdSchema).optional(),
});

export type UpdateDashboardPreferencesInput = z.infer<
	typeof updateDashboardPreferencesInput
>;

export function isDashboardLandingTab(
	value: unknown,
): value is DashboardLandingTab {
	return (
		typeof value === "string" &&
		(DASHBOARD_LANDING_TABS as readonly string[]).includes(value)
	);
}

export function isDashboardWidgetId(
	value: unknown,
): value is DashboardWidgetId {
	return (
		typeof value === "string" &&
		(DASHBOARD_WIDGET_IDS as readonly string[]).includes(value)
	);
}

/** `goals_progress` is Forecast Mode only; all other widgets are eligible in both modes. */
export function isDashboardWidgetEligibleForMode(
	widgetId: DashboardWidgetId,
	mode: BudgetMode,
): boolean {
	return widgetId !== "goals_progress" || mode === "forecast";
}

export function getEligibleDashboardWidgetIds(
	mode: BudgetMode,
): readonly DashboardWidgetId[] {
	return DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE[mode];
}

export function findModeIneligibleDashboardWidgets(
	widgetIds: readonly DashboardWidgetId[],
	mode: BudgetMode,
): DashboardWidgetId[] {
	const ineligible: DashboardWidgetId[] = [];
	const seen = new Set<DashboardWidgetId>();
	for (const id of widgetIds) {
		if (!isDashboardWidgetEligibleForMode(id, mode) && !seen.has(id)) {
			seen.add(id);
			ineligible.push(id);
		}
	}
	return ineligible;
}

export function resolveDashboardLandingTab(
	defaultLandingTab: DashboardLandingTab,
	mode: BudgetMode,
): ResolvedDashboardLandingTab {
	if (defaultLandingTab === "auto") {
		return mode === "forecast" ? "dashboard" : "budget";
	}
	return defaultLandingTab;
}

export function formatAutoLandingTabLabel(mode: BudgetMode): string {
	return `Auto (${DASHBOARD_LANDING_TAB_LABELS[resolveDashboardLandingTab("auto", mode)]})`;
}

export type DashboardLandingRoutePath =
	| "/budgets/$budgetId/dashboard"
	| "/budgets/$budgetId/budget"
	| "/budgets/$budgetId/recurring"
	| "/budgets/$budgetId/reports"
	| "/budgets/$budgetId/accounts";

export const DASHBOARD_LANDING_TAB_ROUTES: Record<
	ResolvedDashboardLandingTab,
	DashboardLandingRoutePath
> = {
	dashboard: "/budgets/$budgetId/dashboard",
	budget: "/budgets/$budgetId/budget",
	recurring: "/budgets/$budgetId/recurring",
	reports: "/budgets/$budgetId/reports",
	accounts: "/budgets/$budgetId/accounts",
};

/**
 * Normalizes stored or cross-mode Dashboard preferences against `mode`:
 * strips unknown or mode-ineligible widget IDs, deduplicates while preserving
 * relative order, and inserts any missing eligible widgets at their canonical
 * mode-default position.
 */
export function normalizeDashboardPreferences(
	raw: {
		defaultLandingTab?: unknown;
		widgetOrder?: readonly unknown[];
		hiddenWidgetIds?: readonly unknown[];
	},
	mode: BudgetMode,
): DashboardPreferences {
	const defaultLandingTab: DashboardLandingTab = isDashboardLandingTab(
		raw.defaultLandingTab,
	)
		? raw.defaultLandingTab
		: "auto";
	const defaultOrder = DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE[mode];

	const widgetOrder: DashboardWidgetId[] = [];
	const seenOrder = new Set<DashboardWidgetId>();
	for (const candidate of raw.widgetOrder ?? []) {
		if (
			isDashboardWidgetId(candidate) &&
			isDashboardWidgetEligibleForMode(candidate, mode) &&
			!seenOrder.has(candidate)
		) {
			seenOrder.add(candidate);
			widgetOrder.push(candidate);
		}
	}
	for (const [defaultIndex, widgetId] of defaultOrder.entries()) {
		if (!seenOrder.has(widgetId)) {
			seenOrder.add(widgetId);
			widgetOrder.splice(
				Math.min(defaultIndex, widgetOrder.length),
				0,
				widgetId,
			);
		}
	}

	const hiddenWidgetIds: DashboardWidgetId[] = [];
	const seenHidden = new Set<DashboardWidgetId>();
	for (const candidate of raw.hiddenWidgetIds ?? []) {
		if (
			isDashboardWidgetId(candidate) &&
			isDashboardWidgetEligibleForMode(candidate, mode) &&
			!seenHidden.has(candidate)
		) {
			seenHidden.add(candidate);
			hiddenWidgetIds.push(candidate);
		}
	}

	return {
		defaultLandingTab,
		resolvedLandingTab: resolveDashboardLandingTab(defaultLandingTab, mode),
		widgetOrder,
		hiddenWidgetIds,
	};
}

export function getDefaultDashboardPreferences(
	mode: BudgetMode,
): DashboardPreferences {
	return normalizeDashboardPreferences({}, mode);
}

/**
 * Merges a reordered slice of currently visible widget IDs back into the full
 * stored `widgetOrder` by substituting only the slots occupied by those
 * visible IDs, leaving hidden and runtime-ineligible widgets untouched.
 */
export function mergeVisibleDashboardWidgetOrder(
	storedOrder: readonly DashboardWidgetId[],
	reorderedVisibleIds: readonly DashboardWidgetId[],
): DashboardWidgetId[] {
	const visibleSet = new Set(reorderedVisibleIds);
	let visibleCursor = 0;
	const merged = storedOrder.map((id) => {
		if (!visibleSet.has(id)) return id;
		const nextId = reorderedVisibleIds[visibleCursor];
		visibleCursor++;
		return nextId ?? id;
	});
	// Append any remaining visible IDs defensively if storedOrder omitted them.
	while (visibleCursor < reorderedVisibleIds.length) {
		merged.push(reorderedVisibleIds[visibleCursor]);
		visibleCursor++;
	}
	return merged;
}

/** The one account family classification, for the Dashboard and report filters. */
export function classifyDashboardAccountFamily(account: {
	type: AccountType;
	onBudget: boolean;
}): DashboardAccountFamily {
	if (isInvestmentAccountType(account.type)) return "investments";
	if (isLoanAccountType(account.type)) return "loans";
	if (!account.onBudget) return "tracking";
	if (account.type === "credit_card") return "credit_cards";
	return "cash";
}

export interface DashboardWidgetMeta {
	id: DashboardWidgetId;
	label: string;
	description: string;
	visible: boolean;
}

export interface DashboardBudgetSnapshotZeroBased {
	mode: "zero_based";
	month: Month;
	readyToAssign: Minor;
	overspentCount: number;
	underfundedCount: number;
	totalUnderfunded: Minor;
	targets: {
		totalCount: number;
		activeCount: number;
		fundedCount: number;
		currentMonthTotal: Minor;
		activeTargetTotal: Minor;
		fundedTotal: Minor;
		progressPercent: number;
		snoozedCount: number;
		snoozedSubtotal: Minor;
		nextMonthTotal: Minor | null;
		referenceMonthlyIncome: Minor | null;
		incomeDelta: Minor | null;
	};
}

export interface DashboardBudgetSnapshotForecastFlex {
	planned: Minor;
	actual: Minor;
	remaining: Minor;
	rolloverActive: boolean;
	rolloverCarry: Minor;
	fixedPlanned: Minor;
	nonMonthlyPlanned: Minor;
	pacing: {
		today: Day;
		dayOfMonth: number;
		daysInMonth: number;
		monthProgressPercent: number;
	};
}

export interface DashboardBudgetSnapshotForecastCategory {
	expensePlanned: Minor;
	expenseActual: Minor;
	expenseRolloverCarry: Minor;
	expenseRemaining: Minor;
	overBudgetCount: number;
	onTrackCount: number;
	totalCategoryCount: number;
}

export interface DashboardBudgetSnapshotForecast {
	mode: "forecast";
	month: Month;
	layout: ForecastLayout;
	leftToBudget: Minor;
	expectedIncome: Minor;
	plannedExpenses: Minor;
	plannedGoals: Minor;
	actualIncome: Minor;
	actualExpenses: Minor;
	flex: DashboardBudgetSnapshotForecastFlex | null;
	category: DashboardBudgetSnapshotForecastCategory | null;
}

export type DashboardBudgetSnapshotPayload =
	DashboardBudgetSnapshotZeroBased | DashboardBudgetSnapshotForecast;

export interface DashboardAccountFamilySummary {
	family: DashboardAccountFamily;
	label: string;
	balance: Minor;
	accountCount: number;
}

export interface DashboardAccountsSummaryPayload {
	totalBalance: Minor;
	openAccountCount: number;
	families: DashboardAccountFamilySummary[];
}

export interface DashboardNetWorthFamily {
	family: DashboardAccountFamily;
	label: string;
	/** The family's assets less its liabilities. */
	netWorth: Minor;
}

export interface DashboardNetWorthPayload {
	/** Today's Net Worth. */
	netWorth: Minor;
	/** The change since the first of `points`, the end of `sinceMonth`. */
	change: {
		amount: Minor;
		/** The share of the earlier Net Worth, or null when that was zero. */
		ratio: number | null;
		sinceMonth: Month;
	};
	/** Today's Net Worth by account family, for those with an open account. */
	families: DashboardNetWorthFamily[];
	/** Month-ends, then today for the current month. */
	points: { month: Month; isToday: boolean; netWorth: Minor }[];
}

export interface DashboardCashFlowPayload {
	/** The current month, which `income` to `savingsRate` cover. */
	month: Month;
	income: Minor;
	expenses: Minor;
	net: Minor;
	/** The share of income kept, or null without income. */
	savingsRate: number | null;
	/** The trailing months, oldest first, ending with `month`. */
	months: IncomeExpenseMonthRow[];
}

export interface DashboardUpcomingRecurringPayload {
	/** The last day of the window ahead. */
	through: Day;
	/** What the listed Bills / Expenses and Transfers move out, unsigned. */
	totalDue: Minor;
	/** Missed and Upcoming / Due occurrences, in date order. */
	occurrences: RecurringOccurrenceDto[];
}

export type DashboardRecentTransaction = Pick<
	TransactionDto,
	| "id"
	| "date"
	| "amount"
	| "accountName"
	| "payeeName"
	| "categoryName"
	| "reviewStatus"
	| "entryKind"
> & {
	isTransfer: boolean;
	/** How many split lines the row has; zero when it isn't split. */
	splitCount: number;
	/** A closed account's rows can't be edited. */
	accountClosed: boolean;
};

export interface DashboardRecentTransactionsPayload {
	/** The size of the Budget's Review Queue. */
	needsReviewCount: number;
	/** The latest visible register rows, newest first. */
	transactions: DashboardRecentTransaction[];
}

/** One active **Goal** as the Goals Progress band shows it. */
export interface DashboardGoal {
	id: string;
	name: string;
	kind: GoalKind;
	/** The monthly **Planned** contribution. */
	monthlyPlanned: Minor;
	status: GoalStatus;
	/** Funded against the target, or null for a Goal without a target amount. */
	funding: { funded: Minor; target: Minor; progressPct: number } | null;
	/** What a **Pay Down** **Goal** still owes and when it pays off. */
	payDown: Pick<PayDownGoalDto, "liabilities" | "projection"> | null;
	/** Whether the Goal draws from an over-allocated account. */
	overAllocated: boolean;
}

export interface DashboardGoalsProgressPayload {
	/** Active Goals, in Goal sort order. */
	goals: DashboardGoal[];
}

/** The open **Investment Accounts** as the Investments Summary band shows them. */
export type DashboardInvestmentsSummaryPayload = Pick<
	InvestmentPortfolioSummary,
	| "totalValue"
	| "totalUnrealizedGainLoss"
	| "totalUnrealizedGainLossPercent"
	| "allocation"
> & { openAccountCount: number };

export interface DashboardWidgetPayloads {
	goals_progress?: DashboardGoalsProgressPayload;
	investments_summary?: DashboardInvestmentsSummaryPayload;
	budget_snapshot?: DashboardBudgetSnapshotPayload;
	net_worth?: DashboardNetWorthPayload;
	cash_flow?: DashboardCashFlowPayload;
	accounts_summary?: DashboardAccountsSummaryPayload;
	upcoming_recurring?: DashboardUpcomingRecurringPayload;
	recent_transactions?: DashboardRecentTransactionsPayload;
}

export interface DashboardResponse {
	budgetId: string;
	mode: BudgetMode;
	currency: string;
	month: Month;
	today: Day;
	preferences: DashboardPreferences;
	widgets: DashboardWidgetMeta[];
	payloads: DashboardWidgetPayloads;
}
