import { getVault } from "@/lib/crypto/vault";
import type { LedgerDb } from "@/lib/services/payee-service";
import { createFxRateService } from "./fx-runtime";
import { PriceRefreshService } from "./price-refresh";

/** The price refresh the instance runs: its own vault keys, and real network and DNS. */
export function createPriceRefreshService(db: LedgerDb): PriceRefreshService {
	return new PriceRefreshService(db, {
		vault: getVault,
		fxRates: createFxRateService(db),
	});
}
