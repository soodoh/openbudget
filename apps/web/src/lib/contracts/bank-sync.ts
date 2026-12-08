import type {
	AccountType,
	BankConnectionStatus,
	BankSyncProviderId,
	BudgetRole,
	Day,
	Minor,
	SyncMode,
} from "./common";

/** Sync frequencies the Owner can choose, in minutes between syncs. */
export const SYNC_INTERVAL_OPTIONS = [180, 360, 720, 1440] as const;
export type SyncIntervalMinutes = (typeof SYNC_INTERVAL_OPTIONS)[number];
export const SYNC_INTERVAL_LABELS: Record<SyncIntervalMinutes, string> = {
	180: "Every 3 hours",
	360: "Every 6 hours",
	720: "Every 12 hours",
	1440: "Once a day",
};
export const DEFAULT_SYNC_INTERVAL_MINUTES: SyncIntervalMinutes = 360;
/** Each connection's fixed random offset is below this many minutes. */
export const SYNC_JITTER_MAX_MINUTES = 30;
/** Minimum time between two Sync Now requests for one Bank Connection. */
export const SYNC_NOW_COOLDOWN_SECONDS = 5 * 60;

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
	/** Minutes between scheduled syncs. */
	syncIntervalMinutes: number;
	/** ISO start of the latest successful sync of every linked account. */
	lastSyncedAt: string | null;
	/** ISO time of the next scheduled sync; null when one is due now. */
	nextSyncAt: string | null;
	/** A sync of this connection is running now. */
	syncing: boolean;
	createdAt: string;
	updatedAt: string;
}

/** One external account mapped 1:1 to an OpenBudget account. */
export interface BankAccountLinkDto {
	id: string;
	bankConnectionId: string;
	accountId: string;
	accountName: string;
	externalAccountId: string;
	syncMode: SyncMode;
	/** Rows dated before this day are never imported. */
	syncStartDate: Day;
	/** The bank's balance on the latest sync, in minor units. */
	lastSyncedBalance: Minor | null;
	/** ISO timestamp of the latest sync that reported the balance. */
	lastSyncedBalanceAt: string | null;
}

export interface BankSyncOverview {
	status: BankSyncStatus;
	permissions: BankSyncPermissions;
	connections: BankConnectionDto[];
	links: BankAccountLinkDto[];
}

/** Where an external account's transactions go. */
export type BankAccountLinkTarget =
	| { kind: "existing"; accountId: string }
	| { kind: "new"; name: string; type: AccountType };

export interface LinkBankAccountInput {
	externalAccountId: string;
	target: BankAccountLinkTarget;
	/**
	 * First day to import. Defaults to the day after the account's latest
	 * transaction, or 90 days of history for an account without any.
	 */
	syncStartDate?: Day;
}

export interface LinkBankAccountsInput {
	links: LinkBankAccountInput[];
}

/** What one sync did: imported row count and the connection's health. */
export interface BankSyncRunDto {
	ok: boolean;
	/** User-facing failure message; never contains credentials. */
	error: string | null;
	importedCount: number;
}

export interface LinkBankAccountsResult {
	links: BankAccountLinkDto[];
	sync: BankSyncRunDto;
}

/**
 * Sync Now answers at once; the sync runs in the background. `started` is
 * false when a sync of the connection was already running.
 */
export interface SyncNowResult {
	connection: BankConnectionDto;
	started: boolean;
}

/** Body of a `429` Sync Now answer, beside its `Retry-After` header. */
export interface SyncNowCooldown {
	error: string;
	retryAfterSeconds: number;
}

export interface UpdateBankConnectionScheduleInput {
	syncIntervalMinutes: SyncIntervalMinutes;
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
