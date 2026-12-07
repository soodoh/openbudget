import type { BudgetRole } from "@/lib/contracts/common";
import { requireForecastMode } from "./budget-mode-guard";
import {
	type DbExecutor,
	requireBudget,
	requireWriteRole,
	ServiceError,
} from "./payee-service";

export const FORECAST_PLANNING_MODE_ERROR =
	"Forecast planning is only available in Forecast Mode";

/**
 * The one guard for Forecast planning reads and writes. Writes pass the actor's
 * role (403 unless Owner or Editor); every call 404s on a missing budget and
 * 422s outside Forecast Mode. Call it inside the write transaction. Returns the
 * budget row so callers need not query it again.
 */
export function requireForecastPlanning(
	db: DbExecutor,
	budgetId: string,
	access: { read: true } | { writeAs: BudgetRole },
) {
	if ("writeAs" in access) requireWriteRole(access.writeAs);
	requireForecastMode(db, budgetId, {
		message: FORECAST_PLANNING_MODE_ERROR,
		createError: (message, status) => new ServiceError(status, message),
	});
	return requireBudget(db, budgetId);
}
