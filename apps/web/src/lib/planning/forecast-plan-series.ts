import type {
	ForecastPlanEntryKind,
	Minor,
	Month,
} from "@/lib/contracts/common";
import {
	type ForecastOverwrittenMonths,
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

/** Groups stored per-target records (plan entries, Resets) by `targetKey`. */
export function groupByTargetKey<T extends { targetKey: string }>(
	items: Iterable<T>,
): Map<string, T[]> {
	const byTarget = new Map<string, T[]>();
	for (const item of items) {
		const list = byTarget.get(item.targetKey);
		if (list) list.push(item);
		else byTarget.set(item.targetKey, [item]);
	}
	return byTarget;
}

/** Groups a budget's sparse plan entries into a per-target Planned lookup. */
export function createPlannedResolver(
	entries: readonly ForecastPlanEntry[],
): PlannedResolver {
	const byTarget = groupByTargetKey(entries);
	return (target, month) =>
		resolvePlanned(byTarget.get(forecastPlanTargetKey(target)) ?? [], month);
}

/**
 * The outcome of a Planned edit over one target's stored entries. Preview
 * reports `overwrittenMonths`; apply deletes `deletes` and upserts `upsert`, so
 * the preview never shows a change that apply won't write.
 */
export interface ForecastPlannedChange {
	overwrittenMonths: ForecastOverwrittenMonths;
	deletes: { entryKind: ForecastPlanEntryKind; month: Month }[];
	upsert: { entryKind: ForecastPlanEntryKind; month: Month; amount: Minor };
}

/**
 * A single-month edit upserts an override at `month` and touches nothing else.
 * Applying to future months upserts an effective-from value at `month` and
 * clears the override at `month` plus every later override and effective-from
 * value, so every later month, in any year, reads the new value. Only the later
 * entries count as overwritten; `entries` must belong to a single target.
 */
export function planForecastPlannedChange(
	entries: readonly ForecastPlanEntry[],
	change: { month: Month; amount: Minor; applyToFuture: boolean },
): ForecastPlannedChange {
	const { month, amount } = change;
	if (!change.applyToFuture) {
		return {
			overwrittenMonths: { count: 0, months: [] },
			deletes: [],
			upsert: { entryKind: "month", month, amount },
		};
	}
	const cleared = entries
		.filter(
			(entry) =>
				entry.month > month ||
				(entry.month === month && entry.entryKind === "month"),
		)
		.sort((a, b) => a.month.localeCompare(b.month));
	const months = cleared
		.filter((entry) => entry.month > month)
		.map((entry) => ({
			month: entry.month,
			onward: entry.entryKind === "from",
		}));
	return {
		overwrittenMonths: { count: months.length, months },
		deletes: cleared.map((entry) => ({
			entryKind: entry.entryKind,
			month: entry.month,
		})),
		upsert: { entryKind: "from", month, amount },
	};
}
