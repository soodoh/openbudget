import { describe, expect, it } from "vitest";
import {
	DASHBOARD_ACCOUNT_FAMILIES,
	DASHBOARD_LANDING_TABS,
	DASHBOARD_WIDGET_IDS,
} from "@/lib/contracts/common";
import {
	classifyDashboardAccountFamily,
	DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE,
	findModeIneligibleDashboardWidgets,
	formatAutoLandingTabLabel,
	getDefaultDashboardPreferences,
	getEligibleDashboardWidgetIds,
	isDashboardWidgetEligibleForMode,
	mergeVisibleDashboardWidgetOrder,
	normalizeDashboardPreferences,
	resolveDashboardLandingTab,
	updateDashboardPreferencesInput,
} from "@/lib/contracts/dashboard";

describe("dashboard preference contracts and pure helpers", () => {
	it("exposes the canonical landing tab and widget ID tuples", () => {
		expect(DASHBOARD_LANDING_TABS).toEqual([
			"auto",
			"dashboard",
			"budget",
			"recurring",
			"reports",
			"accounts",
		]);
		expect(DASHBOARD_WIDGET_IDS).toEqual([
			"budget_snapshot",
			"goals_progress",
			"net_worth",
			"cash_flow",
			"upcoming_recurring",
			"recent_transactions",
			"accounts_summary",
			"investments_summary",
		]);
	});

	it("resolves auto landing tab by Budget Mode and preserves explicit overrides", () => {
		expect(resolveDashboardLandingTab("auto", "zero_based")).toBe("budget");
		expect(resolveDashboardLandingTab("auto", "forecast")).toBe("dashboard");
		expect(resolveDashboardLandingTab("dashboard", "zero_based")).toBe(
			"dashboard",
		);
		expect(resolveDashboardLandingTab("budget", "forecast")).toBe("budget");
		expect(resolveDashboardLandingTab("reports", "zero_based")).toBe("reports");
		expect(resolveDashboardLandingTab("recurring", "forecast")).toBe(
			"recurring",
		);
		expect(resolveDashboardLandingTab("accounts", "zero_based")).toBe(
			"accounts",
		);
		expect(formatAutoLandingTabLabel("zero_based")).toBe("Auto (Budget)");
		expect(formatAutoLandingTabLabel("forecast")).toBe("Auto (Dashboard)");
	});

	it("marks goals_progress as Forecast Mode only and all other widgets as eligible in both modes", () => {
		expect(isDashboardWidgetEligibleForMode("goals_progress", "forecast")).toBe(
			true,
		);
		expect(
			isDashboardWidgetEligibleForMode("goals_progress", "zero_based"),
		).toBe(false);

		for (const id of DASHBOARD_WIDGET_IDS) {
			if (id === "goals_progress") continue;
			expect(isDashboardWidgetEligibleForMode(id, "zero_based")).toBe(true);
			expect(isDashboardWidgetEligibleForMode(id, "forecast")).toBe(true);
		}

		expect(getEligibleDashboardWidgetIds("zero_based")).not.toContain(
			"goals_progress",
		);
		expect(getEligibleDashboardWidgetIds("zero_based")).toHaveLength(7);
		expect(getEligibleDashboardWidgetIds("forecast")).toContain(
			"goals_progress",
		);
		expect(getEligibleDashboardWidgetIds("forecast")).toHaveLength(8);
		expect(
			findModeIneligibleDashboardWidgets(["goals_progress"], "zero_based"),
		).toEqual(["goals_progress"]);
		expect(
			findModeIneligibleDashboardWidgets(["goals_progress"], "forecast"),
		).toEqual([]);
	});

	it("normalizes stored preferences against budget.mode by stripping ineligible widgets and inserting missing eligible ones at their canonical position", () => {
		expect(getDefaultDashboardPreferences("zero_based")).toEqual({
			defaultLandingTab: "auto",
			resolvedLandingTab: "budget",
			widgetOrder: [...DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE.zero_based],
			hiddenWidgetIds: [],
		});
		expect(getDefaultDashboardPreferences("forecast")).toEqual({
			defaultLandingTab: "auto",
			resolvedLandingTab: "dashboard",
			widgetOrder: [...DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE.forecast],
			hiddenWidgetIds: [],
		});

		// Forecast -> Zero-Based strips goals_progress while keeping relative order and shared hidden state.
		const forecastToZeroBased = normalizeDashboardPreferences(
			{
				defaultLandingTab: "reports",
				widgetOrder: [
					"net_worth",
					"goals_progress",
					"budget_snapshot",
					"cash_flow",
					"upcoming_recurring",
					"recent_transactions",
					"accounts_summary",
					"investments_summary",
				],
				hiddenWidgetIds: ["cash_flow", "goals_progress", "cash_flow"],
			},
			"zero_based",
		);
		expect(forecastToZeroBased).toEqual({
			defaultLandingTab: "reports",
			resolvedLandingTab: "reports",
			widgetOrder: [
				"net_worth",
				"budget_snapshot",
				"cash_flow",
				"upcoming_recurring",
				"recent_transactions",
				"accounts_summary",
				"investments_summary",
			],
			hiddenWidgetIds: ["cash_flow"],
		});

		// Zero-Based -> Forecast inserts goals_progress at its canonical Forecast default index
		// while preserving relative order of all shared widgets.
		const zeroBasedToForecast = normalizeDashboardPreferences(
			{
				defaultLandingTab: "auto",
				widgetOrder: [
					"net_worth",
					"budget_snapshot",
					"cash_flow",
					"upcoming_recurring",
					"recent_transactions",
					"accounts_summary",
					"investments_summary",
				],
				hiddenWidgetIds: ["cash_flow"],
			},
			"forecast",
		);
		const forecastGoalsIndex =
			DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE.forecast.indexOf("goals_progress");
		expect(zeroBasedToForecast.resolvedLandingTab).toBe("dashboard");
		expect(zeroBasedToForecast.widgetOrder[forecastGoalsIndex]).toBe(
			"goals_progress",
		);
		expect(
			zeroBasedToForecast.widgetOrder.filter((id) => id !== "goals_progress"),
		).toEqual([
			"net_worth",
			"budget_snapshot",
			"cash_flow",
			"upcoming_recurring",
			"recent_transactions",
			"accounts_summary",
			"investments_summary",
		]);
		expect(zeroBasedToForecast.hiddenWidgetIds).toEqual(["cash_flow"]);

		// Deduplicates and drops unknown values defensively while keeping relative order of valid widgets.
		const messy = normalizeDashboardPreferences(
			{
				defaultLandingTab: "invalid_tab",
				widgetOrder: ["net_worth", "unknown_widget", "cash_flow", "net_worth"],
				hiddenWidgetIds: ["unknown_widget", "net_worth", "net_worth"],
			},
			"zero_based",
		);
		expect(messy.defaultLandingTab).toBe("auto");
		expect(messy.resolvedLandingTab).toBe("budget");
		expect(messy.widgetOrder.indexOf("net_worth")).toBeLessThan(
			messy.widgetOrder.indexOf("cash_flow"),
		);
		expect(messy.widgetOrder).toHaveLength(7);
		expect(new Set(messy.widgetOrder).size).toBe(7);
		expect(messy.hiddenWidgetIds).toEqual(["net_worth"]);
	});

	it("validates preference updates with Zod", () => {
		expect(
			updateDashboardPreferencesInput.safeParse({
				defaultLandingTab: "reports",
			}).success,
		).toBe(true);
		expect(
			updateDashboardPreferencesInput.safeParse({
				defaultLandingTab: "overview",
			}).success,
		).toBe(false);
		expect(
			updateDashboardPreferencesInput.safeParse({
				widgetOrder: ["not_a_widget"],
			}).success,
		).toBe(false);
		expect(
			updateDashboardPreferencesInput.safeParse({
				hiddenWidgetIds: ["goals_progress"],
			}).success,
		).toBe(true);
	});

	it("merges a visible reorder into stored widgetOrder without dropping hidden or non-rendered widgets", () => {
		const stored = [...DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE.forecast];
		// Only budget_snapshot and accounts_summary are currently visible; drag accounts_summary first.
		const merged = mergeVisibleDashboardWidgetOrder(stored, [
			"accounts_summary",
			"budget_snapshot",
		]);
		expect(merged).toEqual([
			"accounts_summary",
			"net_worth",
			"cash_flow",
			"goals_progress",
			"upcoming_recurring",
			"recent_transactions",
			"budget_snapshot",
			"investments_summary",
		]);
		expect(merged).toHaveLength(stored.length);

		// Dragging a 3-item visible subset keeps interleaved hidden/ineligible items in place.
		const threeMerged = mergeVisibleDashboardWidgetOrder(stored, [
			"accounts_summary",
			"budget_snapshot",
			"cash_flow",
		]);
		expect(threeMerged).toEqual([
			"accounts_summary",
			"net_worth",
			"budget_snapshot",
			"goals_progress",
			"upcoming_recurring",
			"recent_transactions",
			"cash_flow",
			"investments_summary",
		]);
	});

	it("classifies open accounts into canonical Dashboard account families", () => {
		expect(DASHBOARD_ACCOUNT_FAMILIES).toEqual([
			"cash",
			"credit_cards",
			"loans",
			"investments",
			"tracking",
		]);
		expect(
			classifyDashboardAccountFamily({ type: "checking", onBudget: true }),
		).toBe("cash");
		expect(
			classifyDashboardAccountFamily({ type: "savings", onBudget: true }),
		).toBe("cash");
		expect(
			classifyDashboardAccountFamily({ type: "cash", onBudget: true }),
		).toBe("cash");
		expect(
			classifyDashboardAccountFamily({ type: "credit_card", onBudget: true }),
		).toBe("credit_cards");
		expect(
			classifyDashboardAccountFamily({ type: "real_estate", onBudget: false }),
		).toBe("tracking");
		expect(
			classifyDashboardAccountFamily({
				type: "other_liability",
				onBudget: false,
			}),
		).toBe("tracking");
		expect(
			classifyDashboardAccountFamily({ type: "savings", onBudget: false }),
		).toBe("tracking");
		expect(
			classifyDashboardAccountFamily({
				type: "inv_brokerage",
				onBudget: false,
			}),
		).toBe("investments");
	});
});
