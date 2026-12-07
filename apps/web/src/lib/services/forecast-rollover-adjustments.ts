import type { BudgetRole, ForecastLayout, Month } from "@/lib/contracts/common";
import {
	type ForecastPlanTarget,
	forecastPlanTargetKey,
	type MoveRolloverInput,
	type MoveRolloverResult,
	type ResetRolloverInput,
	type ResetRolloverResult,
} from "@/lib/contracts/forecast";
import { buildForecastRows } from "@/lib/planning/forecast-month-engine";
import { isRolloverActive } from "@/lib/planning/forecast-rollover";
import { requireForecastPlanning } from "./forecast-guards";
import { loadForecastStructure } from "./forecast-planning-service";
import {
	loadRolloverSettings,
	writeRolloverAdjustment,
} from "./forecast-rollover-settings";
import type { LedgerQueryDb } from "./ledger-line-items";
import { type DbExecutor, ServiceError } from "./payee-service";

/**
 * Forecast Mode Move Rollover and Reset Rollover. Adjustments change
 * Remaining and later carries only: never the ledger, Actual, or Left to
 * Budget.
 */
export class ForecastRolloverAdjustmentService {
	constructor(private readonly db: LedgerQueryDb) {}

	/**
	 * Moves a signed amount in `month` from one Rollover target's Remaining
	 * to another's. Both need Rollover active in that month (422 otherwise,
	 * and nothing is written).
	 */
	moveRollover(
		budgetId: string,
		input: MoveRolloverInput,
		actorRole: BudgetRole,
	): MoveRolloverResult {
		return this.db.transaction((tx) => {
			const { forecastLayout } = requireForecastPlanning(tx, budgetId, {
				writeAs: actorRole,
			});
			const { from, to, month, amount } = input;
			if (forecastPlanTargetKey(from) === forecastPlanTargetKey(to)) {
				throw new ServiceError(
					422,
					"Move Rollover needs two different targets",
				);
			}
			const requireActive = activeRolloverCheck(tx, budgetId, forecastLayout);
			requireActive(from, month);
			requireActive(to, month);
			writeRolloverAdjustment(tx, budgetId, from, {
				kind: "move",
				month,
				amount: -amount,
			});
			writeRolloverAdjustment(tx, budgetId, to, {
				kind: "move",
				month,
				amount,
			});
			return { from, to, month, amount };
		});
	}

	/**
	 * From `month`, sets the target's prior Rollover to a signed balance
	 * (0 to clear it) whatever the previous month left, replacing any earlier
	 * Reset in that month. Rollover must be active then (422 otherwise).
	 */
	resetRollover(
		budgetId: string,
		input: ResetRolloverInput,
		actorRole: BudgetRole,
	): ResetRolloverResult {
		return this.db.transaction((tx) => {
			const { forecastLayout } = requireForecastPlanning(tx, budgetId, {
				writeAs: actorRole,
			});
			const { target, month, balance } = input;
			activeRolloverCheck(tx, budgetId, forecastLayout)(target, month);
			writeRolloverAdjustment(tx, budgetId, target, {
				kind: "reset",
				month,
				balance,
			});
			return { target, month, balance };
		});
	}
}

/**
 * A check that a target's Rollover applies in a month, the way the month
 * engine applies it: the target is a row of the active Forecast Layout and
 * its Rollover is active then. 404 for a Category or Category Group not in
 * the budget; 422 otherwise.
 */
function activeRolloverCheck(
	tx: DbExecutor,
	budgetId: string,
	layout: ForecastLayout,
): (target: ForecastPlanTarget, month: Month) => void {
	const structure = loadForecastStructure(tx, budgetId);
	const rowKeys = new Set(
		buildForecastRows(layout, structure.groups, structure.categories).map(
			(row) => forecastPlanTargetKey(row.target),
		),
	);
	const settings = loadRolloverSettings(tx, budgetId);
	return (target, month) => {
		if (
			target.kind === "category" &&
			!structure.categories.some((cat) => cat.id === target.categoryId)
		) {
			throw new ServiceError(404, "Category not found");
		}
		if (
			target.kind === "category_group" &&
			!structure.groups.some((group) => group.id === target.groupId)
		) {
			throw new ServiceError(404, "Category Group not found");
		}
		const key = forecastPlanTargetKey(target);
		const targetSettings = settings.get(key);
		if (
			!rowKeys.has(key) ||
			!targetSettings ||
			!isRolloverActive(targetSettings, month)
		) {
			throw new ServiceError(
				422,
				`Rollover is not active for this target in ${month}`,
			);
		}
	};
}
