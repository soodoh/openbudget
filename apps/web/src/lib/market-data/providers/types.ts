import type { MarketDataProviderId } from "@/lib/contracts/common";
import type { MarketQuote } from "@/lib/investments/resolvers";
import type { SafeFetchDeps } from "@/lib/net/ssrf";

export interface ProviderQuote extends MarketQuote {
	/** The `YYYY-MM-DD` day the provider says the price is from, if it says. */
	date: string | null;
}

export interface ProviderQuotes {
	/** Prices keyed by the requested symbol. Symbols the provider does not list are absent. */
	quotes: Map<string, ProviderQuote>;
	/**
	 * Why the provider stopped answering, or null. It is always one of our own
	 * messages: a provider's text could echo the API key. `quotes` holds
	 * whatever arrived before the failure.
	 */
	error: string | null;
}

/** A source of end-of-day prices for one kind of symbol. */
export interface MarketDataProvider {
	readonly id: MarketDataProviderId;
	/** The latest price of each distinct, upper-case symbol. Never throws for a provider failure. */
	fetchQuotes(symbols: readonly string[]): Promise<ProviderQuotes>;
}

export interface MarketDataProviderOptions {
	apiKey: string;
	fetchDeps?: SafeFetchDeps;
}
