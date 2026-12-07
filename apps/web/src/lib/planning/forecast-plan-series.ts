import type {
	ForecastPlanEntryKind,
	Minor,
	Month,
} from "@/lib/contracts/common";
import {
	type ForecastPlanTarget,
	forecastPlanTargetKey,
} from "@/lib/contracts/forecast";

/** One stored Planned entry for a target (see `forecast_plan_entry`). */
export interface ForecastPlanEntry {
	targetKey: string;
	entryKind: ForecastPlanEntryKind;
	month: Month;
	amount: Minor;
}

export type PlannedResolver = (
	target: ForecastPlanTarget,
	month: Month,
) => Minor;

/**
 * Planned for one target in `month`: its `month` override, else its latest
 * `from` entry at or before `month`, else 0. `entries` must belong to a single
 * target.
 */
export function resolvePlanned(
	entries: readonly ForecastPlanEntry[],
	month: Month,
): Minor {
	let latestFrom: ForecastPlanEntry | undefined;
	for (const entry of entries) {
		if (entry.entryKind === "month") {
			if (entry.month === month) return entry.amount;
			continue;
		}
		if (
			entry.month <= month &&
			(!latestFrom || entry.month > latestFrom.month)
		) {
			latestFrom = entry;
		}
	}
	return latestFrom?.amount ?? 0;
}

/** Groups a budget's sparse plan entries into a per-target Planned lookup. */
export function createPlannedResolver(
	entries: readonly ForecastPlanEntry[],
): PlannedResolver {
	const byTarget = new Map<string, ForecastPlanEntry[]>();
	for (const entry of entries) {
		const list = byTarget.get(entry.targetKey);
		if (list) list.push(entry);
		else byTarget.set(entry.targetKey, [entry]);
	}
	return (target, month) =>
		resolvePlanned(byTarget.get(forecastPlanTargetKey(target)) ?? [], month);
}
