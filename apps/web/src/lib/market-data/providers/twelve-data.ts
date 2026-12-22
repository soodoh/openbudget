import { formatDecimal, parseDecimal } from "@/lib/investments/decimal";
import {
	asRecord,
	collectQuotes,
	dayOf,
	getProviderJson,
	inBatches,
	positiveDecimal,
	statusError,
	unexpectedAnswer,
} from "./request";
import type {
	MarketDataProvider,
	MarketDataProviderOptions,
	ProviderQuote,
} from "./types";

const EOD_URL = "https://api.twelvedata.com/eod";
/** Each symbol costs a credit, and the free plan allows 8 credits a minute. */
const SYMBOLS_PER_REQUEST = 8;
const CURRENCY_RE = /^[A-Z]{3}$/;

/** Exchanges that quote in hundredths, and the currency they are hundredths of. */
const MINOR_UNIT_CURRENCIES: Record<string, string> = {
	GBp: "GBP",
	GBX: "GBP",
	ZAc: "ZAR",
	ZAC: "ZAR",
	ILA: "ILS",
};

/**
 * Twelve Data's end-of-day endpoint, for stocks and ETFs worldwide. A symbol
 * may name its exchange (`TRP:TSX`); without one, Twelve Data picks the listing.
 */
export function createTwelveDataProvider({
	apiKey,
	fetchDeps,
}: MarketDataProviderOptions): MarketDataProvider {
	const id = "twelve_data" as const;
	return {
		id,
		fetchQuotes(symbols) {
			// The endpoint separates symbols with commas.
			const listed = symbols.filter((symbol) => !/[\s,]/.test(symbol));
			return collectQuotes(
				inBatches(listed, SYMBOLS_PER_REQUEST),
				async (batch, add) => {
					const url = new URL(EOD_URL);
					url.searchParams.set("symbol", batch.join(","));
					const { status, ok, body } = await getProviderJson(
						id,
						url,
						{ name: "authorization", value: `apikey ${apiKey}` },
						fetchDeps,
					);
					const answer = asRecord(body);
					const code = errorCode(answer) ?? (ok ? null : status);
					if (code !== null) {
						if (isSymbolProblem(code, batch.length)) return;
						throw statusError(id, code);
					}
					if (!answer) throw unexpectedAnswer(id);
					// One symbol gets a bare answer; several get one keyed by symbol.
					for (const symbol of batch) {
						const entry =
							batch.length === 1 ? answer : asRecord(answer[symbol]);
						const entryCode = errorCode(entry);
						if (entryCode === 401 || entryCode === 429) {
							throw statusError(id, entryCode);
						}
						const quote = entryCode === null ? toQuote(entry) : null;
						if (quote) add(symbol, quote);
					}
				},
			);
		},
	};
}

/** Twelve Data reports errors as `{ status: "error", code }`, even with HTTP 200. */
function errorCode(entry: Record<string, unknown> | null): number | null {
	if (entry?.status !== "error") return null;
	return typeof entry.code === "number" ? entry.code : 500;
}

/**
 * Whether an error for a whole request is about its symbols: unknown ones, or
 * a single one the key's plan does not cover.
 */
function isSymbolProblem(code: number, symbolCount: number): boolean {
	return code === 400 || code === 404 || (code === 403 && symbolCount === 1);
}

function toQuote(entry: Record<string, unknown> | null): ProviderQuote | null {
	const close = positiveDecimal(entry?.close);
	if (close === null || typeof entry?.currency !== "string") return null;
	const date = dayOf(entry.datetime);
	const mainCurrency = MINOR_UNIT_CURRENCIES[entry.currency];
	if (mainCurrency) {
		const { unscaled, scale } = parseDecimal(close);
		return {
			price: formatDecimal({ unscaled, scale: scale + 2 }),
			currency: mainCurrency,
			date,
		};
	}
	const currency = entry.currency.toUpperCase();
	return CURRENCY_RE.test(currency) ? { price: close, currency, date } : null;
}
