import type {
	BankConnectionStatus,
	BankSyncProviderId,
	BudgetRole,
	Day,
	Minor,
} from "./common";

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

/** A provider-reported problem (SimpleFIN `errlist`), shown on the health card. */
export interface ProviderErrorMessage {
	code: string;
	message: string;
	externalAccountId?: string;
}

/** An account the provider last reported for a Bank Connection. */
export interface BankExternalAccount {
	externalAccountId: string;
	name: string;
	institution: string | null;
	currency: string;
	/** Minor units in `currency`. */
	balance: Minor;
	balanceDate: Day;
}

/**
 * A Bank Connection as clients see it. Never carries credentials or the
 * provider's opaque sync state.
 */
export interface BankConnectionDto {
	id: string;
	provider: BankSyncProviderId;
	displayName: string;
	status: BankConnectionStatus;
	lastError: string | null;
	externalAccounts: BankExternalAccount[];
	providerErrors: ProviderErrorMessage[];
	createdAt: string;
	updatedAt: string;
}

export interface BankSyncOverview {
	status: BankSyncStatus;
	permissions: BankSyncPermissions;
	connections: BankConnectionDto[];
}

export interface ConnectBankInput {
	provider: BankSyncProviderId;
	setupToken: string;
}

export interface ReconnectBankInput {
	setupToken: string;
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
