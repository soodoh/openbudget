import { getBankSyncStatus } from "@/lib/bank-sync/availability";
import { bankSyncPermissions } from "@/lib/bank-sync/permissions";
import type { BankSyncOverview } from "@/lib/contracts/bank-sync";
import type { BudgetRole } from "@/lib/contracts/common";
import { getVault, type Vault } from "@/lib/crypto/vault";

/** Settings > Bank Sync read model. Never includes credentials or key data. */
export function getBankSyncOverview(
	role: BudgetRole,
	vault: Vault = getVault(),
): BankSyncOverview {
	return {
		status: getBankSyncStatus(vault),
		permissions: bankSyncPermissions(role),
	};
}
