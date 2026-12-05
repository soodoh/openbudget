import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "../../db/schema";
import { budget } from "../../db/schema";

type BudgetSelectDb = Pick<BunSQLiteDatabase<typeof schema>, "select">;

export function requireZeroBasedMode(
	db: BudgetSelectDb,
	budgetId: string,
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
	if (row.mode !== "zero_based") {
		throw createError(options.message, 422);
	}
}
