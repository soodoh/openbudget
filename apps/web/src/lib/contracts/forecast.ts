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

/**
 * A Planned edit for any plan target. Without `applyToFuture` only `month`
 * changes; with it, `amount` becomes the effective value from `month` onward
 * and replaces every later custom value. The preview endpoint takes the same
 * body.
 */
export const setForecastPlannedInput = z.object({
	target: forecastPlanTargetSchema,
	month: forecastMonth,
	amount: z.int().nonnegative(),
	applyToFuture: z.boolean().optional(),
});
export type SetForecastPlannedInput = z.infer<typeof setForecastPlannedInput>;

/**
 * A later custom value an "Apply to future months" edit replaces: a single
 * month override (`onward: false`), or a later effective-from value listed
 * once by its start month (`onward: true`, for example `2026-09` onward).
 */
export interface ForecastOverwrittenMonth {
	month: Month;
	onward: boolean;
}

export interface ForecastOverwrittenMonths {
	count: number;
	months: ForecastOverwrittenMonth[];
}

export interface ForecastPlannedPreview {
	overwrittenMonths: ForecastOverwrittenMonths;
}

export interface ForecastPlannedResult extends ForecastPlannedPreview {
	target: ForecastPlanTarget;
	month: Month;
	planned: Minor;
	applyToFuture: boolean;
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
