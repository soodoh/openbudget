import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type { BudgetMode } from "@/lib/contracts/common";
import type * as schema from "../../db/schema";
import { budget } from "../../db/schema";

type BudgetSelectDb = Pick<BunSQLiteDatabase<typeof schema>, "select">;

/**
 * Throws 404 when the Budget is missing, and 422 with `refusal(mode)` when that
 * returns a message (a contracts `*ModeRefusal` predicate), so a service and
 * Migration Import share both the rule and the lookup.
 */
export function requireModeAllows(
	db: BudgetSelectDb,
	budgetId: string,
	refusal: (mode: BudgetMode) => string | null,
	options: {
		createError?: (message: string, status: 404 | 422) => unknown;
	} = {},
): void {
	const createError =
		options.createError ??
		((error: string, status: 404 | 422) =>
			Response.json({ error }, { status }));
	const row = db
		.select({ mode: budget.mode })
		.from(budget)
		.where(eq(budget.id, budgetId))
		.get();
	if (!row) {
		throw createError("Budget not found", 404);
	}
	const message = refusal(row.mode);
	if (message !== null) {
		throw createError(message, 422);
	}
}

function requireBudgetMode(
	db: BudgetSelectDb,
	budgetId: string,
	expectedMode: BudgetMode,
	options: {
		message: string;
		createError?: (message: string, status: 404 | 422) => unknown;
	},
): void {
	requireModeAllows(
		db,
		budgetId,
		(mode) => (mode === expectedMode ? null : options.message),
		options,
	);
}

export function requireZeroBasedMode(
	db: BudgetSelectDb,
	budgetId: string,
	options: {
		message: string;
		createError?: (message: string, status: 404 | 422) => unknown;
	},
): void {
	requireBudgetMode(db, budgetId, "zero_based", options);
}

export function requireForecastMode(
	db: BudgetSelectDb,
	budgetId: string,
	options: {
		message: string;
		createError?: (message: string, status: 404 | 422) => unknown;
	},
): void {
	requireBudgetMode(db, budgetId, "forecast", options);
}
