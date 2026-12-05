import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type { BudgetMode } from "@/lib/contracts/common";
import type * as schema from "../../db/schema";
import { budget } from "../../db/schema";

type BudgetSelectDb = Pick<BunSQLiteDatabase<typeof schema>, "select">;

function requireBudgetMode(
	db: BudgetSelectDb,
	budgetId: string,
	expectedMode: BudgetMode,
	options: {
		message: string;
		createError?: (message: string, status: 404 | 422) => unknown;
	},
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
	if (row.mode !== expectedMode) {
		throw createError(options.message, 422);
	}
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
