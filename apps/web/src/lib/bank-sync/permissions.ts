import { bankSyncPermissions } from "@/lib/contracts/bank-sync";
import type { BudgetRole } from "@/lib/contracts/common";
import { ServiceError } from "@/lib/services/payee-service";

/** Throws 403 unless the actor may add, configure, reconnect or unlink. */
export function requireBankSyncOwner(role: BudgetRole): void {
	if (!bankSyncPermissions(role).canConfigure) {
		throw new ServiceError(
			403,
			"Only the budget Owner can configure Bank Connections",
		);
	}
}

/** Throws 403 unless the actor may trigger a manual sync. */
export function requireBankSyncRunner(role: BudgetRole): void {
	if (!bankSyncPermissions(role).canSync) {
		throw new ServiceError(403, "Viewers cannot sync Bank Connections");
	}
}
