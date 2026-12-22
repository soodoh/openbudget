import {
	type BankSyncOverview,
	bankSyncPermissions,
} from "@/lib/contracts/bank-sync";
import type { BudgetRole } from "@/lib/contracts/common";

export const BANK_SYNC_URL = "/api/budgets/b1/bank-sync";

/** Budget `b1`'s Bank Sync overview, with no Bank Connection. */
export function bankSyncOverview(
	role: BudgetRole = "owner",
	overrides: Partial<BankSyncOverview> = {},
): BankSyncOverview {
	return {
		status: { enabled: true },
		permissions: bankSyncPermissions(role),
		connections: [],
		links: [],
		...overrides,
	};
}
