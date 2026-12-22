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

const MARKETS_URL = "https://api.coingecko.com/api/v3/coins/markets";
const SYMBOLS_PER_REQUEST = 50;

/**
 * CoinGecko's Demo API, for cryptocurrencies in US dollars. Several coins can
 * share a symbol; `include_tokens=top` and the market-cap order pick the
 * largest one.
 */
export function createCoinGeckoDemoProvider({
	apiKey,
	fetchDeps,
}: MarketDataProviderOptions): MarketDataProvider {
	const id = "coingecko_demo" as const;
	return {
		id,
		fetchQuotes(symbols) {
			const listed = symbols.filter((symbol) => !/[\s,]/.test(symbol));
			return collectQuotes(
				inBatches(listed, SYMBOLS_PER_REQUEST),
				async (batch, add) => {
					const url = new URL(MARKETS_URL);
					url.searchParams.set("vs_currency", "usd");
					url.searchParams.set("symbols", batch.join(",").toLowerCase());
					url.searchParams.set("include_tokens", "top");
					url.searchParams.set("order", "market_cap_desc");
					url.searchParams.set("per_page", "250");
					const { status, ok, body } = await getProviderJson(
						id,
						url,
						{ name: "x-cg-demo-api-key", value: apiKey },
						fetchDeps,
					);
					if (!ok) throw statusError(id, status);
					if (!Array.isArray(body)) throw unexpectedAnswer(id);
					const remaining = new Set(batch);
					for (const coin of body.map(asRecord)) {
						const symbol =
							typeof coin?.symbol === "string"
								? coin.symbol.toUpperCase()
								: null;
						const price = rateNumberToDecimalString(coin?.current_price);
						// Only the largest coin counts, even when it has no price.
						if (symbol === null || !remaining.delete(symbol)) continue;
						if (price === null) continue;
						add(symbol, {
							price,
							currency: "USD",
							date: dayOf(coin?.last_updated),
						});
					}
				},
			);
		},
	};
}
