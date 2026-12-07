import {
	addMonths,
	type ForecastQuickFillSource,
	type Minor,
	type Month,
} from "@/lib/contracts/common";
import {
	type ForecastMonthSummary,
	type ForecastQuickFillRow,
	forecastPlanTargetKey,
} from "@/lib/contracts/forecast";
import type { ForecastRowTarget } from "./forecast-month-engine";
import {
	type ForecastPlanEntry,
	type ForecastPlannedChange,
	planForecastPlannedChange,
} from "./forecast-plan-series";

/** How many months before the target month the average Actual covers. */
export const QUICK_FILL_AVERAGE_MONTHS = 3;

export interface ForecastQuickFillInputs {
	month: Month;
	source: ForecastQuickFillSource;
	applyToFuture: boolean;
	/** The planned rows to fill. */
	rows: readonly ForecastRowTarget[];
	/**
	 * Month-engine results in the active layout covering the
	 * `QUICK_FILL_AVERAGE_MONTHS` months before `month`, and `month` itself.
	 */
	summaries: readonly ForecastMonthSummary[];
	/** Net signed Scheduled Transaction amount per Category in `month`. */
	scheduledNet: ReadonlyMap<string, Minor>;
	/** Every stored Planned entry of the budget. */
	entries: readonly ForecastPlanEntry[];
}

export interface ForecastQuickFillPlan {
	rows: { row: ForecastQuickFillRow; change: ForecastPlannedChange }[];
}

/**
 * The outcome of a Quick-Fill: each row's proposed Planned from `source`, and
 * the Planned change (with its overwrite preview) that saving it makes.
 * Preview reports it; apply writes every row's change, so the preview never
 * shows a value that apply won't save. Planned is never negative, so a net
 * refund or net scheduled inflow on an expense row fills 0.
 */
export function planForecastQuickFill(
	input: ForecastQuickFillInputs,
): ForecastQuickFillPlan {
	const values = new Map<string, { planned: Minor; actual: Minor }>();
	const key = (month: Month, targetKey: string) => `${month}|${targetKey}`;
	for (const summary of input.summaries) {
		for (const row of [...summary.rows, ...summary.hiddenActiveCategories]) {
			values.set(key(summary.month, forecastPlanTargetKey(row.target)), row);
		}
	}
	const value = (targetKey: string, month: Month) =>
		values.get(key(month, targetKey)) ?? { planned: 0, actual: 0 };

	const lastMonth = addMonths(input.month, -1);
	const fillFor = (row: ForecastRowTarget, targetKey: string): Minor => {
		switch (input.source) {
			case "last_month_planned":
				return value(targetKey, lastMonth).planned;
			case "last_month_actual":
				return value(targetKey, lastMonth).actual;
			case "three_month_average_actual": {
				let total = 0;
				for (let back = 1; back <= QUICK_FILL_AVERAGE_MONTHS; back++) {
					total += value(targetKey, addMonths(input.month, -back)).actual;
				}
				return Math.round(total / QUICK_FILL_AVERAGE_MONTHS);
			}
			case "scheduled_transactions": {
				const net = row.actualCategoryIds.reduce(
					(sum, id) => sum + (input.scheduledNet.get(id) ?? 0),
					0,
				);
				return row.groupKind === "income" ? net : -net;
			}
		}
	};

	const entriesByTarget = new Map<string, ForecastPlanEntry[]>();
	for (const entry of input.entries) {
		const list = entriesByTarget.get(entry.targetKey);
		if (list) list.push(entry);
		else entriesByTarget.set(entry.targetKey, [entry]);
	}

	return {
		rows: input.rows.map((row) => {
			const targetKey = forecastPlanTargetKey(row.target);
			const planned = Math.max(0, fillFor(row, targetKey));
			const change = planForecastPlannedChange(
				entriesByTarget.get(targetKey) ?? [],
				{
					month: input.month,
					amount: planned,
					applyToFuture: input.applyToFuture,
				},
			);
			return {
				row: {
					target: row.target,
					name: row.name,
					currentPlanned: value(targetKey, input.month).planned,
					planned,
					overwrittenMonths: change.overwrittenMonths,
				},
				change,
			};
		}),
	};
}
