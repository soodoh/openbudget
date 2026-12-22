/**
 * Reading and writing `market_price_cache`: the synchronous side of market
 * prices, as `fx-cache.ts` is for FX Rates. `PriceRefreshService` fills it from
 * the network. Rows are shared by every Budget on the instance: they come only
 * from the providers' own servers, so no Budget can set another one's prices.
 */
import { and, desc, eq, gte, isNotNull, lte, sql } from "drizzle-orm";
import {
	financialAccount,
	investmentHolding,
	marketPriceCache,
} from "@/db/schema";
import {
	type AssetKind,
	addDays,
	assetKindForAssetClass,
	type Day,
	MARKET_DATA_PROVIDER_ASSET_KINDS,
	MARKET_DATA_PROVIDERS,
	type MarketDataProviderId,
} from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import {
	defaultPriceResolver,
	type MarketQuote,
	type PriceResolver,
	type ResolvedPrice,
} from "@/lib/investments/resolvers";
import type { DbExecutor } from "@/lib/services/payee-service";
import { budgetValuationDate } from "./budget-valuation-date";
import type { ProviderQuote } from "./providers";

/** What one cached price is for. */
export interface MarketSymbol {
	symbol: string;
	assetKind: AssetKind;
}

/** How symbols are written in the cache and in requests. */
export function normalizeSymbol(symbol: string): string {
	return symbol.trim().toUpperCase();
}

export function marketSymbolKey({ symbol, assetKind }: MarketSymbol): string {
	return `${assetKind}:${symbol}`;
}

export function providersForAssetKind(
	assetKind: AssetKind,
): MarketDataProviderId[] {
	return MARKET_DATA_PROVIDERS.filter(
		(provider) => MARKET_DATA_PROVIDER_ASSET_KINDS[provider] === assetKind,
	);
}

/** Each provider's most recent cached price on or before `priceDate`. */
function readLatestPrices(
	db: DbExecutor,
	{ symbol, assetKind }: MarketSymbol,
	priceDate: Day,
): Array<MarketQuote & { priceDate: Day; providerDate: Day | null }> {
	return providersForAssetKind(assetKind).flatMap((provider) => {
		const row = db
			.select({
				price: marketPriceCache.closePrice,
				currency: marketPriceCache.currency,
				priceDate: marketPriceCache.priceDate,
				providerDate: marketPriceCache.providerDate,
			})
			.from(marketPriceCache)
			.where(
				and(
					eq(marketPriceCache.symbol, symbol),
					eq(marketPriceCache.assetKind, assetKind),
					eq(marketPriceCache.provider, provider),
					lte(marketPriceCache.priceDate, priceDate),
				),
			)
			.orderBy(desc(marketPriceCache.priceDate))
			.limit(1)
			.get();
		return row ? [row] : [];
	});
}

/** Whether any provider's price of the symbol is cached for exactly `priceDate`. */
export function hasCachedPrice(
	db: DbExecutor,
	symbol: MarketSymbol,
	priceDate: Day,
): boolean {
	return readLatestPrices(db, symbol, priceDate).some(
		(row) => row.priceDate === priceDate,
	);
}

export function cachePrice(
	db: DbExecutor,
	{ symbol, assetKind }: MarketSymbol,
	{
		provider,
		priceDate,
		quote,
		fetchedAt,
	}: {
		provider: MarketDataProviderId;
		priceDate: Day;
		quote: ProviderQuote;
		fetchedAt: Date;
	},
): void {
	db.insert(marketPriceCache)
		.values({
			id: generateId(),
			symbol,
			assetKind,
			provider,
			priceDate,
			providerDate: quote.date,
			closePrice: quote.price,
			currency: quote.currency,
			fetchedAt,
		})
		.onConflictDoNothing()
		.run();
}

/** How far back a price's currency still needs a daily FX Rate. */
const PRICE_CURRENCY_LOOKBACK_DAYS = 31;

/** The currencies recent market prices of the Budget's Holdings are quoted in. */
export function marketPriceCurrencies(
	db: DbExecutor,
	budgetId: string,
	valuationDate: Day,
): string[] {
	return db
		.selectDistinct({ currency: marketPriceCache.currency })
		.from(investmentHolding)
		.innerJoin(
			financialAccount,
			eq(financialAccount.id, investmentHolding.accountId),
		)
		.innerJoin(
			marketPriceCache,
			eq(
				marketPriceCache.symbol,
				sql`upper(trim(${investmentHolding.symbol}))`,
			),
		)
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				eq(investmentHolding.pricingSource, "market"),
				isNotNull(investmentHolding.symbol),
				lte(marketPriceCache.priceDate, valuationDate),
				gte(
					marketPriceCache.priceDate,
					addDays(valuationDate, -PRICE_CURRENCY_LOOKBACK_DAYS),
				),
			),
		)
		.all()
		.map(({ currency }) => currency);
}

/**
 * Prices Holdings from `market_price_cache`. A manual price always wins; only a
 * `pricingSource: "market"` Holding without one takes the most recent cached
 * price on or before the Budget's today. When two providers have that day, the
 * one quoting in the Holding's own currency is used.
 */
export function createCachedPriceResolver(
	db: DbExecutor,
	{ now = () => new Date() }: { now?: () => Date } = {},
): PriceResolver {
	return {
		resolvePrices(budgetId, holdings) {
			const results = new Map<string, ResolvedPrice>(
				defaultPriceResolver.resolvePrices(budgetId, holdings),
			);
			let valuationDate: Day | null = null;
			for (const holding of holdings) {
				if (
					holding.pricingSource !== "market" ||
					holding.manualPrice !== null ||
					holding.symbol === null
				) {
					continue;
				}
				valuationDate ??= budgetValuationDate(db, budgetId, now());
				const [best] = readLatestPrices(
					db,
					{
						symbol: normalizeSymbol(holding.symbol),
						assetKind: assetKindForAssetClass(holding.assetClass),
					},
					valuationDate,
				).sort(
					(a, b) =>
						b.priceDate.localeCompare(a.priceDate) ||
						Number(b.currency === holding.quoteCurrency.toUpperCase()) -
							Number(a.currency === holding.quoteCurrency.toUpperCase()),
				);
				if (!best) continue;
				results.set(holding.id, {
					unitPrice: null,
					quote: { price: best.price, currency: best.currency },
					currency: holding.quoteCurrency,
					source: "market",
					asOf: best.providerDate ?? best.priceDate,
				});
			}
			return results;
		},
	};
}
