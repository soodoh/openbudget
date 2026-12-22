import { rateNumberToDecimalString } from "@/lib/market-data/fx";
import {
	asRecord,
	collectQuotes,
	dayOf,
	getProviderJson,
	inBatches,
	statusError,
	unexpectedAnswer,
} from "./request";
import type { MarketDataProvider, MarketDataProviderOptions } from "./types";

const BASE_URL = "https://api.tiingo.com/tiingo/daily";
/** The endpoint takes one ticker, so this many requests run at a time. */
const CONCURRENT_REQUESTS = 5;
/**
 * Tiingo's US tickers, once the dot of a share class (`BRK.B`) is a dash. They
 * have a letter; the all-digit ones are its Chinese listings, which are quoted
 * in yuan or Hong Kong dollars.
 */
const TICKER_RE = /^(?=.*[A-Z])[A-Z0-9]+(?:-[A-Z0-9]+)*$/;

/**
 * Tiingo's end-of-day endpoint, for US-listed stocks, ETFs and mutual funds.
 * Its answer never names a currency, so only US tickers, quoted in US dollars,
 * are asked for. Any other symbol is left unpriced for another provider.
 */
export function createTiingoProvider({
	apiKey,
	fetchDeps,
}: MarketDataProviderOptions): MarketDataProvider {
	const id = "tiingo" as const;
	return {
		id,
		fetchQuotes(symbols) {
			const listed = symbols.filter((symbol) =>
				TICKER_RE.test(toTicker(symbol)),
			);
			return collectQuotes(
				inBatches(listed, CONCURRENT_REQUESTS),
				async (batch, add) => {
					const settled = await Promise.allSettled(
						batch.map(async (symbol) => {
							const { status, ok, body } = await getProviderJson(
								id,
								new URL(`${BASE_URL}/${toTicker(symbol)}/prices`),
								{ name: "authorization", value: `Token ${apiKey}` },
								fetchDeps,
							);
							if (status === 404) return;
							if (!ok) throw statusError(id, status);
							if (!Array.isArray(body)) throw unexpectedAnswer(id);
							const bar = asRecord(body.at(-1));
							const price = rateNumberToDecimalString(bar?.close);
							if (price === null) return;
							add(symbol, { price, currency: "USD", date: dayOf(bar?.date) });
						}),
					);
					// Every price of the batch is kept before the first failure ends it.
					for (const outcome of settled) {
						if (outcome.status === "rejected") throw outcome.reason;
					}
				},
			);
		},
	};
}

function toTicker(symbol: string): string {
	return symbol.replaceAll(".", "-");
}
