import { and, eq } from "drizzle-orm";
import { budget, category, categoryGroup } from "@/db/schema";
import type {
	BudgetRole,
	CategoryGroupKind,
	ForecastLayout,
} from "@/lib/contracts/common";
import {
	type ForecastPlanTarget,
	isForecastExpenseGroup,
} from "@/lib/contracts/forecast";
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
	if (!isForecastExpenseGroup(group.kind))
		throw new ServiceError(422, notExpenseMessage);
}

/**
 * Validates that `categoryId` is a Category of the budget whose Category Group
 * kind satisfies `isAllowedKind`: 404 when missing, 422 with
 * `notAllowedMessage` otherwise. Pass a rule from `lib/contracts/forecast.ts`
 * (`isForecastExpenseGroup` for Flex Bucket and Rollover, `canHoldForecastPlanned`
 * for Planned) so Migration Import validation can apply the same one. Import
 * validation applies it to Planned only so far; Flex Bucket and Rollover are #248.
 */
export function requireForecastCategory(
	db: DbExecutor,
	budgetId: string,
	categoryId: string,
	isAllowedKind: (kind: CategoryGroupKind) => boolean,
	notAllowedMessage: string,
): void {
	const row = db
		.select({ kind: categoryGroup.kind })
		.from(category)
		.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
		.where(
			and(eq(category.id, categoryId), eq(categoryGroup.budgetId, budgetId)),
		)
		.get();
	if (!row) throw new ServiceError(404, "Category not found");
	if (!isAllowedKind(row.kind)) throw new ServiceError(422, notAllowedMessage);
}

/**
 * The Flex Budget is only planned in Flex Layout: 422 with `message` for a
 * Flex Budget target while the budget is in Category Layout.
 */
export function requireFlexBudgetInFlexLayout(
	target: ForecastPlanTarget,
	layout: ForecastLayout,
	message: string,
): void {
	if (target.kind === "flex_budget" && layout !== "flex") {
		throw new ServiceError(422, message);
	}
}

/**
 * Validates that a Category or Category Group target is in the budget's
 * loaded structure (404 otherwise). The Flex Budget always exists.
 */
export function requireForecastTargetInStructure(
	structure: {
		groups: readonly { id: string }[];
		categories: readonly { id: string }[];
	},
	target: ForecastPlanTarget,
): void {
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
}
