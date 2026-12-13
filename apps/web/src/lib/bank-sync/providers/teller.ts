/**
 * Teller API adapter (https://teller.io/docs/api) with in-memory mTLS.
 *
 * All requests authenticate with the connection's PEM client certificate and
 * private key passed directly in `tls` from the decrypted vault payload (never
 * written to disk), alongside HTTP Basic Auth (`${accessToken}:`).
 */
import { z } from "zod";
import type {
	BankSyncProvider,
	FetchRequest,
	FetchResult,
	ProviderAccount,
	ProviderTransaction,
} from "@/lib/bank-sync/types";
import { BankSyncProviderError } from "@/lib/bank-sync/types";
import {
	type Day,
	isValidDay,
	type Minor,
	TELLER_ENVIRONMENT_LABELS,
	TELLER_ENVIRONMENTS,
	type TellerEnvironment,
} from "@/lib/contracts/common";
import { negateMinor } from "@/lib/currency";
import { type SafeFetchDeps, safeFetch, UnsafeUrlError } from "@/lib/net/ssrf";
import { parseImportAmount } from "@/lib/services/import-service";

export const TELLER_API_BASE_URL = "https://api.teller.io";
export const TELLER_API_VERSION = "2020-10-12";
export const TELLER_MAX_WINDOW_DAYS = 90;
export const TELLER_PAGE_SIZE = 250;
const TELLER_MAX_PAGES = 100;

export interface TellerStoredCredentials {
	applicationId?: string;
	accessToken: string;
	enrollmentId: string;
	environment: TellerEnvironment;
	certificate: string;
	privateKey: string;
}

const PEM_CERT_RE =
	/-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----/;
const PEM_PRIVATE_KEY_RE =
	/-----BEGIN (?:RSA |EC )?PRIVATE KEY-----[\s\S]+-----END (?:RSA |EC )?PRIVATE KEY-----/;
const ENCRYPTED_PEM_KEY_RE =
	/-----BEGIN ENCRYPTED PRIVATE KEY-----|Proc-Type:\s*4,\s*ENCRYPTED/i;

const tellerAccountSchema = z.object({
	id: z.string().min(1),
	enrollment_id: z.string().nullish(),
	institution: z
		.object({
			id: z.string().nullish(),
			name: z.string().nullish(),
		})
		.nullish(),
	name: z.string(),
	type: z.string(),
	subtype: z.string().nullish(),
	currency: z.string(),
	status: z.string().nullish(),
});
const tellerAccountsSchema = z.array(tellerAccountSchema);
type TellerAccount = z.infer<typeof tellerAccountSchema>;

const tellerBalancesSchema = z.object({
	account_id: z.string().optional(),
	ledger: z.string().nullish(),
	available: z.string().nullish(),
});

const tellerTransactionSchema = z.object({
	id: z.string().min(1),
	account_id: z.string().optional(),
	amount: z.string(),
	date: z.string(),
	description: z.string().nullish(),
	status: z.enum(["posted", "pending"]),
	details: z
		.object({
			counterparty: z
				.object({
					name: z.string().nullish(),
				})
				.nullish(),
		})
		.nullish(),
});
const tellerTransactionsSchema = z.array(tellerTransactionSchema);

const tellerErrorBodySchema = z.object({
	error: z
		.object({
			code: z.string().optional(),
			message: z.string().optional(),
		})
		.optional(),
});

const tellerSetupSchema = z.object({
	applicationId: z.string().trim().min(1).optional(),
	accessToken: z.string().trim().min(1),
	enrollmentId: z.string().trim().min(1),
	environment: z.enum(TELLER_ENVIRONMENTS),
	certificate: z.string().trim().min(1),
	privateKey: z.string().trim().min(1),
	institutionName: z.string().trim().min(1).nullish(),
});

const tellerPartialReconnectSchema = z.object({
	applicationId: z.string().trim().min(1).optional(),
	accessToken: z.string().trim().min(1),
	enrollmentId: z.string().trim().min(1).optional(),
	environment: z.enum(TELLER_ENVIRONMENTS).optional(),
	certificate: z.string().trim().min(1).optional(),
	privateKey: z.string().trim().min(1).optional(),
	institutionName: z.string().trim().min(1).nullish(),
});

function validatePemPair(
	certificate: string,
	privateKey: string,
	kind: "setup" | "auth",
): void {
	if (!PEM_CERT_RE.test(certificate)) {
		throw new BankSyncProviderError(
			kind,
			"Invalid Teller client certificate. Paste or upload a PEM certificate containing BEGIN CERTIFICATE and END CERTIFICATE.",
		);
	}
	if (ENCRYPTED_PEM_KEY_RE.test(privateKey)) {
		throw new BankSyncProviderError(
			kind,
			"Passphrase-encrypted Teller private keys are not supported. Upload an unencrypted PEM private key from your Teller Dashboard.",
		);
	}
	if (!PEM_PRIVATE_KEY_RE.test(privateKey)) {
		throw new BankSyncProviderError(
			kind,
			"Invalid Teller private key. Paste or upload a PEM private key containing BEGIN PRIVATE KEY and END PRIVATE KEY.",
		);
	}
}

export function parseTellerStoredCredentials(
	raw: string,
): TellerStoredCredentials {
	let parsedJson: unknown;
	try {
		parsedJson = JSON.parse(raw);
	} catch {
		throw new BankSyncProviderError(
			"auth",
			"The saved Teller credentials are unreadable. Reconnect Teller.",
		);
	}
	const parsed = tellerSetupSchema.safeParse(parsedJson);
	if (!parsed.success) {
		throw new BankSyncProviderError(
			"auth",
			"The saved Teller credentials are unreadable. Reconnect Teller.",
		);
	}
	validatePemPair(parsed.data.certificate, parsed.data.privateKey, "auth");
	return {
		...(parsed.data.applicationId
			? { applicationId: parsed.data.applicationId }
			: {}),
		accessToken: parsed.data.accessToken,
		enrollmentId: parsed.data.enrollmentId,
		environment: parsed.data.environment,
		certificate: parsed.data.certificate,
		privateKey: parsed.data.privateKey,
	};
}

function parseSetupInput(raw: string): {
	credentials: TellerStoredCredentials;
	institutionName: string | null;
} {
	let parsedJson: unknown;
	try {
		parsedJson = JSON.parse(raw);
	} catch {
		throw new BankSyncProviderError(
			"setup",
			"Invalid Teller setup payload. Complete the Teller Connect wizard to enroll.",
		);
	}
	const parsed = tellerSetupSchema.safeParse(parsedJson);
	if (!parsed.success) {
		throw new BankSyncProviderError(
			"setup",
			"Teller enrollment requires an access token, enrollment ID, environment, PEM certificate, and PEM private key.",
		);
	}
	validatePemPair(parsed.data.certificate, parsed.data.privateKey, "setup");
	return {
		credentials: {
			...(parsed.data.applicationId
				? { applicationId: parsed.data.applicationId }
				: {}),
			accessToken: parsed.data.accessToken,
			enrollmentId: parsed.data.enrollmentId,
			environment: parsed.data.environment,
			certificate: parsed.data.certificate,
			privateKey: parsed.data.privateKey,
		},
		institutionName: parsed.data.institutionName ?? null,
	};
}

function basicAuthHeader(accessToken: string): string {
	return `Basic ${Buffer.from(`${accessToken}:`).toString("base64")}`;
}

async function tellerGet(
	path: string,
	credentials: TellerStoredCredentials,
	deps: SafeFetchDeps,
	authFailureKind: "setup" | "auth",
): Promise<unknown> {
	const url = `${TELLER_API_BASE_URL}${path}`;
	let response: Response;
	try {
		response = await safeFetch(
			url,
			{
				method: "GET",
				headers: {
					accept: "application/json",
					authorization: basicAuthHeader(credentials.accessToken),
					"teller-version": TELLER_API_VERSION,
				},
				tls: {
					cert: credentials.certificate,
					key: credentials.privateKey,
				},
			},
			deps,
		);
	} catch (error) {
		if (error instanceof UnsafeUrlError) {
			throw new BankSyncProviderError(
				authFailureKind === "setup" ? "setup" : "provider",
				error.message,
			);
		}
		throw new BankSyncProviderError(
			"transient",
			"Could not reach the Teller API. Check your network or mTLS certificate and try again.",
		);
	}

	let body: unknown;
	try {
		body = await response.json();
	} catch {
		body = undefined;
	}

	if (!response.ok) {
		const errorInfo = tellerErrorBodySchema.safeParse(body);
		const code = errorInfo.success ? (errorInfo.data.error?.code ?? "") : "";
		if (code.startsWith("enrollment.disconnected")) {
			const mfa = code.includes("mfa_required");
			throw new BankSyncProviderError(
				authFailureKind,
				mfa
					? "Your bank requires multi-factor authentication. Reconnect Teller to continue."
					: "This Teller enrollment is disconnected. Reconnect Teller to continue.",
			);
		}
		if (response.status === 401 || response.status === 403) {
			throw new BankSyncProviderError(
				authFailureKind,
				authFailureKind === "setup"
					? "Teller rejected the access token or mTLS client certificate. Check that the certificate and private key match your Teller application."
					: "Teller rejected the saved credentials. Reconnect Teller to continue.",
			);
		}
		if (response.status === 429 || response.status >= 500) {
			throw new BankSyncProviderError(
				"transient",
				`The Teller API is unavailable (HTTP ${response.status}). Try again later.`,
			);
		}
		throw new BankSyncProviderError(
			authFailureKind === "setup" ? "setup" : "provider",
			`The Teller API refused the request (HTTP ${response.status}).`,
		);
	}

	return body;
}

async function fetchTellerAccountList(
	credentials: TellerStoredCredentials,
	deps: SafeFetchDeps,
	authFailureKind: "setup" | "auth",
): Promise<TellerAccount[]> {
	const body = await tellerGet("/accounts", credentials, deps, authFailureKind);
	const parsed = tellerAccountsSchema.safeParse(body);
	if (!parsed.success) {
		throw new BankSyncProviderError(
			"provider",
			"The Teller API sent an account list OpenBudget could not read",
		);
	}
	return parsed.data;
}

function toMinor(raw: string, currency: string): Minor {
	const value = parseImportAmount(raw, currency);
	if (value === null) {
		throw new BankSyncProviderError(
			"provider",
			"Teller reported an amount OpenBudget could not read",
		);
	}
	return value;
}

function isCreditAccount(account: Pick<TellerAccount, "type">): boolean {
	return account.type === "credit";
}

async function fetchAccountBalance(
	account: TellerAccount,
	balanceDate: Day,
	credentials: TellerStoredCredentials,
	deps: SafeFetchDeps,
): Promise<ProviderAccount> {
	const body = await tellerGet(
		`/accounts/${encodeURIComponent(account.id)}/balances`,
		credentials,
		deps,
		"auth",
	);
	const parsed = tellerBalancesSchema.safeParse(body);
	if (
		!parsed.success ||
		(parsed.data.ledger == null && parsed.data.available == null)
	) {
		throw new BankSyncProviderError(
			"provider",
			"The Teller API sent a balance response OpenBudget could not read",
		);
	}
	const rawBalance = parsed.data.ledger ?? parsed.data.available ?? "0";
	const rawMinor = toMinor(rawBalance, account.currency);
	const balance = isCreditAccount(account) ? negateMinor(rawMinor) : rawMinor;
	const availableBalance =
		parsed.data.available != null
			? toMinor(parsed.data.available, account.currency)
			: null;
	return {
		externalAccountId: account.id,
		name: account.name,
		institution: account.institution?.name?.trim() || null,
		currency: account.currency,
		balance,
		availableBalance,
		balanceDate,
	};
}

async function fetchAccountTransactions(
	account: TellerAccount,
	window: FetchRequest["window"],
	credentials: TellerStoredCredentials,
	deps: SafeFetchDeps,
): Promise<ProviderTransaction[]> {
	const invert = isCreditAccount(account);
	const transactions: ProviderTransaction[] = [];
	const seenIds = new Set<string>();
	let fromId: string | null = null;

	for (let pageIndex = 0; pageIndex < TELLER_MAX_PAGES; pageIndex += 1) {
		const params = new URLSearchParams({ count: String(TELLER_PAGE_SIZE) });
		if (window) {
			params.set("start_date", window.start);
			params.set("end_date", window.end);
		}
		if (fromId) {
			params.set("from_id", fromId);
		}
		const body = await tellerGet(
			`/accounts/${encodeURIComponent(account.id)}/transactions?${params.toString()}`,
			credentials,
			deps,
			"auth",
		);
		const parsed = tellerTransactionsSchema.safeParse(body);
		if (!parsed.success) {
			throw new BankSyncProviderError(
				"provider",
				"The Teller API sent a transactions response OpenBudget could not read",
			);
		}
		const page = parsed.data;
		if (page.length === 0) break;

		let unseenOnPage = 0;
		for (const row of page) {
			if (seenIds.has(row.id)) continue;
			seenIds.add(row.id);
			unseenOnPage += 1;
			if (!isValidDay(row.date)) {
				throw new BankSyncProviderError(
					"provider",
					"Teller reported an invalid transaction date",
				);
			}
			if (window && (row.date < window.start || row.date > window.end)) {
				continue;
			}
			const rawMinor = toMinor(row.amount, account.currency);
			transactions.push({
				externalTransactionId: row.id,
				externalAccountId: account.id,
				date: row.date,
				amount: invert ? negateMinor(rawMinor) : rawMinor,
				originalStatement: row.description?.trim() || null,
				payeeName: row.details?.counterparty?.name?.trim() || null,
				memo: null,
				pending: row.status === "pending",
			});
		}

		const last = page[page.length - 1];
		if (
			page.length < TELLER_PAGE_SIZE ||
			unseenOnPage === 0 ||
			(window && last.date < window.start) ||
			last.id === fromId
		) {
			break;
		}
		fromId = last.id;
	}

	return transactions;
}

export function createTellerProvider(
	deps: SafeFetchDeps = {},
): BankSyncProvider {
	async function verifyAndPack(rawSetupInput: string) {
		const { credentials, institutionName } = parseSetupInput(rawSetupInput);
		const accounts = await fetchTellerAccountList(credentials, deps, "setup");
		const institution =
			institutionName ??
			accounts.find((account) => account.institution?.name)?.institution
				?.name ??
			TELLER_ENVIRONMENT_LABELS[credentials.environment];
		return {
			credentials: JSON.stringify(credentials),
			displayName: `Teller (${institution})`,
		};
	}

	return {
		id: "teller",
		maxWindowDays: TELLER_MAX_WINDOW_DAYS,

		connect: verifyAndPack,

		async createReconnectSession({ credentials }) {
			const stored = parseTellerStoredCredentials(credentials);
			return {
				provider: "teller",
				applicationId: stored.applicationId ?? null,
				environment: stored.environment,
				enrollmentId: stored.enrollmentId,
			};
		},

		async reconnect({ existingCredentials, existingSyncState, setupInput }) {
			if (!setupInput) {
				throw new BankSyncProviderError(
					"setup",
					"Complete Teller Connect to reconnect this enrollment.",
				);
			}
			let mergedPayload = setupInput;
			let parsedJson: unknown;
			try {
				parsedJson = JSON.parse(setupInput);
			} catch {
				parsedJson = undefined;
			}
			const partial = tellerPartialReconnectSchema.safeParse(parsedJson);
			if (
				partial.success &&
				(!partial.data.certificate || !partial.data.privateKey)
			) {
				if (!existingCredentials) {
					throw new BankSyncProviderError(
						"auth",
						"The saved credentials can no longer be decrypted. Upload your PEM certificate and private key again to reconnect.",
					);
				}
				const stored = parseTellerStoredCredentials(existingCredentials);
				mergedPayload = JSON.stringify({
					applicationId: partial.data.applicationId ?? stored.applicationId,
					environment: partial.data.environment ?? stored.environment,
					enrollmentId: partial.data.enrollmentId ?? stored.enrollmentId,
					accessToken: partial.data.accessToken,
					certificate: partial.data.certificate ?? stored.certificate,
					privateKey: partial.data.privateKey ?? stored.privateKey,
					...(partial.data.institutionName
						? { institutionName: partial.data.institutionName }
						: {}),
				});
			}
			const { credentials } = await verifyAndPack(mergedPayload);
			return { credentials, nextSyncState: existingSyncState };
		},

		async fetch(req: FetchRequest): Promise<FetchResult> {
			const credentials = parseTellerStoredCredentials(req.credentials);
			const rawAccounts = await fetchTellerAccountList(
				credentials,
				deps,
				"auth",
			);
			const balanceDate: Day =
				req.window?.end ?? new Date().toISOString().slice(0, 10);
			const balanceAllowed = req.externalAccountIds
				? new Set(req.externalAccountIds)
				: null;
			const accounts: ProviderAccount[] = [];
			for (const account of rawAccounts) {
				if (balanceAllowed && !balanceAllowed.has(account.id)) continue;
				accounts.push(
					await fetchAccountBalance(account, balanceDate, credentials, deps),
				);
			}
			const transactions: ProviderTransaction[] = [];
			if (!req.balancesOnly) {
				const txAccountIds =
					req.transactionAccountIds ?? req.externalAccountIds;
				const allowed = txAccountIds ? new Set(txAccountIds) : null;
				for (const account of rawAccounts) {
					if (allowed && !allowed.has(account.id)) continue;
					transactions.push(
						...(await fetchAccountTransactions(
							account,
							req.window,
							credentials,
							deps,
						)),
					);
				}
			}
			return {
				accounts,
				transactions,
				nextSyncState: req.syncState,
				providerErrors: [],
			};
		},
	};
}
