import { eq } from "drizzle-orm";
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
	type PlannedResolver,
} from "@/lib/planning/forecast-plan-series";
import type { DbExecutor } from "./payee-service";

/**
 * Loads every stored Planned entry of a budget. Entries are sparse, and a
 * `from` entry before any queried range still decides Planned inside it, so
 * reads never filter by month.
 */
export function loadForecastPlanEntries(
	db: DbExecutor,
	budgetId: string,
): ForecastPlanEntry[] {
	return db
		.select({
			targetKey: forecastPlanEntry.targetKey,
			entryKind: forecastPlanEntry.entryKind,
			month: forecastPlanEntry.month,
			amount: forecastPlanEntry.amount,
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
 * Sets a single-month Planned override for `target`. Other months are not
 * touched. Callers own guards and target validation.
 */
export function setForecastMonthPlan(
	tx: DbExecutor,
	budgetId: string,
	target: ForecastPlanTarget,
	month: Month,
	amount: Minor,
): void {
	tx.insert(forecastPlanEntry)
		.values({
			id: generateId(),
			budgetId,
			targetKind: target.kind,
			targetKey: forecastPlanTargetKey(target),
			categoryId: target.kind === "category" ? target.categoryId : null,
			categoryGroupId: target.kind === "category_group" ? target.groupId : null,
			entryKind: "month",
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
