import type { DbExecutor } from "@/lib/services/payee-service";
import { getConfig } from "@/server/config";
import { FxRateService } from "./fx-rate-service";

/**
 * The FX rate service API routes use: the instance's Frankfurter base URL
 * from configuration, and real network and DNS. Routes call
 * `refreshBudgetRates` before valuing Holdings so foreign-currency rates are
 * cached for today.
 */
export function createFxRateService(db: DbExecutor): FxRateService {
	return new FxRateService(db, {
		instanceFrankfurterBaseUrl: () => getConfig().frankfurterBaseUrl,
	});
}
