import type { DbExecutor } from "@/lib/services/payee-service";
import { getConfig } from "@/server/config";
import { FxRateService } from "./fx-rate-service";

/** The instance's Frankfurter base URL (`OPENBUDGET_FRANKFURTER_BASE_URL`). */
export function instanceFrankfurterBaseUrl(): string {
	return getConfig().frankfurterBaseUrl;
}

/**
 * The FX rate service the services that value Holdings use by default: the
 * instance's Frankfurter base URL from configuration (read only when a rate
 * must be fetched), and real network and DNS. Every instance on one database
 * shares in-flight requests and the retry backoff.
 */
export function createFxRateService(db: DbExecutor): FxRateService {
	return new FxRateService(db, { instanceFrankfurterBaseUrl });
}
