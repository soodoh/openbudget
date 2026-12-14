import type { BankSyncProvider } from "@/lib/bank-sync/types";
import type { BankSyncProviderId } from "@/lib/contracts/common";
import type { SafeFetchDeps } from "@/lib/net/ssrf";
import { ServiceError } from "@/lib/services/payee-service";
import { createPlaidProvider } from "./plaid";
import { createSimpleFinProvider } from "./simplefin";
import { createTellerProvider } from "./teller";

/** Network seams every adapter takes; tests inject both, never globals. */
export type ProviderDeps = SafeFetchDeps;

const FACTORIES: Partial<
	Record<BankSyncProviderId, (deps: ProviderDeps) => BankSyncProvider>
> = {
	simplefin: createSimpleFinProvider,
	teller: createTellerProvider,
	plaid: createPlaidProvider,
};

export function isBankSyncProviderAvailable(id: BankSyncProviderId): boolean {
	return id in FACTORIES;
}

/** The adapter for `id`; 422 for a provider this server does not ship yet. */
export function getBankSyncProvider(
	id: BankSyncProviderId,
	deps: ProviderDeps = {},
): BankSyncProvider {
	const factory = FACTORIES[id];
	if (!factory) {
		throw new ServiceError(422, `Bank Sync provider ${id} is not available`);
	}
	return factory(deps);
}
