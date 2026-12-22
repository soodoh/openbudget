/**
 * Pluggable FX rate providers for converting foreign-currency **Holdings**
 * into the Budget's currency. Both providers need no API key, and both reach
 * their servers only through `safeFetch`, so a configured base URL can never
 * point at a private or loopback address.
 */
import type { FxRateSource } from "@/lib/contracts/common";
import { normalizeDecimalString } from "@/lib/investments/decimal";
import { type SafeFetchDeps, safeFetch } from "@/lib/net/ssrf";

/** `latest`, or a historical day as `YYYY-MM-DD`. */
export type FxRateDate = "latest" | string;

export interface FxRateQuery {
	baseCurrency: string;
	quoteCurrencies: readonly string[];
	date: FxRateDate;
}

export interface FxRateQuote {
	/**
	 * Exact decimal rates, keyed by quote currency, for one major unit of the
	 * base currency. Currencies the provider does not list are absent.
	 */
	rates: Map<string, string>;
	/**
	 * The `YYYY-MM-DD` day the provider says the rates are for (for `latest`,
	 * often an earlier working day), or null when it does not say.
	 */
	date: string | null;
}

export interface FxRateProvider {
	readonly source: FxRateSource;
	/**
	 * Rates for one base currency. Any failure (network, timeout, non-2xx,
	 * malformed body, unsafe URL) throws `FxRateProviderError`.
	 */
	fetchRates(query: FxRateQuery): Promise<FxRateQuote>;
}

export class FxRateProviderError extends Error {
	constructor(
		readonly source: FxRateSource,
		message: string,
	) {
		super(message);
		this.name = "FxRateProviderError";
	}
}

export const EXCHANGERATE_API_BASE_URL = "https://open.er-api.com";
/** Short, because a page load waits for it; failures back off (`FxRateService`). */
const FX_REQUEST_TIMEOUT_MS = 5_000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;

/**
 * A JSON number as an exact, plain decimal string (`6.5e-7` -> `"0.00000065"`),
 * or null when it is not a positive finite number.
 */
export function rateNumberToDecimalString(value: unknown): string | null {
	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
		return null;
	}
	const text = value.toString();
	const match = /^(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
	if (!match) return normalizeDecimalString(text);
	const [, intPart, fracPart = "", expText] = match;
	const digits = `${intPart}${fracPart}`;
	const pointAt = intPart.length + Number(expText);
	if (pointAt <= 0) {
		return normalizeDecimalString(`0.${"0".repeat(-pointAt)}${digits}`);
	}
	if (pointAt >= digits.length) {
		return normalizeDecimalString(
			`${digits}${"0".repeat(pointAt - digits.length)}`,
		);
	}
	return normalizeDecimalString(
		`${digits.slice(0, pointAt)}.${digits.slice(pointAt)}`,
	);
}

function pickRates(
	rates: unknown,
	quoteCurrencies: readonly string[],
): Map<string, string> | null {
	if (typeof rates !== "object" || rates === null || Array.isArray(rates)) {
		return null;
	}
	const record = rates as Record<string, unknown>;
	const picked = new Map<string, string>();
	for (const quote of quoteCurrencies) {
		const rate = rateNumberToDecimalString(record[quote]);
		if (rate !== null) picked.set(quote, rate);
	}
	return picked;
}

async function getJson(
	source: FxRateSource,
	url: string,
	deps: SafeFetchDeps,
): Promise<unknown> {
	let response: Response;
	try {
		response = await safeFetch(
			url,
			{
				headers: { accept: "application/json" },
				signal: AbortSignal.timeout(FX_REQUEST_TIMEOUT_MS),
			},
			deps,
		);
	} catch (error) {
		throw new FxRateProviderError(
			source,
			error instanceof Error ? error.message : "FX request failed",
		);
	}
	if (!response.ok) {
		throw new FxRateProviderError(
			source,
			`FX server answered ${response.status}`,
		);
	}
	try {
		return await response.json();
	} catch {
		throw new FxRateProviderError(source, "FX server sent invalid JSON");
	}
}

function assertQuery(source: FxRateSource, query: FxRateQuery): void {
	if (
		!CURRENCY_RE.test(query.baseCurrency) ||
		query.quoteCurrencies.some((quote) => !CURRENCY_RE.test(quote))
	) {
		throw new FxRateProviderError(source, "Invalid currency code");
	}
	if (query.date !== "latest" && !DAY_RE.test(query.date)) {
		throw new FxRateProviderError(source, "Invalid rate date");
	}
}

function dayOrNull(value: unknown): string | null {
	return typeof value === "string" && DAY_RE.test(value) ? value : null;
}

/**
 * The default zero-key provider: Frankfurter's `/v1/latest` and `/v1/{date}`
 * (the working day closest to `date`). `baseUrl` is already normalized
 * (`normalizeHttpsBaseUrl`): HTTPS, no trailing slash.
 */
export function createFrankfurterFxRateProvider({
	baseUrl,
	deps = {},
}: {
	baseUrl: string;
	deps?: SafeFetchDeps;
}): FxRateProvider {
	const source = "frankfurter" as const;
	return {
		source,
		async fetchRates(query) {
			assertQuery(source, query);
			const url = new URL(`${baseUrl}/v1/${query.date}`);
			url.searchParams.set("base", query.baseCurrency);
			url.searchParams.set("symbols", query.quoteCurrencies.join(","));
			const body = (await getJson(source, url.toString(), deps)) as {
				rates?: unknown;
				date?: unknown;
			} | null;
			const rates = pickRates(body?.rates, query.quoteCurrencies);
			if (!rates) {
				throw new FxRateProviderError(source, "FX server sent no rates");
			}
			return { rates, date: dayOrNull(body?.date) };
		},
	};
}

/**
 * The fallback zero-key provider: ExchangeRate-API's Open Access endpoint,
 * which has only the latest daily rates.
 */
export function createExchangeRateApiFxRateProvider({
	baseUrl = EXCHANGERATE_API_BASE_URL,
	deps = {},
}: {
	baseUrl?: string;
	deps?: SafeFetchDeps;
} = {}): FxRateProvider {
	const source = "exchangerate_api" as const;
	return {
		source,
		async fetchRates(query) {
			assertQuery(source, query);
			if (query.date !== "latest") {
				throw new FxRateProviderError(
					source,
					"ExchangeRate-API Open Access has no historical rates",
				);
			}
			const body = (await getJson(
				source,
				`${baseUrl}/v6/latest/${query.baseCurrency}`,
				deps,
			)) as {
				result?: unknown;
				rates?: unknown;
				time_last_update_unix?: unknown;
			} | null;
			if (body?.result !== "success") {
				throw new FxRateProviderError(source, "FX server reported an error");
			}
			const rates = pickRates(body.rates, query.quoteCurrencies);
			if (!rates) {
				throw new FxRateProviderError(source, "FX server sent no rates");
			}
			const updated = body.time_last_update_unix;
			return {
				rates,
				date:
					typeof updated === "number" && Number.isFinite(updated)
						? new Date(updated * 1000).toISOString().slice(0, 10)
						: null,
			};
		},
	};
}
