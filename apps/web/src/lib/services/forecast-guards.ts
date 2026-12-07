import { and, eq } from "drizzle-orm";
import { budget, categoryGroup } from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { requireForecastMode } from "./budget-mode-guard";
import {
	type DbExecutor,
	requireWriteRole,
	ServiceError,
} from "./payee-service";

export const FORECAST_PLANNING_MODE_ERROR =
	"Forecast planning is only available in Forecast Mode";

/**
 * The one guard for Forecast planning reads and writes. Writes pass the actor's
 * role (403 unless Owner or Editor); every call 404s on a missing budget and
 * 422s outside Forecast Mode. Call it inside the write transaction. Returns the
 * budget's planning settings so callers need not query them again.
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
	const row = db
		.select({
			id: budget.id,
			timezone: budget.timezone,
			forecastLayout: budget.forecastLayout,
			flexLayoutInitialized: budget.flexLayoutInitialized,
		})
		.from(budget)
		.where(eq(budget.id, budgetId))
		.get();
	if (!row) throw new ServiceError(404, "Budget not found");
	return row;
}

/**
 * Validates that `groupId` is an expense Category Group of the budget, the
 * only kind that can use Group-Level Budgeting: 404 when missing, 422 with
 * `notExpenseMessage` for income and credit card payment groups.
 */
export function requireForecastExpenseGroup(
	db: DbExecutor,
	budgetId: string,
	groupId: string,
	notExpenseMessage: string,
): void {
	const group = db
		.select({ kind: categoryGroup.kind })
		.from(categoryGroup)
		.where(
			and(eq(categoryGroup.id, groupId), eq(categoryGroup.budgetId, budgetId)),
		)
		.get();
	if (!group) throw new ServiceError(404, "Category Group not found");
	if (group.kind !== "expense") throw new ServiceError(422, notExpenseMessage);
}
