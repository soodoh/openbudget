import type {
	AccountType,
	BankConnectionStatus,
	BankSyncProviderId,
	BudgetRole,
	Day,
	Minor,
	ReviewStatus,
	SyncMode,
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
	/** Provider changes sync refused to apply, shown on the health card. */
	warnings: SyncWarning[];
}

/**
 * A provider update or removal that targeted a reconciled row. Sync leaves
 * the row as it is and records this on the account's link instead. One
 * warning per row and kind; a repeat replaces the earlier one.
 */
export type SyncWarning =
	| (ReconciledRowWarning & {
			kind: "reconciled_changed";
			/** What the provider reports now. */
			providerDate: Day;
			providerAmount: Minor;
	  })
	| (ReconciledRowWarning & { kind: "reconciled_removed" });

interface ReconciledRowWarning {
	transactionId: string;
	externalTransactionId: string;
	/** The row as the ledger keeps it. */
	date: Day;
	amount: Minor;
	/** ISO timestamp of the sync that recorded it. */
	at: string;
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

export interface SyncNowResult {
	connection: BankConnectionDto;
	sync: BankSyncRunDto;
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

/**
 * Stored on a matched row (`transaction.matchedPreviousSnapshot`) so Unmatch
 * can put the user's entry back and recreate the import as its own row.
 * Server-only: never sent to clients.
 */
export interface TransactionMatchSnapshot {
	/** The entry's fields as they were before the match overwrote them. */
	previous: {
		cleared: boolean;
		originalStatement: string | null;
		reviewStatus: ReviewStatus;
	};
	/** The posted row the entry adopted. */
	imported: {
		externalTransactionId: string;
		date: Day;
		amount: Minor;
		originalStatement: string | null;
		payeeName: string | null;
		memo: string | null;
	};
}

/**
 * Stored on each side of an auto-paired transfer
 * (`transaction.transferPairSnapshot`) so Unlink can restore what pairing
 * cleared. Server-only: never sent to clients.
 */
export interface TransferPairSnapshot {
	categoryId: string | null;
}

export interface UnlinkTransferResult {
	/** The row Unlink was asked for, then its former counterpart. */
	transactionIds: [string, string];
}

export interface UnmatchTransactionResult {
	/** The user's entry, restored to its state before the match. */
	restoredId: string;
	/** The import, now its own cleared Needs Review row. */
	importedId: string;
}
