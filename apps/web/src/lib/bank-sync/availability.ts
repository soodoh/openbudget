import type { BankSyncStatus } from "@/lib/contracts/bank-sync";
import { getVault, type Vault } from "@/lib/crypto/vault";
import { ServiceError } from "@/lib/services/payee-service";

/** Whether Bank Sync can run, with a setup message when it cannot. */
export function getBankSyncStatus(vault: Vault = getVault()): BankSyncStatus {
	return vault.status;
}

/**
 * Guard for every Bank Sync action. Returns the usable vault, or throws a
 * 503 whose body reports `status: "disabled"` and the reason, so callers get a
 * clean disabled response instead of a crash.
 */
export function requireBankSyncEnabled(vault: Vault = getVault()): Vault {
	const { status } = vault;
	if (!status.enabled) {
		throw new ServiceError(503, status.message, {
			status: "disabled",
			reason: status.reason,
		});
	}
	return vault;
}
