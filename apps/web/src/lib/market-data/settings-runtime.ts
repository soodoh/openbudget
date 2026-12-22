import { getVault } from "@/lib/crypto/vault";
import { MarketDataSettingsService } from "@/lib/services/market-data-settings-service";
import type { LedgerDb } from "@/lib/services/payee-service";
import { instanceFrankfurterBaseUrl } from "./fx-runtime";

/** The Market Data settings of the instance's budgets, with its own vault. */
export function createMarketDataSettingsService(
	db: LedgerDb,
): MarketDataSettingsService {
	return new MarketDataSettingsService(db, {
		instanceFrankfurterBaseUrl,
		vault: getVault,
	});
}
