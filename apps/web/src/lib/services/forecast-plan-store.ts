import { and, eq } from "drizzle-orm";
import { forecastPlanEntry } from "@/db/schema";
import type { Minor, Month } from "@/lib/contracts/common";
import {
	type ForecastPlanTarget,
	forecastPlanTargetKey,
} from "@/lib/contracts/forecast";
import { generateId } from "@/lib/id";
import {
	createPlannedResolver,
	type ForecastPlanEntry,
	type ForecastPlannedChange,
	type PlannedResolver,
	planForecastPlannedChange,
} from "@/lib/planning/forecast-plan-series";
import type { DbExecutor } from "./payee-service";

/**
 * The `planTargetColumns` values for `target`: its kind and key, and the
 * owning Category or Category Group that cascades deletes.
 */
export function planTargetColumnValues(target: ForecastPlanTarget) {
	return {
		targetKind: target.kind,
		targetKey: forecastPlanTargetKey(target),
		categoryId: target.kind === "category" ? target.categoryId : null,
		categoryGroupId: target.kind === "category_group" ? target.groupId : null,
	};
}

/**
 * Loads every stored Planned entry of a budget, or of one `target`. Entries are
 * sparse, and a `from` entry before any queried range still decides Planned
 * inside it, so reads never filter by month.
 */
export function loadForecastPlanEntries(
	db: DbExecutor,
	budgetId: string,
	target?: ForecastPlanTarget,
): ForecastPlanEntry[] {
	return db
		.select({
			targetKey: forecastPlanEntry.targetKey,
			entryKind: forecastPlanEntry.entryKind,
			month: forecastPlanEntry.month,
			amount: forecastPlanEntry.amount,
		})
		.from(forecastPlanEntry)
		.where(
			and(
				eq(forecastPlanEntry.budgetId, budgetId),
				target
					? eq(forecastPlanEntry.targetKey, forecastPlanTargetKey(target))
					: undefined,
			),
		)
		.all();
}

/** A stored Planned entry's identity: its row id, target and last change. */
export interface ForecastPlanEntryRef {
	id: string;
	targetKey: string;
	updatedRevision: number;
}

export function loadForecastPlanEntryRefs(
	db: DbExecutor,
	budgetId: string,
): ForecastPlanEntryRef[] {
	return db
		.select({
			id: forecastPlanEntry.id,
			targetKey: forecastPlanEntry.targetKey,
			updatedRevision: forecastPlanEntry.updatedRevision,
		})
		.from(forecastPlanEntry)
		.where(eq(forecastPlanEntry.budgetId, budgetId))
		.all();
}

export function loadPlannedResolver(
	db: DbExecutor,
	budgetId: string,
): PlannedResolver {
	return createPlannedResolver(loadForecastPlanEntries(db, budgetId));
}

/**
 * The outcome of a Planned edit for `target` against its stored entries,
 * without writing. Preview reports it; `applyForecastPlannedChange` writes it.
 */
export function planForecastPlannedEdit(
	db: DbExecutor,
	budgetId: string,
	target: ForecastPlanTarget,
	change: { month: Month; amount: Minor; applyToFuture: boolean },
): ForecastPlannedChange {
	return planForecastPlannedChange(
		loadForecastPlanEntries(db, budgetId, target),
		change,
	);
}

/**
 * Writes a planned change for `target`: deletes the entries it clears, then
 * upserts its month override or effective-from value. Call inside the write
 * transaction; callers own guards and target validation.
 */
export function applyForecastPlannedChange(
	tx: DbExecutor,
	budgetId: string,
	target: ForecastPlanTarget,
	change: ForecastPlannedChange,
): void {
	const targetKey = forecastPlanTargetKey(target);
	for (const entry of change.deletes) {
		tx.delete(forecastPlanEntry)
			.where(
				and(
					eq(forecastPlanEntry.budgetId, budgetId),
					eq(forecastPlanEntry.targetKey, targetKey),
					eq(forecastPlanEntry.entryKind, entry.entryKind),
					eq(forecastPlanEntry.month, entry.month),
				),
			)
			.run();
	}
	const { entryKind, month, amount } = change.upsert;
	tx.insert(forecastPlanEntry)
		.values({
			id: generateId(),
			budgetId,
			...planTargetColumnValues(target),
			entryKind,
			month,
			amount,
		})
		.onConflictDoUpdate({
			target: [
				forecastPlanEntry.budgetId,
				forecastPlanEntry.targetKey,
				forecastPlanEntry.entryKind,
				forecastPlanEntry.month,
			],
			set: { amount, updatedAt: new Date() },
		})
		.run();
}
