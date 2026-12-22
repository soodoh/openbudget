/**
 * SimpleFIN Protocol v2 adapter (https://www.simplefin.org/protocol.html).
 *
 * A Setup Token is a base64 claim URL; POSTing to it once returns an Access
 * URL with Basic Auth credentials embedded. The Access URL is the connection's
 * credentials. Any HTTPS SimpleFIN v2 server is accepted after SSRF checks.
 * Dates are converted at this boundary as UTC days.
 */
import { z } from "zod";
import type {
	BankSyncProvider,
	FetchRequest,
	FetchResult,
	ProviderAccount,
	ProviderErrorMessage,
	ProviderTransaction,
} from "@/lib/bank-sync/types";
import { BankSyncProviderError } from "@/lib/bank-sync/types";
import type { Day, Minor } from "@/lib/contracts/common";
import {
	assertPublicHttpsUrl,
	type SafeFetchDeps,
	safeFetch,
	UnsafeUrlError,
} from "@/lib/net/ssrf";
import { parseImportAmount } from "@/lib/services/import-service";

/** SimpleFIN bridges serve at most 90 days of history per request. */
export const SIMPLEFIN_MAX_WINDOW_DAYS = 90;

const BASE64 = /^[A-Za-z0-9+/_-]+={0,2}$/;
const DAY_MS = 86_400_000;

const epochSeconds = z.number().int().nonnegative();
const transactionSchema = z.object({
	id: z.string().min(1),
	posted: epochSeconds,
	amount: z.string(),
	description: z.string().nullish(),
	payee: z.string().nullish(),
	memo: z.string().nullish(),
	transacted_at: epochSeconds.nullish(),
	pending: z.boolean().nullish(),
});
const accountSetSchema = z.object({
	errlist: z
		.array(
			z.object({
				code: z.string(),
				msg: z.string(),
				conn_id: z.string().nullish(),
				account_id: z.string().nullish(),
			}),
		)
		.default([]),
	connections: z
		.array(z.object({ conn_id: z.string(), name: z.string() }))
		.default([]),
	accounts: z.array(
		z.object({
			id: z.string().min(1),
			name: z.string(),
			conn_id: z.string().nullish(),
			currency: z.string(),
			balance: z.string(),
			"available-balance": z.string().nullish(),
			"balance-date": epochSeconds,
			transactions: z.array(transactionSchema).nullish(),
		}),
	),
});
type AccountSet = z.infer<typeof accountSetSchema>;

function epochToDay(seconds: number): Day {
	return new Date(seconds * 1000).toISOString().slice(0, 10);
}

function dayToEpoch(day: Day): number {
	return Date.parse(`${day}T00:00:00Z`) / 1000;
}

function toMinor(raw: string, currency: string): Minor {
	const value = parseImportAmount(raw, currency);
	if (value === null) {
		throw new BankSyncProviderError(
			"provider",
			"SimpleFIN reported an amount OpenBudget could not read",
		);
	}
	return value;
}

function setupError(message: string): BankSyncProviderError {
	return new BankSyncProviderError("setup", message);
}

function decodeSetupToken(token: string): string {
	const trimmed = token.trim();
	const invalid = setupError(
		"This is not a SimpleFIN Setup Token. Copy the whole token from your SimpleFIN bridge.",
	);
	if (!BASE64.test(trimmed)) throw invalid;
	const decoded = Buffer.from(trimmed, "base64").toString("utf8").trim();
	if (!URL.canParse(decoded)) throw invalid;
	return decoded;
}

/** Calls `safeFetch`, turning every failure into a provider error. */
async function request(
	url: string,
	init: RequestInit,
	deps: SafeFetchDeps,
	unsafeKind: "setup" | "provider",
): Promise<Response> {
	try {
		return await safeFetch(url, init, deps);
	} catch (error) {
		if (error instanceof UnsafeUrlError) {
			throw new BankSyncProviderError(unsafeKind, error.message);
		}
		// Network errors can echo the URL, so never pass their message on.
		throw new BankSyncProviderError(
			"transient",
			"Could not reach the SimpleFIN server. Try again later.",
		);
	}
}

function statusError(status: number): BankSyncProviderError {
	if (status === 402) {
		return new BankSyncProviderError(
			"provider",
			"SimpleFIN reports that payment is required for this connection",
		);
	}
	if (status === 429 || status >= 500) {
		return new BankSyncProviderError(
			"transient",
			`The SimpleFIN server is unavailable (HTTP ${status}). Try again later.`,
		);
	}
	return new BankSyncProviderError(
		"provider",
		`The SimpleFIN server refused the request (HTTP ${status})`,
	);
}

function mapAccountSet(set: AccountSet): Omit<FetchResult, "nextSyncState"> {
	const institutions = new Map(
		set.connections.map((connection) => [connection.conn_id, connection.name]),
	);
	const accounts: ProviderAccount[] = [];
	const transactions: ProviderTransaction[] = [];
	for (const account of set.accounts) {
		accounts.push({
			externalAccountId: account.id,
			name: account.name,
			institution: institutions.get(account.conn_id ?? "") ?? null,
			currency: account.currency,
			balance: toMinor(account.balance, account.currency),
			availableBalance: account["available-balance"]
				? toMinor(account["available-balance"], account.currency)
				: null,
			balanceDate: epochToDay(account["balance-date"]),
		});
		for (const row of account.transactions ?? []) {
			const pending = row.pending === true || row.posted === 0;
			transactions.push({
				externalTransactionId: row.id,
				externalAccountId: account.id,
				date: epochToDay(
					row.posted > 0 ? row.posted : (row.transacted_at ?? row.posted),
				),
				amount: toMinor(row.amount, account.currency),
				originalStatement: row.description?.trim() || null,
				payeeName: row.payee?.trim() || null,
				memo: row.memo?.trim() || null,
				pending,
			});
		}
	}
	const providerErrors = set.errlist.map(
		(entry): ProviderErrorMessage => ({
			code: entry.code,
			message: entry.msg,
			...(entry.account_id ? { externalAccountId: entry.account_id } : {}),
		}),
	);
	return { accounts, transactions, providerErrors };
}

function accountsUrl(credentials: string, req: FetchRequest): string {
	if (!URL.canParse(credentials)) {
		throw new BankSyncProviderError(
			"auth",
			"The saved SimpleFIN credentials are unreadable. Reconnect SimpleFIN.",
		);
	}
	const url = new URL(credentials);
	url.pathname = `${url.pathname.replace(/\/+$/, "")}/accounts`;
	url.search = "";
	url.searchParams.set("version", "2");
	if (req.balancesOnly) {
		url.searchParams.set("balances-only", "1");
	} else {
		url.searchParams.set("pending", "1");
		if (req.window) {
			url.searchParams.set("start-date", String(dayToEpoch(req.window.start)));
			// end-date is exclusive, so ask for the day after the window ends.
			url.searchParams.set(
				"end-date",
				String(dayToEpoch(req.window.end) + DAY_MS / 1000),
			);
		}
	}
	for (const id of req.externalAccountIds ?? []) {
		url.searchParams.append("account", id);
	}
	return url.toString();
}

export function createSimpleFinProvider(
	deps: SafeFetchDeps = {},
): BankSyncProvider {
	return {
		id: "simplefin",
		maxWindowDays: SIMPLEFIN_MAX_WINDOW_DAYS,

		async connect(setupToken) {
			const claimUrl = decodeSetupToken(setupToken);
			const response = await request(
				claimUrl,
				{ method: "POST", headers: { "content-length": "0" } },
				deps,
				"setup",
			);
			if (response.status === 403) {
				throw setupError(
					"This Setup Token is invalid or has already been used. Create a new one in SimpleFIN.",
				);
			}
			if (!response.ok) throw statusError(response.status);
			const accessUrl = (await response.text()).trim();
			const unusable = new BankSyncProviderError(
				"provider",
				"The SimpleFIN server returned an unusable Access URL",
			);
			if (!URL.canParse(accessUrl)) throw unusable;
			const parsed = new URL(accessUrl);
			if (!parsed.username || !parsed.password) throw unusable;
			try {
				await assertPublicHttpsUrl(parsed, deps.lookup);
			} catch (error) {
				if (error instanceof UnsafeUrlError) throw unusable;
				throw error;
			}
			return {
				credentials: accessUrl,
				displayName: `SimpleFIN (${parsed.hostname})`,
			};
		},

		async fetch(req) {
			const response = await request(
				accountsUrl(req.credentials, req),
				{ method: "GET", headers: { accept: "application/json" } },
				deps,
				"provider",
			);
			if (response.status === 403) {
				throw new BankSyncProviderError(
					"auth",
					"SimpleFIN rejected the saved credentials. Reconnect SimpleFIN with a new Setup Token.",
				);
			}
			if (!response.ok) throw statusError(response.status);
			let body: unknown;
			try {
				body = await response.json();
			} catch {
				body = undefined;
			}
			const parsed = accountSetSchema.safeParse(body);
			if (!parsed.success) {
				throw new BankSyncProviderError(
					"provider",
					"The SimpleFIN server sent a response OpenBudget could not read",
				);
			}
			const authFailure = parsed.data.errlist.find(
				(entry) => entry.code === "gen.auth",
			);
			if (authFailure) {
				throw new BankSyncProviderError(
					"auth",
					"SimpleFIN rejected the saved credentials. Reconnect SimpleFIN with a new Setup Token.",
				);
			}
			const mapped = mapAccountSet(parsed.data);
			const txScope = req.transactionAccountIds ?? req.externalAccountIds;
			const allowedTxAccounts = txScope ? new Set(txScope) : null;
			const transactions = allowedTxAccounts
				? mapped.transactions.filter((row) =>
						allowedTxAccounts.has(row.externalAccountId),
					)
				: mapped.transactions;
			return { ...mapped, transactions, nextSyncState: req.syncState };
		},
	};
}
