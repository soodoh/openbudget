import { listBankAccountLinks } from "@/lib/bank-sync/account-link-service";
import { getBankSyncStatus } from "@/lib/bank-sync/availability";
import { listBankConnections } from "@/lib/bank-sync/bank-connection-service";
import {
	type BankSyncOverview,
	bankSyncPermissions,
} from "@/lib/contracts/bank-sync";
import type { BudgetRole } from "@/lib/contracts/common";
import { getVault, type Vault } from "@/lib/crypto/vault";
import type { DbExecutor } from "@/lib/services/payee-service";

/** Settings > Bank Sync read model. Never includes credentials or key data. */
export function getBankSyncOverview(
	db: DbExecutor,
	budgetId: string,
	role: BudgetRole,
	vault: Vault = getVault(),
): BankSyncOverview {
	return {
		status: getBankSyncStatus(vault),
		permissions: bankSyncPermissions(role),
		connections: listBankConnections(db, budgetId),
		links: listBankAccountLinks(db, budgetId),
	};
}
