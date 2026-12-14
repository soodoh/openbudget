/**
 * BYO Plaid API adapter (https://plaid.com/docs/api/).
 *
 * Self-hosted instances supply their own Plaid `client_id` and `secret`
 * (`sandbox` or `production`, including Trial and Pay-as-you-go), sealed in
 * the AES-256-GCM vault alongside the Item's `access_token` — no centralized
 * SaaS proxy or inbound webhook required (ADR-0004).
 */
import { z } from "zod";
import type {
	BankSyncProvider,
	BankSyncProviderErrorKind,
	FetchRequest,
	FetchResult,
	ProviderAccount,
	ProviderTransaction,
} from "@/lib/bank-sync/types";
import { BankSyncProviderError } from "@/lib/bank-sync/types";
import type { PlaidLinkTokenDto } from "@/lib/contracts/bank-sync";
import {
	type Day,
	type InvestmentAssetClass,
	isValidDay,
	type Minor,
	PLAID_ENVIRONMENT_LABELS,
	PLAID_ENVIRONMENTS,
	type PlaidEnvironment,
} from "@/lib/contracts/common";
import { negateMinor, toMinorUnits } from "@/lib/currency";
import { type SafeFetchDeps, safeFetch, UnsafeUrlError } from "@/lib/net/ssrf";

export const PLAID_API_VERSION = "2020-09-14";
export const PLAID_SYNC_PAGE_SIZE = 500;
const PLAID_MAX_SYNC_PAGES = 100;
const PLAID_MAX_MUTATION_RESTARTS = 3;
export const PLAID_BASE_URLS: Record<PlaidEnvironment, string> = {
	sandbox: "https://sandbox.plaid.com",
	production: "https://production.plaid.com",
};

export interface PlaidStoredCredentials {
	clientId: string;
	secret: string;
	environment: PlaidEnvironment;
	accessToken: string;
	itemId: string;
	institutionName?: string;
}

export type PlaidLinkTokenRequest =
	| {
			mode: "initial";
			clientId: string;
			secret: string;
			environment: PlaidEnvironment;
			clientUserId: string;
	  }
	| {
			mode: "update";
			clientId: string;
			secret: string;
			environment: PlaidEnvironment;
			accessToken: string;
			clientUserId: string;
	  };

export interface PlaidInvestmentAccount {
	externalAccountId: string;
	name: string;
	type: string;
	subtype: string | null;
	currency: string;
	balance: Minor;
	cashSettlementBalance: Minor;
}

export interface PlaidInvestmentHolding {
	externalHoldingId: string;
	externalAccountId: string;
	securityId: string;
	symbol: string | null;
	name: string;
	securityType: string | null;
	assetClass: InvestmentAssetClass;
	isCashEquivalent: boolean;
	/** Exact plain decimal string without scientific notation. */
	quantity: string;
	quoteCurrency: string;
	institutionPrice: Minor;
	institutionPriceAsOf: Day | null;
	institutionValue: Minor;
	costBasis: Minor | null;
	averageCostBasis: Minor | null;
	closePrice: Minor | null;
	closePriceAsOf: Day | null;
}

export interface PlaidInvestmentsHoldingsResult {
	accounts: PlaidInvestmentAccount[];
	holdings: PlaidInvestmentHolding[];
}

export interface PlaidHoldingsConnectionInput {
	/** Plaintext credentials JSON opened from the vault by the calling service. */
	credentials: string;
	externalAccountIds?: readonly string[];
}

export interface PlaidBankSyncProvider extends BankSyncProvider {
	fetchInvestmentsHoldings(
		connection: PlaidHoldingsConnectionInput,
	): Promise<PlaidInvestmentsHoldingsResult>;
}

const plaidErrorBodySchema = z.object({
	error_type: z.string().optional(),
	error_code: z.string().optional(),
	error_message: z.string().optional(),
	display_message: z.string().nullish(),
});

const plaidSetupSchema = z.object({
	clientId: z.string().trim().min(1),
	secret: z.string().trim().min(1),
	environment: z.enum(PLAID_ENVIRONMENTS),
	publicToken: z.string().trim().min(1),
	institutionName: z.string().trim().min(1).nullish(),
});

const plaidStoredSchema = z.object({
	clientId: z.string().trim().min(1),
	secret: z.string().trim().min(1),
	environment: z.enum(PLAID_ENVIRONMENTS),
	accessToken: z.string().trim().min(1),
	itemId: z.string().trim().min(1),
	institutionName: z.string().trim().min(1).optional(),
});

const linkTokenResponseSchema = z.object({
	link_token: z.string().min(1),
	expiration: z.string().min(1),
});

const exchangeResponseSchema = z.object({
	access_token: z.string().min(1),
	item_id: z.string().min(1),
});

const plaidAccountSchema = z.object({
	account_id: z.string().min(1),
	name: z.string(),
	type: z.string(),
	subtype: z.string().nullish(),
	balances: z.object({
		current: z.number().finite().nullish(),
		available: z.number().finite().nullish(),
		iso_currency_code: z.string().nullish(),
		unofficial_currency_code: z.string().nullish(),
	}),
});
type PlaidRawAccount = z.infer<typeof plaidAccountSchema>;

const accountsGetResponseSchema = z.object({
	accounts: z.array(plaidAccountSchema),
});

const plaidTransactionSchema = z.object({
	transaction_id: z.string().min(1),
	account_id: z.string().min(1),
	amount: z.number().finite(),
	iso_currency_code: z.string().nullish(),
	unofficial_currency_code: z.string().nullish(),
	date: z.string(),
	name: z.string().nullish(),
	original_description: z.string().nullish(),
	merchant_name: z.string().nullish(),
	pending: z.boolean(),
	pending_transaction_id: z.string().nullish(),
});
type PlaidRawTransaction = z.infer<typeof plaidTransactionSchema>;

const transactionsSyncResponseSchema = z.object({
	accounts: z.array(plaidAccountSchema).default([]),
	added: z.array(plaidTransactionSchema),
	modified: z.array(plaidTransactionSchema),
	removed: z.array(
		z.object({
			transaction_id: z.string().min(1),
			account_id: z.string().min(1).nullish(),
		}),
	),
	next_cursor: z.string(),
	has_more: z.boolean(),
});

const plaidSyncStateSchema = z.object({
	cursor: z.string().optional(),
	cursors: z.record(z.string(), z.string()).optional(),
});
type PlaidSyncState = z.infer<typeof plaidSyncStateSchema>;

const plaidSecuritySchema = z.object({
	security_id: z.string().min(1),
	ticker_symbol: z.string().nullish(),
	name: z.string().nullish(),
	type: z.string().nullish(),
	is_cash_equivalent: z.boolean().nullish(),
	close_price: z.number().finite().nullish(),
	close_price_as_of: z.string().nullish(),
	market_identifier_code: z.string().nullish(),
	iso_currency_code: z.string().nullish(),
	unofficial_currency_code: z.string().nullish(),
});
type PlaidRawSecurity = z.infer<typeof plaidSecuritySchema>;

const plaidHoldingSchema = z.object({
	account_id: z.string().min(1),
	security_id: z.string().min(1),
	quantity: z.number().finite(),
	institution_price: z.number().finite(),
	institution_price_as_of: z.string().nullish(),
	institution_value: z.number().finite(),
	cost_basis: z.number().finite().nullish(),
	iso_currency_code: z.string().nullish(),
	unofficial_currency_code: z.string().nullish(),
});

const investmentsHoldingsResponseSchema = z.object({
	accounts: z.array(plaidAccountSchema),
	securities: z.array(plaidSecuritySchema),
	holdings: z.array(plaidHoldingSchema),
});

const US_MARKET_MICS = new Set([
	"XNAS",
	"XNYS",
	"ARCX",
	"BATS",
	"XASE",
	"IEXG",
	"OTCM",
]);

const AUTH_ERROR_CODES = new Set([
	"ITEM_LOGIN_REQUIRED",
	"PENDING_EXPIRATION",
	"PENDING_DISCONNECT",
	"USER_PERMISSION_REVOKED",
	"OAUTH_INVALID_TOKEN",
	"OAUTH_CONSENT_EXPIRED",
	"OAUTH_USER_REVOKED",
	"ACCESS_NOT_GRANTED",
	"INVALID_ACCESS_TOKEN",
	"INVALID_API_KEYS",
	"INVALID_CLIENT_ID",
	"UNAUTHORIZED",
]);

const TRANSIENT_ERROR_CODES = new Set([
	"INSTITUTION_DOWN",
	"INSTITUTION_NOT_RESPONDING",
	"INTERNAL_SERVER_ERROR",
	"PLANNED_MAINTENANCE",
	"PRODUCT_NOT_READY",
]);

export function parsePlaidStoredCredentials(
	raw: string,
): PlaidStoredCredentials {
	let parsedJson: unknown;
	try {
		parsedJson = JSON.parse(raw);
	} catch {
		throw new BankSyncProviderError(
			"auth",
			"The saved Plaid credentials are unreadable. Reconnect Plaid.",
		);
	}
	const parsed = plaidStoredSchema.safeParse(parsedJson);
	if (!parsed.success) {
		throw new BankSyncProviderError(
			"auth",
			"The saved Plaid credentials are unreadable. Reconnect Plaid.",
		);
	}
	return parsed.data;
}

function classifyPlaidFailure(
	status: number,
	body: unknown,
	context: "setup" | "fetch",
): BankSyncProviderError {
	const parsed = plaidErrorBodySchema.safeParse(body);
	const errorType = parsed.success ? (parsed.data.error_type ?? "") : "";
	const errorCode = parsed.success ? (parsed.data.error_code ?? "") : "";

	if (
		status === 429 ||
		status >= 500 ||
		errorType === "RATE_LIMIT_EXCEEDED" ||
		errorType === "API_ERROR" ||
		TRANSIENT_ERROR_CODES.has(errorCode)
	) {
		return new BankSyncProviderError(
			"transient",
			errorCode === "PRODUCT_NOT_READY"
				? "Plaid is still preparing this connection's data. Try again shortly."
				: `Plaid is temporarily unavailable (${errorCode || `HTTP ${status}`}). Try again later.`,
		);
	}

	if (context === "setup") {
		if (
			errorCode === "INVALID_API_KEYS" ||
			errorCode === "INVALID_CLIENT_ID" ||
			errorCode === "UNAUTHORIZED" ||
			status === 401 ||
			status === 403
		) {
			return new BankSyncProviderError(
				"setup",
				"Plaid rejected the client_id or secret. Verify your BYO Plaid credentials and selected environment.",
			);
		}
		if (errorCode === "INVALID_PUBLIC_TOKEN") {
			return new BankSyncProviderError(
				"setup",
				"Plaid rejected the Link token exchange. Launch Plaid Link again to connect.",
			);
		}
		if (AUTH_ERROR_CODES.has(errorCode) || errorType === "OAUTH_ERROR") {
			return new BankSyncProviderError(
				"auth",
				"This Plaid connection needs you to sign in again. Reconnect Plaid to continue.",
			);
		}
		return new BankSyncProviderError(
			"setup",
			`Plaid refused the setup request (${errorCode || `HTTP ${status}`}).`,
		);
	}

	if (
		AUTH_ERROR_CODES.has(errorCode) ||
		errorType === "OAUTH_ERROR" ||
		status === 401 ||
		status === 403
	) {
		const message =
			errorCode === "ITEM_LOGIN_REQUIRED"
				? "Your bank login needs attention (ITEM_LOGIN_REQUIRED). Reconnect with Plaid Link Update Mode."
				: `Plaid requires reconnection (${errorCode || `HTTP ${status}`}). Reconnect Plaid to continue.`;
		return new BankSyncProviderError("auth", message);
	}

	const kind: BankSyncProviderErrorKind = "provider";
	return new BankSyncProviderError(
		kind,
		`Plaid refused the request (${errorCode || `HTTP ${status}`}).`,
	);
}

async function plaidPost(
	environment: PlaidEnvironment,
	path: string,
	payload: Record<string, unknown>,
	deps: SafeFetchDeps,
	context: "setup" | "fetch",
): Promise<
	| { ok: true; body: unknown; rawText: string }
	| { ok: false; status: number; body: unknown }
> {
	const url = `${PLAID_BASE_URLS[environment]}${path}`;
	let response: Response;
	try {
		response = await safeFetch(
			url,
			{
				method: "POST",
				headers: {
					accept: "application/json",
					"content-type": "application/json",
					"plaid-version": PLAID_API_VERSION,
				},
				body: JSON.stringify(payload),
			},
			deps,
		);
	} catch (error) {
		if (error instanceof UnsafeUrlError) {
			throw new BankSyncProviderError(
				context === "setup" ? "setup" : "provider",
				error.message,
			);
		}
		throw new BankSyncProviderError(
			"transient",
			"Could not reach the Plaid API. Try again later.",
		);
	}

	let rawText = "";
	let body: unknown;
	try {
		rawText = await response.text();
		body = rawText ? JSON.parse(rawText) : undefined;
	} catch {
		body = undefined;
	}

	if (!response.ok) {
		return { ok: false, status: response.status, body };
	}
	return { ok: true, body, rawText };
}

function isOptionalProductRejection(body: unknown): boolean {
	const parsed = plaidErrorBodySchema.safeParse(body);
	if (!parsed.success) return false;
	const code = parsed.data.error_code ?? "";
	if (code === "INVALID_PRODUCT" || code === "PRODUCTS_NOT_SUPPORTED") {
		return true;
	}
	return (
		code === "INVALID_FIELD" &&
		/optional_products/i.test(parsed.data.error_message ?? "")
	);
}

/**
 * Creates a short-lived Plaid Link token (`/link/token/create`) for initial
 * enrollment or Update Mode reconnect. Never returns secrets.
 */
export async function createPlaidLinkToken(
	request: PlaidLinkTokenRequest,
	deps: SafeFetchDeps = {},
): Promise<PlaidLinkTokenDto> {
	const clientId = request.clientId.trim();
	const secret = request.secret.trim();
	if (!clientId || !secret) {
		throw new BankSyncProviderError(
			"setup",
			"Enter both a Plaid client_id and secret.",
		);
	}
	const context = request.mode === "update" ? "fetch" : "setup";
	const basePayload: Record<string, unknown> =
		request.mode === "update"
			? {
					client_id: clientId,
					secret,
					client_name: "OpenBudget",
					language: "en",
					country_codes: ["US", "CA"],
					user: { client_user_id: request.clientUserId },
					access_token: request.accessToken,
				}
			: {
					client_id: clientId,
					secret,
					client_name: "OpenBudget",
					language: "en",
					country_codes: ["US", "CA"],
					user: { client_user_id: request.clientUserId },
					products: ["transactions"],
					transactions: { days_requested: 730 },
				};
	let res = await plaidPost(
		request.environment,
		"/link/token/create",
		request.mode === "initial"
			? { ...basePayload, optional_products: ["investments"] }
			: basePayload,
		deps,
		context,
	);
	if (
		!res.ok &&
		request.mode === "initial" &&
		isOptionalProductRejection(res.body)
	) {
		res = await plaidPost(
			request.environment,
			"/link/token/create",
			basePayload,
			deps,
			context,
		);
	}
	if (!res.ok) {
		throw classifyPlaidFailure(res.status, res.body, context);
	}
	const parsed = linkTokenResponseSchema.safeParse(res.body);
	if (!parsed.success) {
		throw new BankSyncProviderError(
			"provider",
			"Plaid returned a Link token response OpenBudget could not read",
		);
	}
	return {
		linkToken: parsed.data.link_token,
		expiration: parsed.data.expiration,
	};
}

function normalizeOptionalDay(value: string | null | undefined): Day | null {
	return value && isValidDay(value) ? value : null;
}

function normalizeDecimalToken(rawToken: string): string {
	const trimmed = rawToken.trim();
	if (/^-?0(?:\.0+)?(?:[eE][+-]?\d+)?$/.test(trimmed)) return "0";
	if (!/[eE]/.test(trimmed)) {
		return trimmed.includes(".")
			? trimmed.replace(/\.?0+$/, "") || "0"
			: trimmed;
	}
	const sign = trimmed.startsWith("-") ? "-" : "";
	const [mantissa, expText] = trimmed.replace(/^[+-]/, "").split(/[eE]/);
	const exp = Number(expText);
	const [whole, frac = ""] = mantissa.split(".");
	const digits = whole + frac;
	const decimalPos = whole.length + exp;
	if (decimalPos <= 0) {
		return (
			`${sign}0.${"0".repeat(-decimalPos)}${digits}`.replace(/\.?0+$/, "") ||
			"0"
		);
	}
	if (decimalPos >= digits.length) {
		return `${sign}${digits}${"0".repeat(decimalPos - digits.length)}`;
	}
	return `${sign}${digits.slice(0, decimalPos)}.${digits.slice(decimalPos)}`.replace(
		/\.?0+$/,
		"",
	);
}

function formatDecimalQuantity(quantity: number): string {
	return normalizeDecimalToken(String(quantity));
}

/**
 * Reads exact raw numeric tokens for each entry's top-level `"quantity"` inside
 * the root `"holdings"` array before IEEE-754 float64 parsing can round >15-digit
 * fractional or 18-decimal crypto quantities.
 */
function extractRawHoldingQuantities(rawJson: string): (string | undefined)[] {
	const results: (string | undefined)[] = [];
	let index = 0;
	const len = rawJson.length;
	const skipWs = () => {
		while (index < len && /\s/.test(rawJson[index])) index += 1;
	};
	const readString = (): string | null => {
		if (rawJson[index] !== '"') return null;
		let out = "";
		index += 1;
		while (index < len) {
			const ch = rawJson[index];
			if (ch === "\\") {
				const next = rawJson[index + 1];
				if (next === "u") {
					const hex = rawJson.slice(index + 2, index + 6);
					out += String.fromCharCode(Number.parseInt(hex, 16));
					index += 6;
				} else {
					out += next ?? "";
					index += 2;
				}
				continue;
			}
			if (ch === '"') {
				index += 1;
				return out;
			}
			out += ch;
			index += 1;
		}
		return null;
	};
	const skipValue = () => {
		skipWs();
		const ch = rawJson[index];
		if (ch === '"') {
			readString();
			return;
		}
		if (ch === "{" || ch === "[") {
			let depth = 0;
			while (index < len) {
				const cur = rawJson[index];
				if (cur === '"') {
					readString();
					continue;
				}
				if (cur === "{" || cur === "[") depth += 1;
				else if (cur === "}" || cur === "]") {
					depth -= 1;
					if (depth === 0) {
						index += 1;
						return;
					}
				}
				index += 1;
			}
			return;
		}
		while (index < len && !/[\s,\]}]/.test(rawJson[index])) index += 1;
	};

	skipWs();
	if (rawJson[index] !== "{") return results;
	index += 1;
	while (index < len) {
		skipWs();
		if (rawJson[index] === "}") break;
		const key = readString();
		if (key === null) break;
		skipWs();
		if (rawJson[index] === ":") index += 1;
		skipWs();
		if (key === "holdings" && rawJson[index] === "[") {
			index += 1;
			while (index < len) {
				skipWs();
				if (rawJson[index] === "]") {
					index += 1;
					return results;
				}
				if (rawJson[index] === "{") {
					index += 1;
					let quantityToken: string | undefined;
					while (index < len) {
						skipWs();
						if (rawJson[index] === "}") {
							index += 1;
							break;
						}
						const field = readString();
						if (field === null) break;
						skipWs();
						if (rawJson[index] === ":") index += 1;
						skipWs();
						if (field === "quantity" && /[-0-9]/.test(rawJson[index] ?? "")) {
							const start = index;
							while (index < len && !/[\s,}]/.test(rawJson[index])) index += 1;
							quantityToken = normalizeDecimalToken(
								rawJson.slice(start, index),
							);
						} else {
							skipValue();
						}
						skipWs();
						if (rawJson[index] === ",") index += 1;
					}
					results.push(quantityToken);
				} else {
					skipValue();
				}
				skipWs();
				if (rawJson[index] === ",") index += 1;
			}
			return results;
		}
		skipValue();
		skipWs();
		if (rawJson[index] === ",") index += 1;
	}
	return results;
}

/**
 * True for Plaid's synthetic uninvested settlement-cash rows (`CUR:USD` or
 * untickered `type: "cash"`). Traded money-market funds (e.g. `SPAXX`) carry a
 * real ticker and remain `cash_equiv` Holdings instead of settlement cash.
 */
function isSyntheticSettlementCash(
	security: PlaidRawSecurity | undefined,
): boolean {
	if (security?.type?.toLowerCase().trim() !== "cash") return false;
	const ticker = security.ticker_symbol?.trim().toUpperCase() ?? "";
	return ticker === "" || ticker.startsWith("CUR:");
}

function classifyPlaidAssetClass(
	security: PlaidRawSecurity | undefined,
	isCashEquivalent: boolean,
	quoteCurrency: string,
): InvestmentAssetClass {
	if (isCashEquivalent) return "cash_equiv";
	const type = security?.type?.toLowerCase().trim() ?? "";
	if (type === "cryptocurrency") return "crypto";
	if (type === "fixed income") return "fixed_income";
	if (type === "equity" || type === "etf" || type === "mutual fund") {
		const mic = security?.market_identifier_code?.toUpperCase().trim();
		if (mic && !US_MARKET_MICS.has(mic)) return "intl_equity";
		if (quoteCurrency !== "USD") return "intl_equity";
		return "us_equity";
	}
	return "other";
}

/**
 * Convenience entry point for `v0.5` Investment Accounts to sync Plaid
 * `/investments/holdings/get` directly from a `bank_connection` row or opened
 * credentials.
 */
export function fetchInvestmentsHoldings(
	connection: PlaidHoldingsConnectionInput,
	deps: SafeFetchDeps = {},
): Promise<PlaidInvestmentsHoldingsResult> {
	return createPlaidProvider(deps).fetchInvestmentsHoldings(connection);
}

function resolveCurrency(
	iso: string | null | undefined,
	unofficial: string | null | undefined,
): string {
	const code = (iso ?? unofficial ?? "USD").trim();
	return code || "USD";
}

function isPlaidDebtAccount(account: Pick<PlaidRawAccount, "type">): boolean {
	return account.type === "credit" || account.type === "loan";
}

function buildAccountCurrencyMap(
	accounts: Iterable<PlaidRawAccount>,
): Map<string, string> {
	const currencies = new Map<string, string>();
	for (const account of accounts) {
		currencies.set(
			account.account_id,
			resolveCurrency(
				account.balances.iso_currency_code,
				account.balances.unofficial_currency_code,
			),
		);
	}
	return currencies;
}

function resolvePlaidAccountBalance(
	account: Pick<PlaidRawAccount, "type" | "balances">,
	currency: string,
): Minor {
	if (isPlaidDebtAccount(account)) {
		if (account.balances.current == null) {
			throw new BankSyncProviderError(
				"provider",
				"Plaid did not report a current balance for a credit or loan account",
			);
		}
		return negateMinor(toMinorUnits(account.balances.current, currency));
	}
	const rawCurrent =
		account.balances.current ?? account.balances.available ?? 0;
	return toMinorUnits(rawCurrent, currency);
}

function mapPlaidAccount(
	account: PlaidRawAccount,
	institutionName: string | null,
	balanceDate: Day,
): ProviderAccount {
	const currency = resolveCurrency(
		account.balances.iso_currency_code,
		account.balances.unofficial_currency_code,
	);
	const balance = resolvePlaidAccountBalance(account, currency);
	const availableBalance =
		account.balances.available != null
			? toMinorUnits(account.balances.available, currency)
			: null;
	return {
		externalAccountId: account.account_id,
		name: account.name,
		institution: institutionName,
		currency,
		balance,
		availableBalance,
		balanceDate,
	};
}

function mapPlaidTransaction(
	row: PlaidRawTransaction,
	accountCurrencies: ReadonlyMap<string, string>,
	isModified: boolean,
): ProviderTransaction {
	if (!isValidDay(row.date)) {
		throw new BankSyncProviderError(
			"provider",
			"Plaid reported an invalid transaction date",
		);
	}
	const currency = resolveCurrency(
		row.iso_currency_code ?? accountCurrencies.get(row.account_id),
		row.unofficial_currency_code,
	);
	// Plaid: positive = outflow, negative = inflow across all account types.
	const amount = negateMinor(toMinorUnits(row.amount, currency));
	return {
		externalTransactionId: row.transaction_id,
		externalAccountId: row.account_id,
		date: row.date,
		amount,
		originalStatement:
			row.original_description?.trim() || row.name?.trim() || null,
		payeeName: row.merchant_name?.trim() || row.name?.trim() || null,
		memo: null,
		pending: row.pending,
		pendingExternalTransactionId: row.pending_transaction_id ?? null,
		...(isModified ? { modified: true } : {}),
	};
}

function readSyncState(syncState: unknown): PlaidSyncState {
	const parsed = plaidSyncStateSchema.safeParse(syncState);
	return parsed.success ? parsed.data : {};
}

async function fetchPlaidAccounts(
	credentials: PlaidStoredCredentials,
	deps: SafeFetchDeps,
): Promise<PlaidRawAccount[]> {
	const res = await plaidPost(
		credentials.environment,
		"/accounts/get",
		{
			client_id: credentials.clientId,
			secret: credentials.secret,
			access_token: credentials.accessToken,
		},
		deps,
		"fetch",
	);
	if (!res.ok) {
		throw classifyPlaidFailure(res.status, res.body, "fetch");
	}
	const parsed = accountsGetResponseSchema.safeParse(res.body);
	if (!parsed.success) {
		throw new BankSyncProviderError(
			"provider",
			"Plaid sent an accounts response OpenBudget could not read",
		);
	}
	return parsed.data.accounts;
}

function isMutationDuringPagination(body: unknown): boolean {
	const parsed = plaidErrorBodySchema.safeParse(body);
	return (
		parsed.success &&
		parsed.data.error_code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION"
	);
}

async function fetchTransactionsSync(
	credentials: PlaidStoredCredentials,
	initialCursor: string,
	deps: SafeFetchDeps,
) {
	for (let attempt = 0; attempt <= PLAID_MAX_MUTATION_RESTARTS; attempt += 1) {
		let cursor = initialCursor;
		const syncedAccounts = new Map<string, PlaidRawAccount>();
		const staged = new Map<
			string,
			{ row: PlaidRawTransaction; modified: boolean; addedInBatch: boolean }
		>();
		const removedById = new Map<string, string | null>();
		let restarted = false;

		for (let page = 0; page < PLAID_MAX_SYNC_PAGES; page += 1) {
			const res = await plaidPost(
				credentials.environment,
				"/transactions/sync",
				{
					client_id: credentials.clientId,
					secret: credentials.secret,
					access_token: credentials.accessToken,
					count: PLAID_SYNC_PAGE_SIZE,
					options: { include_original_description: true },
					...(cursor ? { cursor } : {}),
				},
				deps,
				"fetch",
			);
			if (!res.ok) {
				if (
					isMutationDuringPagination(res.body) &&
					attempt < PLAID_MAX_MUTATION_RESTARTS
				) {
					restarted = true;
					break;
				}
				throw classifyPlaidFailure(res.status, res.body, "fetch");
			}
			const parsed = transactionsSyncResponseSchema.safeParse(res.body);
			if (!parsed.success) {
				throw new BankSyncProviderError(
					"provider",
					"Plaid sent a transactions sync response OpenBudget could not read",
				);
			}
			for (const account of parsed.data.accounts) {
				syncedAccounts.set(account.account_id, account);
			}
			for (const row of parsed.data.added) {
				removedById.delete(row.transaction_id);
				staged.set(row.transaction_id, {
					row,
					modified: false,
					addedInBatch: true,
				});
			}
			for (const row of parsed.data.modified) {
				const prior = staged.get(row.transaction_id);
				removedById.delete(row.transaction_id);
				staged.set(row.transaction_id, {
					row,
					modified: !prior?.addedInBatch,
					addedInBatch: Boolean(prior?.addedInBatch),
				});
			}
			for (const removed of parsed.data.removed) {
				const prior = staged.get(removed.transaction_id);
				staged.delete(removed.transaction_id);
				removedById.set(
					removed.transaction_id,
					removed.account_id ?? prior?.row.account_id ?? null,
				);
			}
			const nextCursor = parsed.data.next_cursor.trim();
			if (!parsed.data.has_more) {
				return {
					syncedAccounts,
					staged: [...staged.values()],
					removed: [...removedById.entries()].map(
						([transactionId, accountId]) => ({ transactionId, accountId }),
					),
					nextCursor,
				};
			}
			if (!nextCursor || nextCursor === cursor) {
				throw new BankSyncProviderError(
					"provider",
					"Plaid sent a transactions sync cursor that did not advance",
				);
			}
			cursor = nextCursor;
		}

		if (!restarted) {
			throw new BankSyncProviderError(
				"transient",
				"Plaid returned too many transaction sync pages in one batch. Try again later.",
			);
		}
	}

	throw new BankSyncProviderError(
		"transient",
		"Plaid transactions mutated repeatedly during sync pagination. Try again shortly.",
	);
}

export function createPlaidProvider(
	deps: SafeFetchDeps = {},
): PlaidBankSyncProvider {
	async function fetchInvestmentsHoldings(
		connection: PlaidHoldingsConnectionInput,
	): Promise<PlaidInvestmentsHoldingsResult> {
		const credentials = parsePlaidStoredCredentials(connection.credentials);
		const accountIds = connection.externalAccountIds
			? [...connection.externalAccountIds]
			: undefined;
		const res = await plaidPost(
			credentials.environment,
			"/investments/holdings/get",
			{
				client_id: credentials.clientId,
				secret: credentials.secret,
				access_token: credentials.accessToken,
				...(accountIds && accountIds.length > 0
					? { options: { account_ids: accountIds } }
					: {}),
			},
			deps,
			"fetch",
		);
		if (!res.ok) {
			throw classifyPlaidFailure(res.status, res.body, "fetch");
		}
		const parsed = investmentsHoldingsResponseSchema.safeParse(res.body);
		if (!parsed.success) {
			throw new BankSyncProviderError(
				"provider",
				"Plaid sent an investments holdings response OpenBudget could not read",
			);
		}

		const allowedAccountIds =
			accountIds && accountIds.length > 0 ? new Set(accountIds) : null;
		const rawQuantities = extractRawHoldingQuantities(res.rawText);
		const securities = new Map<string, PlaidRawSecurity>(
			parsed.data.securities.map((sec) => [sec.security_id, sec]),
		);
		const accountCurrencies = buildAccountCurrencyMap(parsed.data.accounts);
		const holdingIdCounts = new Map<string, number>();
		const syntheticCashByAccount = new Map<string, Minor>();
		const nonCashSameCurrencyValueByAccount = new Map<string, Minor>();
		const hasForeignHoldingByAccount = new Map<string, boolean>();
		const holdings: PlaidInvestmentHolding[] = [];

		for (const [rowIndex, row] of parsed.data.holdings.entries()) {
			if (allowedAccountIds && !allowedAccountIds.has(row.account_id)) {
				continue;
			}
			const security = securities.get(row.security_id);
			const accountCurrency = accountCurrencies.get(row.account_id);
			const quoteCurrency = resolveCurrency(
				row.iso_currency_code ?? security?.iso_currency_code ?? accountCurrency,
				row.unofficial_currency_code ?? security?.unofficial_currency_code,
			);
			const institutionValue = toMinorUnits(
				row.institution_value,
				quoteCurrency,
			);

			if (
				isSyntheticSettlementCash(security) &&
				(!accountCurrency || quoteCurrency === accountCurrency)
			) {
				syntheticCashByAccount.set(
					row.account_id,
					(syntheticCashByAccount.get(row.account_id) ?? 0) + institutionValue,
				);
				continue;
			}

			if (accountCurrency && quoteCurrency !== accountCurrency) {
				hasForeignHoldingByAccount.set(row.account_id, true);
			} else {
				nonCashSameCurrencyValueByAccount.set(
					row.account_id,
					(nonCashSameCurrencyValueByAccount.get(row.account_id) ?? 0) +
						institutionValue,
				);
			}

			const isCashEquivalent = Boolean(
				security?.is_cash_equivalent ||
					security?.type?.toLowerCase().trim() === "cash",
			);
			const assetClass = classifyPlaidAssetClass(
				security,
				isCashEquivalent,
				quoteCurrency,
			);
			const baseHoldingId = `${row.account_id}:${row.security_id}`;
			const seen = holdingIdCounts.get(baseHoldingId) ?? 0;
			holdingIdCounts.set(baseHoldingId, seen + 1);
			const externalHoldingId =
				seen === 0 ? baseHoldingId : `${baseHoldingId}:${seen}`;

			const institutionPrice = toMinorUnits(
				row.institution_price,
				quoteCurrency,
			);
			const costBasis =
				row.cost_basis != null
					? toMinorUnits(row.cost_basis, quoteCurrency)
					: null;
			const averageCostBasis =
				row.cost_basis != null && row.quantity > 0
					? toMinorUnits(row.cost_basis / row.quantity, quoteCurrency)
					: null;
			const closePrice =
				security?.close_price != null
					? toMinorUnits(security.close_price, quoteCurrency)
					: null;

			holdings.push({
				externalHoldingId,
				externalAccountId: row.account_id,
				securityId: row.security_id,
				symbol: security?.ticker_symbol?.trim() || null,
				name:
					security?.name?.trim() ||
					security?.ticker_symbol?.trim() ||
					"Unnamed Holding",
				securityType: security?.type?.trim() || null,
				assetClass,
				isCashEquivalent,
				quantity:
					rawQuantities[rowIndex] ?? formatDecimalQuantity(row.quantity),
				quoteCurrency,
				institutionPrice,
				institutionPriceAsOf: normalizeOptionalDay(row.institution_price_as_of),
				institutionValue,
				costBasis,
				averageCostBasis,
				closePrice,
				closePriceAsOf: normalizeOptionalDay(security?.close_price_as_of),
			});
		}

		const rawAccounts = allowedAccountIds
			? parsed.data.accounts.filter((account) =>
					allowedAccountIds.has(account.account_id),
				)
			: parsed.data.accounts;
		const accounts: PlaidInvestmentAccount[] = rawAccounts.map((account) => {
			const currency =
				accountCurrencies.get(account.account_id) ??
				resolveCurrency(
					account.balances.iso_currency_code,
					account.balances.unofficial_currency_code,
				);
			const balance = resolvePlaidAccountBalance(account, currency);
			const syntheticCash = syntheticCashByAccount.get(account.account_id);
			const hasForeign =
				hasForeignHoldingByAccount.get(account.account_id) === true;
			const holdingsSum =
				nonCashSameCurrencyValueByAccount.get(account.account_id) ?? 0;
			const inferredUninvestedCash =
				syntheticCash !== undefined
					? syntheticCash
					: !hasForeign && balance > holdingsSum
						? balance - holdingsSum
						: 0;
			return {
				externalAccountId: account.account_id,
				name: account.name,
				type: account.type,
				subtype: account.subtype?.trim() || null,
				currency,
				balance,
				cashSettlementBalance: inferredUninvestedCash,
			};
		});

		return { accounts, holdings };
	}

	async function exchangeSetupInput(setupInput: string) {
		let parsedJson: unknown;
		try {
			parsedJson = JSON.parse(setupInput);
		} catch {
			throw new BankSyncProviderError(
				"setup",
				"Invalid Plaid setup payload. Complete the Plaid Link wizard to connect.",
			);
		}
		const parsed = plaidSetupSchema.safeParse(parsedJson);
		if (!parsed.success) {
			throw new BankSyncProviderError(
				"setup",
				"Plaid setup requires clientId, secret, environment, and a publicToken from Plaid Link.",
			);
		}
		const { clientId, secret, environment, publicToken, institutionName } =
			parsed.data;
		const res = await plaidPost(
			environment,
			"/item/public_token/exchange",
			{
				client_id: clientId,
				secret,
				public_token: publicToken,
			},
			deps,
			"setup",
		);
		if (!res.ok) {
			throw classifyPlaidFailure(res.status, res.body, "setup");
		}
		const exchanged = exchangeResponseSchema.safeParse(res.body);
		if (!exchanged.success) {
			throw new BankSyncProviderError(
				"provider",
				"Plaid returned a token exchange response OpenBudget could not read",
			);
		}
		const stored: PlaidStoredCredentials = {
			clientId,
			secret,
			environment,
			accessToken: exchanged.data.access_token,
			itemId: exchanged.data.item_id,
			...(institutionName ? { institutionName } : {}),
		};
		const label = institutionName ?? PLAID_ENVIRONMENT_LABELS[environment];
		return {
			stored,
			credentials: JSON.stringify(stored),
			displayName: `Plaid (${label})`,
		};
	}

	return {
		id: "plaid",
		fetchInvestmentsHoldings,

		async connect(setupInput) {
			const { credentials, displayName } = await exchangeSetupInput(setupInput);
			return { credentials, displayName };
		},

		async createReconnectSession({ credentials, clientUserId }) {
			const stored = parsePlaidStoredCredentials(credentials);
			const token = await createPlaidLinkToken(
				{
					mode: "update",
					clientId: stored.clientId,
					secret: stored.secret,
					environment: stored.environment,
					accessToken: stored.accessToken,
					clientUserId,
				},
				deps,
			);
			return {
				provider: "plaid",
				environment: stored.environment,
				linkToken: token.linkToken,
				expiration: token.expiration,
			};
		},

		async reconnect({ existingCredentials, existingSyncState, setupInput }) {
			if (!setupInput) {
				if (!existingCredentials) {
					throw new BankSyncProviderError(
						"auth",
						"The saved credentials can no longer be decrypted. Enter your BYO Plaid credentials again to reconnect.",
					);
				}
				parsePlaidStoredCredentials(existingCredentials);
				return { credentials: null, nextSyncState: existingSyncState };
			}
			const { stored, credentials } = await exchangeSetupInput(setupInput);
			let sameItem = false;
			if (existingCredentials) {
				try {
					sameItem =
						parsePlaidStoredCredentials(existingCredentials).itemId ===
						stored.itemId;
				} catch {
					sameItem = false;
				}
			}
			return {
				credentials,
				nextSyncState: sameItem ? existingSyncState : null,
			};
		},

		async fetch(req: FetchRequest): Promise<FetchResult> {
			const credentials = parsePlaidStoredCredentials(req.credentials);
			const balanceDate: Day =
				req.window?.end ?? new Date().toISOString().slice(0, 10);
			const institution = credentials.institutionName ?? null;
			const baseAccounts = await fetchPlaidAccounts(credentials, deps);
			const balanceAllowed = req.externalAccountIds
				? new Set(req.externalAccountIds)
				: null;
			const filterAccounts = (raw: readonly PlaidRawAccount[]) =>
				balanceAllowed
					? raw.filter((account) => balanceAllowed.has(account.account_id))
					: raw;

			if (req.balancesOnly) {
				return {
					accounts: filterAccounts(baseAccounts).map((account) =>
						mapPlaidAccount(account, institution, balanceDate),
					),
					transactions: [],
					nextSyncState: req.syncState,
					providerErrors: [],
				};
			}

			const priorState = readSyncState(req.syncState);
			const mergedAccounts = new Map<string, PlaidRawAccount>(
				baseAccounts.map((account) => [account.account_id, account]),
			);
			const txAccountIds = req.transactionAccountIds ?? req.externalAccountIds;
			const explicitAccountIds =
				txAccountIds && txAccountIds.length > 0
					? [...new Set(txAccountIds)]
					: null;
			const isUnscoped = explicitAccountIds === null;
			const hasPerAccountCursors =
				priorState.cursors !== undefined &&
				Object.keys(priorState.cursors).length > 0;
			const requestedAccountIds =
				explicitAccountIds ??
				(hasPerAccountCursors
					? [
							...new Set([
								...baseAccounts.map((account) => account.account_id),
								...Object.keys(priorState.cursors ?? {}),
							]),
						]
					: null);

			if (!requestedAccountIds) {
				const initialCursor = priorState.cursor ?? "";
				const { syncedAccounts, staged, removed, nextCursor } =
					await fetchTransactionsSync(credentials, initialCursor, deps);
				for (const [id, account] of syncedAccounts) {
					mergedAccounts.set(id, account);
				}
				const accountCurrencies = buildAccountCurrencyMap(
					mergedAccounts.values(),
				);
				const accounts = filterAccounts([...mergedAccounts.values()]).map(
					(account) => mapPlaidAccount(account, institution, balanceDate),
				);
				return {
					accounts,
					transactions: staged.map(({ row, modified }) =>
						mapPlaidTransaction(row, accountCurrencies, modified),
					),
					removedExternalTransactionIds: removed.map((r) => r.transactionId),
					nextSyncState: nextCursor ? { cursor: nextCursor } : req.syncState,
					providerErrors: [],
				};
			}

			// Preserve legacy `{ cursor }` for unrequested sibling accounts when
			// migrating to per-account `{ cursors }`.
			const legacyCursor = priorState.cursor;
			const nextCursors: Record<string, string> = {
				...(priorState.cursors ?? {}),
			};
			if (legacyCursor) {
				for (const account of baseAccounts) {
					if (!(account.account_id in nextCursors)) {
						nextCursors[account.account_id] = legacyCursor;
					}
				}
			}

			// Group requested accounts by their individual cursor so per-account Sync Now
			// or newly linked accounts never drop deltas for unrequested sibling accounts.
			const cursorGroups = new Map<string, Set<string>>();
			for (const accountId of requestedAccountIds) {
				const accountCursor = nextCursors[accountId] ?? legacyCursor ?? "";
				const group = cursorGroups.get(accountCursor) ?? new Set<string>();
				group.add(accountId);
				cursorGroups.set(accountCursor, group);
			}

			const collectedStaged: {
				row: PlaidRawTransaction;
				modified: boolean;
			}[] = [];
			const collectedRemoved = new Set<string>();

			for (const [groupCursor, groupAccountIds] of cursorGroups) {
				const { syncedAccounts, staged, removed, nextCursor } =
					await fetchTransactionsSync(credentials, groupCursor, deps);
				for (const [id, account] of syncedAccounts) {
					mergedAccounts.set(id, account);
					if (legacyCursor && !(id in nextCursors)) {
						nextCursors[id] = legacyCursor;
					}
				}
				for (const entry of staged) {
					if (groupAccountIds.has(entry.row.account_id)) {
						collectedStaged.push(entry);
					}
				}
				for (const entry of removed) {
					if (
						entry.accountId
							? groupAccountIds.has(entry.accountId)
							: groupCursor !== ""
					) {
						collectedRemoved.add(entry.transactionId);
					}
				}
				if (nextCursor) {
					for (const accountId of groupAccountIds) {
						nextCursors[accountId] = nextCursor;
					}
				}
			}

			const accountCurrencies = buildAccountCurrencyMap(
				mergedAccounts.values(),
			);
			const accounts = filterAccounts([...mergedAccounts.values()]).map(
				(account) => mapPlaidAccount(account, institution, balanceDate),
			);
			const transactions = collectedStaged.map(({ row, modified }) =>
				mapPlaidTransaction(row, accountCurrencies, modified),
			);

			return {
				accounts,
				transactions,
				removedExternalTransactionIds: [...collectedRemoved],
				nextSyncState:
					Object.keys(nextCursors).length > 0
						? {
								...(!isUnscoped && legacyCursor
									? { cursor: legacyCursor }
									: {}),
								cursors: nextCursors,
							}
						: req.syncState,
				providerErrors: [],
			};
		},
	};
}
