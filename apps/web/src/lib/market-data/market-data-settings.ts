import { eq } from "drizzle-orm";
import { budgetMarketDataSetting } from "@/db/schema";
import type { DbExecutor } from "@/lib/services/payee-service";

/**
 * The budget's own Frankfurter server, set by its Owner in
 * `Settings > Market Data`, or null when it uses the instance's.
 */
export function readBudgetFrankfurterBaseUrl(
	db: DbExecutor,
	budgetId: string,
): string | null {
	return (
		db
			.select({ url: budgetMarketDataSetting.frankfurterBaseUrl })
			.from(budgetMarketDataSetting)
			.where(eq(budgetMarketDataSetting.budgetId, budgetId))
			.get()?.url ?? null
	);
}
