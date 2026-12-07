import { eq } from "drizzle-orm";
import { forecastRolloverMove, forecastRolloverReset } from "@/db/schema";
import type { Minor, Month } from "@/lib/contracts/common";
import type { ForecastPlanTarget } from "@/lib/contracts/forecast";
import { generateId } from "@/lib/id";
import { groupByTargetKey } from "@/lib/planning/forecast-plan-series";
import type { RolloverAdjustments } from "@/lib/planning/forecast-rollover";
import { planTargetColumnValues } from "./forecast-plan-store";
import type { DbExecutor } from "./payee-service";

/**
 * Every Move and Reset Rollover of a budget. Like Planned entries they are
 * sparse and an adjustment before a queried range still decides its carries,
 * so reads never filter by month.
 */
export function loadRolloverAdjustments(
	db: DbExecutor,
	budgetId: string,
): RolloverAdjustments {
	const moves = db
		.select({
			from: forecastRolloverMove.fromTargetKey,
			to: forecastRolloverMove.toTargetKey,
			month: forecastRolloverMove.month,
			amount: forecastRolloverMove.amount,
		})
		.from(forecastRolloverMove)
		.where(eq(forecastRolloverMove.budgetId, budgetId))
		.all();
	const resets = groupByTargetKey(
		db
			.select({
				targetKey: forecastRolloverReset.targetKey,
				month: forecastRolloverReset.month,
				balance: forecastRolloverReset.balance,
			})
			.from(forecastRolloverReset)
			.where(eq(forecastRolloverReset.budgetId, budgetId))
			.all(),
	);
	return { moves, resets };
}

/**
 * Stores one Move Rollover as a single record holding both targets, so its
 * two legs can only apply, or be deleted, together. Callers own guards,
 * validation, and the transaction.
 */
export function writeRolloverMove(
	tx: DbExecutor,
	budgetId: string,
	move: {
		from: ForecastPlanTarget;
		to: ForecastPlanTarget;
		month: Month;
		amount: Minor;
	},
): void {
	const from = planTargetColumnValues(move.from);
	const to = planTargetColumnValues(move.to);
	tx.insert(forecastRolloverMove)
		.values({
			id: generateId(),
			budgetId,
			fromTargetKind: from.targetKind,
			fromTargetKey: from.targetKey,
			fromCategoryId: from.categoryId,
			fromCategoryGroupId: from.categoryGroupId,
			toTargetKind: to.targetKind,
			toTargetKey: to.targetKey,
			toCategoryId: to.categoryId,
			toCategoryGroupId: to.categoryGroupId,
			month: move.month,
			amount: move.amount,
		})
		.run();
}

/**
 * Stores a Reset Rollover for `target`, replacing any earlier Reset of the
 * target in the same month. Callers own guards, validation, and the
 * transaction.
 */
export function writeRolloverReset(
	tx: DbExecutor,
	budgetId: string,
	target: ForecastPlanTarget,
	reset: { month: Month; balance: Minor },
): void {
	tx.insert(forecastRolloverReset)
		.values({
			id: generateId(),
			budgetId,
			...planTargetColumnValues(target),
			...reset,
		})
		.onConflictDoUpdate({
			target: [
				forecastRolloverReset.budgetId,
				forecastRolloverReset.targetKey,
				forecastRolloverReset.month,
			],
			set: { balance: reset.balance },
		})
		.run();
}
