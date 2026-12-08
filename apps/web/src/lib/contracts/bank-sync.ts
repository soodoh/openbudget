import type { BudgetRole } from "./common";

/** Why Bank Sync is off: the encryption key is unset or unusable. */
export type BankSyncDisabledReason = "missing_key" | "invalid_key";

export type BankSyncStatus =
	| { enabled: true }
	| { enabled: false; reason: BankSyncDisabledReason; message: string };

/** What the signed-in member may do with this Budget's Bank Connections. */
export interface BankSyncPermissions {
	/** Owner only: connect, configure, reconnect, unlink, map accounts. */
	canConfigure: boolean;
	/** Owner and Editor: trigger a manual sync. */
	canSync: boolean;
}

export interface BankSyncOverview {
	status: BankSyncStatus;
	permissions: BankSyncPermissions;
}

/**
 * Bank Sync RBAC: only Owner configures Bank Connections; Editor can view
 * status and trigger manual syncs; Viewer is read-only.
 */
export function bankSyncPermissions(role: BudgetRole): BankSyncPermissions {
	return {
		canConfigure: role === "owner",
		canSync: role === "owner" || role === "editor",
	};
}
