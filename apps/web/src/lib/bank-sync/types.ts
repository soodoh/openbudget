/**
 * The pluggable Bank Sync provider contract (ADR-0004). One adapter per
 * provider; the sync pipeline sees only these shapes.
 *
 * Providers poll; there is no inbound webhook. Date-window providers
 * (SimpleFIN, Teller) read `window`; cursor providers (Plaid) read and return
 * an opaque `syncState`, which the Bank Connection stores verbatim and hands
 * back on the next fetch.
 */
import type {
	ProviderErrorMessage,
	ReconnectSessionDto,
} from "@/lib/contracts/bank-sync";
import type {
	BankSyncProviderId,
	Day,
	InvestmentAssetClass,
	Minor,
} from "@/lib/contracts/common";

export type { ProviderErrorMessage };

/** An account the provider reports for a Bank Connection. */
export interface ProviderAccount {
	externalAccountId: string;
	name: string;
	/** Institution name, when the provider reports one. */
	institution: string | null;
	/** ISO 4217 code, or the provider's identifier for custom currencies. */
	currency: string;
	/** Minor units in `currency`; negative for debts. */
	balance: Minor;
	availableBalance: Minor | null;
	balanceDate: Day;
}

/** A provider transaction. Amount sign: negative outflow, positive inflow. */
export interface ProviderTransaction {
	externalTransactionId: string;
	externalAccountId: string;
	/** Posted date, or the transaction date for a pending row (UTC). */
	date: Day;
	amount: Minor;
	/** The bank's raw description, stored as the Original Statement. */
	originalStatement: string | null;
	payeeName: string | null;
	memo: string | null;
	pending: boolean;
	/** Provider id of the pending row this posting replaces (Plaid `pending_transaction_id`). */
	pendingExternalTransactionId?: string | null;
	/** Set by cursor providers on an update to an already-reported row (`modified`). */
	modified?: boolean;
}

/** The provider account with `externalAccountId`, if it was reported. */
export function findExternalAccount<T extends { externalAccountId: string }>(
	accounts: readonly T[],
	externalAccountId: string,
): T | undefined {
	return accounts.find(
		(account) => account.externalAccountId === externalAccountId,
	);
}

export interface FetchRequest {
	/** Plaintext credentials, opened from the vault just for this call. */
	credentials: string;
	/** The opaque state the last fetch returned, or null on the first fetch. */
	syncState: unknown;
	/** Inclusive dates; at most `maxWindowDays` long when the provider sets it. */
	window?: { start: Day; end: Day };
	/** Limits account and balance reporting to these external accounts (omit for all connection accounts). */
	externalAccountIds?: string[];
	/** Limits transaction fetching and per-account cursors to these external accounts (defaults to `externalAccountIds`). */
	transactionAccountIds?: string[];
	/** Skip transactions and report accounts and balances only. */
	balancesOnly?: boolean;
}

export interface FetchResult {
	accounts: ProviderAccount[];
	transactions: ProviderTransaction[];
	/** Transactions the provider says were removed (cursor providers only). */
	removedExternalTransactionIds?: string[];
	/** Stored on the Bank Connection and passed to the next fetch. */
	nextSyncState: unknown;
	providerErrors: ProviderErrorMessage[];
}

/** One investment position the provider reports. */
export interface ProviderHolding {
	/** Stable across syncs and unique within the account. */
	externalHoldingId: string;
	externalAccountId: string;
	symbol: string | null;
	name: string;
	assetClass: InvestmentAssetClass;
	/** Exact plain decimal string; negative for a short position. */
	quantity: string;
	/** Per unit, in `quoteCurrency` minor units; null when not reported. */
	averageCostBasis: Minor | null;
	/** ISO 4217 code, or the provider's identifier for custom currencies. */
	quoteCurrency: string;
	/** The institution's exact unit price, in major units of `quoteCurrency`. */
	institutionPrice?: string | null;
	/** The day `institutionPrice` is from, when the provider says. */
	institutionPriceAsOf?: Day | null;
}

export interface ProviderHoldingsAccount {
	externalAccountId: string;
	currency: string;
	/** Uninvested cash that is not one of the `holdings`, in `currency`. */
	cashSettlementBalance: Minor;
}

export interface ProviderHoldingsResult {
	/** Every account the provider reported positions for, even with none left. */
	accounts: ProviderHoldingsAccount[];
	holdings: ProviderHolding[];
}

export interface HoldingsRequest {
	/** Plaintext credentials, opened from the vault just for this call. */
	credentials: string;
	/** Limits the request to these external accounts (omit for all). */
	externalAccountIds?: readonly string[];
}

export interface ConnectResult {
	/** Secret to seal in the vault; never returned to clients or logged. */
	credentials: string;
	displayName: string;
}

export interface ReconnectProviderRequest {
	/** Decrypted stored credentials, or null if the vault could no longer open them. */
	existingCredentials: string | null;
	existingSyncState: unknown;
	setupInput?: string;
}

export interface ReconnectProviderResult {
	/** Updated secret to seal in the vault, or null when stored credentials remain valid unchanged. */
	credentials: string | null;
	nextSyncState: unknown;
}

export interface BankSyncProvider {
	readonly id: BankSyncProviderId;
	/** Longest date window one fetch may request. */
	readonly maxWindowDays?: number;
	/** Exchanges the user's setup input (e.g. a Setup Token) for credentials. */
	connect(setupInput: string): Promise<ConnectResult>;
	/** Repairs or replaces credentials while deciding whether `existingSyncState` remains valid. */
	reconnect?(
		request: ReconnectProviderRequest,
	): Promise<ReconnectProviderResult>;
	/** Builds non-secret Update Mode widget parameters from stored vault credentials. */
	createReconnectSession?(request: {
		credentials: string;
		clientUserId: string;
	}): Promise<ReconnectSessionDto>;
	fetch(request: FetchRequest): Promise<FetchResult>;
	/** Current positions of investment accounts, for providers that report them. */
	fetchInvestmentsHoldings?(
		request: HoldingsRequest,
	): Promise<ProviderHoldingsResult>;
}

export type BankSyncProviderErrorKind =
	/** Setup input was rejected (bad or already-used token). */
	| "setup"
	/** Stored credentials no longer work: the connection needs Reconnect. */
	| "auth"
	/** Network failure, timeout, 5xx or rate limit: retry later. */
	| "transient"
	/** Anything else the provider refused or sent malformed. */
	| "provider";

/**
 * Provider failures. Messages are written for users and must never include
 * credentials or credential-bearing URLs.
 */
export class BankSyncProviderError extends Error {
	constructor(
		readonly kind: BankSyncProviderErrorKind,
		message: string,
	) {
		super(message);
		this.name = "BankSyncProviderError";
	}
}
