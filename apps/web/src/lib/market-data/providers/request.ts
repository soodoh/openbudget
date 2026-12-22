/** What the provider adapters share: requests, failures and price parsing. */
import {
	MARKET_DATA_PROVIDER_LABELS,
	type MarketDataProviderId,
} from "@/lib/contracts/common";
import {
	normalizeDecimalString,
	parseDecimal,
} from "@/lib/investments/decimal";
import { type SafeFetchDeps, safeFetch } from "@/lib/net/ssrf";
import type { ProviderQuote, ProviderQuotes } from "./types";

const REQUEST_TIMEOUT_MS = 10_000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}/;

/** A provider failure. Messages are fixed, so they never carry the API key. */
export class MarketDataProviderError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "MarketDataProviderError";
	}
}

/** The failure an HTTP status (or a provider's own error code) stands for. */
export function statusError(
	provider: MarketDataProviderId,
	status: number,
): MarketDataProviderError {
	const label = MARKET_DATA_PROVIDER_LABELS[provider];
	if (status === 401 || status === 403) {
		return new MarketDataProviderError(
			`${label} rejected the API key. Check the key and its plan.`,
		);
	}
	if (status === 429) {
		return new MarketDataProviderError(
			`${label}'s rate limit was reached. The remaining prices are fetched on a later refresh.`,
		);
	}
	return new MarketDataProviderError(
		`${label} answered with an error (${status}).`,
	);
}

export function unexpectedAnswer(
	provider: MarketDataProviderId,
): MarketDataProviderError {
	return new MarketDataProviderError(
		`${MARKET_DATA_PROVIDER_LABELS[provider]} sent an unexpected answer.`,
	);
}

/**
 * GETs JSON through `safeFetch`. The body is null when a failed request has no
 * JSON; a successful one without JSON throws, as does a network failure.
 */
export async function getProviderJson(
	provider: MarketDataProviderId,
	url: URL,
	secretHeader: { name: string; value: string },
	deps: SafeFetchDeps = {},
): Promise<{ status: number; ok: boolean; body: unknown }> {
	let response: Response;
	try {
		response = await safeFetch(
			url.toString(),
			{
				headers: {
					accept: "application/json",
					[secretHeader.name]: secretHeader.value,
				},
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			},
			deps,
			{ secretHeaders: [secretHeader.name] },
		);
	} catch {
		throw new MarketDataProviderError(
			`${MARKET_DATA_PROVIDER_LABELS[provider]} could not be reached.`,
		);
	}
	const { status, ok } = response;
	try {
		return { status, ok, body: await response.json() };
	} catch {
		if (ok) throw unexpectedAnswer(provider);
		return { status, ok, body: null };
	}
}

/**
 * Fetches `batches` in order, adding each one's prices to the result, until
 * all are done or one fails.
 */
export async function collectQuotes(
	batches: readonly string[][],
	fetchBatch: (
		symbols: string[],
		add: (symbol: string, quote: ProviderQuote) => void,
	) => Promise<void>,
): Promise<ProviderQuotes> {
	const quotes = new Map<string, ProviderQuote>();
	try {
		for (const batch of batches) {
			await fetchBatch(batch, (symbol, quote) => quotes.set(symbol, quote));
		}
	} catch (error) {
		if (!(error instanceof MarketDataProviderError)) throw error;
		return { quotes, error: error.message };
	}
	return { quotes, error: null };
}

export function inBatches(
	symbols: readonly string[],
	size: number,
): string[][] {
	const batches: string[][] = [];
	for (let i = 0; i < symbols.length; i += size) {
		batches.push(symbols.slice(i, i + size));
	}
	return batches;
}

/** A decimal string price, normalized, or null unless it is above zero. */
export function positiveDecimal(value: unknown): string | null {
	if (typeof value !== "string") return null;
	try {
		return parseDecimal(value).unscaled > 0n
			? normalizeDecimalString(value)
			: null;
	} catch {
		return null;
	}
}

export function dayOf(value: unknown): string | null {
	return typeof value === "string" ? (DAY_RE.exec(value)?.[0] ?? null) : null;
}

export function asRecord(value: unknown): Record<string, unknown> | null {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: null;
}
