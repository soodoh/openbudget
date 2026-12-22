import type { MarketDataProviderId } from "@/lib/contracts/common";
import { createCoinGeckoDemoProvider } from "./coingecko-demo";
import { createTiingoProvider } from "./tiingo";
import { createTwelveDataProvider } from "./twelve-data";
import type { MarketDataProvider, MarketDataProviderOptions } from "./types";

export type {
	MarketDataProvider,
	MarketDataProviderOptions,
	ProviderQuote,
	ProviderQuotes,
} from "./types";

const FACTORIES: Record<
	MarketDataProviderId,
	(options: MarketDataProviderOptions) => MarketDataProvider
> = {
	tiingo: createTiingoProvider,
	twelve_data: createTwelveDataProvider,
	coingecko_demo: createCoinGeckoDemoProvider,
};

export function createMarketDataProvider(
	id: MarketDataProviderId,
	options: MarketDataProviderOptions,
): MarketDataProvider {
	return FACTORIES[id](options);
}
