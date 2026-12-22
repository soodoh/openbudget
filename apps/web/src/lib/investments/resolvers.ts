import type {
	HoldingPricingSource,
	InvestmentAssetClass,
	Minor,
} from "@/lib/contracts/common";

export interface PriceLookupHolding {
	id: string;
	symbol: string | null;
	assetClass: InvestmentAssetClass;
	quoteCurrency: string;
	pricingSource: HoldingPricingSource;
	manualPrice: Minor | null;
	/** Set on a Holding that Bank Sync wrote. */
	externalHoldingId?: string | null;
}

/** A provider's exact unit price, in major units of the currency it quotes. */
export interface MarketQuote {
	price: string;
	currency: string;
}

export interface ResolvedPrice {
	/**
	 * Unit price in the holding's `quoteCurrency` minor units, or `null` if
	 * unavailable or given as `quote` instead.
	 */
	unitPrice: Minor | null;
	/**
	 * The exact market price, when there is one. Valuation uses it at full
	 * precision, and converts it when its currency is not the holding's.
	 */
	quote?: MarketQuote;
	currency: string;
	source: HoldingPricingSource;
	asOf?: string | null;
}

/**
 * Seam for resolving per-unit prices for Investment Holdings.
 * Market Data provider slices implement this to supply cached EOD prices for
 * `pricingSource = "market"` holdings while preserving `manual` overrides.
 */
export interface PriceResolver {
	resolvePrices(
		budgetId: string,
		holdings: readonly PriceLookupHolding[],
	): ReadonlyMap<string, ResolvedPrice>;
}

export interface FxRateRequest {
	baseCurrency: string;
	quoteCurrency: string;
}

export interface ResolvedFxRate {
	/** Exact decimal string converting 1 major unit of `baseCurrency` into `quoteCurrency`, or `null` if unavailable. */
	rate: string | null;
	/** The `YYYY-MM-DD` day the rate is for. */
	asOf?: string | null;
	/** True when the rate is an older cached one, used because today's could not be fetched. */
	stale?: boolean;
}

/**
 * Seam for resolving FX conversion rates between a holding's `quoteCurrency`
 * and the Budget's currency. The FX slice implements this with cached rates.
 */
export interface FxRateResolver {
	resolveRates(
		budgetId: string,
		requests: readonly FxRateRequest[],
	): ReadonlyMap<string, ResolvedFxRate>;
}

export interface InvestmentValuationResolvers {
	priceResolver: PriceResolver;
	fxRateResolver: FxRateResolver;
}

export function fxPairKey(baseCurrency: string, quoteCurrency: string): string {
	return `${baseCurrency.toUpperCase()}:${quoteCurrency.toUpperCase()}`;
}

export const defaultPriceResolver: PriceResolver = {
	resolvePrices(_budgetId, holdings) {
		const results = new Map<string, ResolvedPrice>();
		for (const holding of holdings) {
			// A manual price is the holding's own price when the source is manual, and
			// an explicit override of the market price otherwise.
			if (holding.manualPrice !== null) {
				results.set(holding.id, {
					unitPrice: holding.manualPrice,
					currency: holding.quoteCurrency,
					source: "manual",
				});
			} else {
				results.set(holding.id, {
					unitPrice: null,
					currency: holding.quoteCurrency,
					source: holding.pricingSource,
				});
			}
		}
		return results;
	},
};

export const identityFxRateResolver: FxRateResolver = {
	resolveRates(_budgetId, requests) {
		const results = new Map<string, ResolvedFxRate>();
		for (const { baseCurrency, quoteCurrency } of requests) {
			const key = fxPairKey(baseCurrency, quoteCurrency);
			if (results.has(key)) continue;
			results.set(key, {
				rate:
					baseCurrency.toUpperCase() === quoteCurrency.toUpperCase()
						? "1"
						: null,
			});
		}
		return results;
	},
};

export const defaultInvestmentValuationResolvers: InvestmentValuationResolvers =
	{
		priceResolver: defaultPriceResolver,
		fxRateResolver: identityFxRateResolver,
	};
