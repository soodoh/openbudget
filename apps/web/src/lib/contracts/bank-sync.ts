import type {
	AccountType,
	BankConnectionStatus,
	BankSyncProviderId,
	BudgetRole,
	Day,
	Minor,
	PlaidEnvironment,
	ReviewStatus,
	SyncMode,
	TellerEnvironment,
} from "./common";
import {
	FIXED_SYNC_MODE_DESCRIPTION,
	HOLDINGS_SYNC_DESCRIPTION,
	isInvestmentAccountType,
	isOffBudgetOnlyAccountType,
	SYNC_MODE_DESCRIPTIONS,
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

/** Teller Connect product scopes requested during enrollment and repair. */
export const TELLER_CONNECT_PRODUCTS = ["balance", "transactions"] as const;
export type TellerConnectProduct = (typeof TELLER_CONNECT_PRODUCTS)[number];

const TELLER_PEM_CERT_RE =
	/-----BEGIN CERTIFICATE-----[\s\S]*[A-Za-z0-9+/=][\s\S]*-----END CERTIFICATE-----/;
const TELLER_PEM_PRIVATE_KEY_RE =
	/-----BEGIN (?:RSA |EC )?PRIVATE KEY-----[\s\S]*[A-Za-z0-9+/=][\s\S]*-----END (?:RSA |EC )?PRIVATE KEY-----/;
const TELLER_ENCRYPTED_PEM_KEY_RE =
	/-----BEGIN ENCRYPTED PRIVATE KEY-----|Proc-Type:\s*4,\s*ENCRYPTED/i;

/**
 * Client- and server-safe PEM format check for Teller mTLS credentials.
 * Returns a user-facing refusal message, or `null` when both PEM blocks are
 * structurally valid and unencrypted.
 */
export function tellerPemPairRefusal(
	certificate: string,
	privateKey: string,
): string | null {
	if (!TELLER_PEM_CERT_RE.test(certificate)) {
		return "Invalid Teller client certificate. Paste or upload a PEM certificate containing BEGIN CERTIFICATE and END CERTIFICATE.";
	}
	if (TELLER_ENCRYPTED_PEM_KEY_RE.test(privateKey)) {
		return "Passphrase-encrypted Teller private keys are not supported. Upload an unencrypted PEM private key from your Teller Dashboard.";
	}
	if (!TELLER_PEM_PRIVATE_KEY_RE.test(privateKey)) {
		return "Invalid Teller private key. Paste or upload a PEM private key containing BEGIN PRIVATE KEY and END PRIVATE KEY.";
	}
	return null;
}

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
	/** Decides the Sync Modes on offer: Balance Only is for Tracking Accounts. */
	accountType: AccountType;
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
	/**
	 * Budget Accounts always sync `transactions_and_balance`; Tracking
	 * Accounts default to `balance_only`.
	 */
	syncMode?: SyncMode;
}

export interface LinkBankAccountsInput {
	links: LinkBankAccountInput[];
}

/** Owner only: change a link's Sync Mode later. */
export interface UpdateBankAccountLinkInput {
	syncMode: SyncMode;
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
	/** New provider setup payload; omitted when Plaid Link Update Mode re-authed in place. */
	setupToken?: string;
}

export interface CreatePlaidLinkTokenInput {
	clientId: string;
	secret: string;
	environment: PlaidEnvironment;
}

export interface PlaidLinkTokenDto {
	linkToken: string;
	expiration: string;
}

/**
 * Non-secret widget parameters for repairing an existing connection in Update
 * Mode. Never carries private keys, secrets, or access tokens.
 */
export type ReconnectSessionDto =
	| {
			provider: "plaid";
			environment: PlaidEnvironment;
			linkToken: string;
			expiration: string;
	  }
	| {
			provider: "teller";
			applicationId: string | null;
			environment: TellerEnvironment;
			enrollmentId: string;
	  };

/**
 * The Sync Modes an account may use, default first: Budget Accounts always
 * sync `Transactions + Balance`; Tracking Accounts default to `Balance Only`.
 */
export function allowedSyncModes(type: AccountType): readonly SyncMode[] {
	return isOffBudgetOnlyAccountType(type)
		? ["balance_only", "transactions_and_balance"]
		: ["transactions_and_balance"];
}

/** What `mode` does for an account of `type`, for the Sync Mode picker. */
export function syncModeDescription(mode: SyncMode, type: AccountType): string {
	if (allowedSyncModes(type).length === 1) return FIXED_SYNC_MODE_DESCRIPTION;
	const description = SYNC_MODE_DESCRIPTIONS[mode];
	return mode === "balance_only" && isInvestmentAccountType(type)
		? `${description} ${HOLDINGS_SYNC_DESCRIPTION}`
		: description;
}

/** True for Sync Modes that import transactions (all but Balance Only). */
export function importsTransactions(mode: SyncMode): boolean {
	return mode !== "balance_only";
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
		/** Absent on matches made before it was recorded. */
		reviewerId?: string | null;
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

/**
 * A Pending Transaction as the Register's Pending section shows it. Not a
 * ledger row: it changes no balance until it posts or the user clicks Enter
 * Now.
 */
export interface PendingTransactionDto {
	id: string;
	accountId: string;
	accountName: string;
	date: Day;
	/** Minor units; negative is an outflow. */
	amount: Minor;
	originalStatement: string | null;
	payeeName: string | null;
	/** ISO timestamp of the first sync that reported it. */
	firstSeenAt: string;
	/** ISO timestamp it is removed at unless the bank reports it again. */
	expiresAt: string;
}
