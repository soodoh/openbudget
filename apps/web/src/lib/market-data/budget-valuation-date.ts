import { eq } from "drizzle-orm";
import { budget } from "@/db/schema";
import { getTodayInTimezone } from "@/lib/planning/occurrences";
import type { DbExecutor } from "@/lib/services/payee-service";

/** The valuation date for a budget: today in its timezone. */
export function budgetValuationDate(
	db: DbExecutor,
	budgetId: string,
	now: Date,
): string {
	const row = db
		.select({ timezone: budget.timezone })
		.from(budget)
		.where(eq(budget.id, budgetId))
		.get();
	try {
		return getTodayInTimezone(row?.timezone ?? "UTC", now);
	} catch {
		return getTodayInTimezone("UTC", now);
	}
}
