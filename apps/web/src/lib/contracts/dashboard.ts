import { z } from "zod";
import {
	type BudgetMode,
	DASHBOARD_LANDING_TAB_LABELS,
	DASHBOARD_LANDING_TABS,
	DASHBOARD_WIDGET_IDS,
	type DashboardLandingTab,
	type DashboardWidgetId,
	type ResolvedDashboardLandingTab,
} from "./common";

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
