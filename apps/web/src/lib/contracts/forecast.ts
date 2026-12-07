import { z } from "zod";
import { isValidMonth, type Minor, type Month } from "./common";

/** A target that can hold a Forecast Mode **Planned** amount. */
export type ForecastPlanTarget =
	| { kind: "category"; categoryId: string }
	| { kind: "category_group"; groupId: string }
	| { kind: "flex_budget" };

export const forecastPlanTargetSchema = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("category"), categoryId: z.string().min(1) }),
	z.object({ kind: z.literal("category_group"), groupId: z.string().min(1) }),
	z.object({ kind: z.literal("flex_budget") }),
]);

/**
 * Stable string identity of a plan target, used as the stored `target_key`
 * and as the map key wherever Planned, Rollover, or Quick-Fill values are
 * looked up per target.
 */
export function forecastPlanTargetKey(target: ForecastPlanTarget): string {
	switch (target.kind) {
		case "category":
			return `category:${target.categoryId}`;
		case "category_group":
			return `category_group:${target.groupId}`;
		case "flex_budget":
			return "flex_budget";
	}
}

const forecastMonth = z.string().refine(isValidMonth, "Expected YYYY-MM");

export const forecastMonthParams = z.object({ month: forecastMonth });

export const setForecastPlannedInput = z.object({
	target: forecastPlanTargetSchema,
	month: forecastMonth,
	amount: z.int().nonnegative(),
});
export type SetForecastPlannedInput = z.infer<typeof setForecastPlannedInput>;

export interface ForecastPlannedResult {
	target: ForecastPlanTarget;
	month: Month;
	planned: Minor;
}

/** One planned row of the Forecast month grid. */
export interface ForecastMonthRow {
	target: ForecastPlanTarget;
	name: string;
	groupId: string;
	groupName: string;
	groupKind: "income" | "expense";
	planned: Minor;
	actual: Minor;
	/** `Planned − Actual` (prior Rollover carry is added once Rollover exists). */
	remaining: Minor;
}

export interface ForecastMonthTotals {
	expectedIncome: Minor;
	plannedExpenses: Minor;
	/** Reserved for Goals; always 0 until Goals exist. */
	plannedGoals: Minor;
	/** `Expected Income − Planned Expenses − Planned Goals`. */
	leftToBudget: Minor;
	actualIncome: Minor;
	actualExpenses: Minor;
	/** `Actual Income − Actual Expenses`. */
	actualCashFlow: Minor;
}

export interface ForecastMonthSummary {
	month: Month;
	rows: ForecastMonthRow[];
	/** Hidden Categories with non-zero Actual: counted in totals, kept out of `rows`. */
	hiddenActiveCategories: ForecastMonthRow[];
	/** Uncategorized Budget Account activity; `outflow` is positive. */
	uncategorized: { inflow: Minor; outflow: Minor };
	totals: ForecastMonthTotals;
}
