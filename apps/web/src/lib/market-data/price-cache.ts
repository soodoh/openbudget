/**
 * Reading and writing `market_price_cache`: the synchronous side of market
 * prices, as `fx-cache.ts` is for FX Rates. `PriceRefreshService` fills it from
 * the network. Rows are shared by every Budget on the instance: they come only
 * from the providers' own servers, so no Budget can set another one's prices.
 *
 * Bank Sync also keeps institution prices here. An Owner chooses the bank, and
 * a sandbox one reports whatever they like, so each of those rows prices only
 * the synced Holding it was reported for.
 */
import { and, desc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import {
	financialAccount,
	investmentHolding,
	marketPriceCache,
} from "@/db/schema";
import {
	type AssetKind,
	addDays,
	assetKindForAssetClass,
	BANK_SYNC_PROVIDERS,
	type BankSyncProviderId,
	type Day,
	type InvestmentAssetClass,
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

type DatedQuote = MarketQuote & { priceDate: Day; providerDate: Day | null };

/** Each provider's most recent cached price on or before `priceDate`. */
function readLatestPrices(
	db: DbExecutor,
	{ symbol, assetKind }: MarketSymbol,
	priceDate: Day,
): DatedQuote[] {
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

/**
 * Keeps the institution's own price of a synced Holding, under the day it is
 * from (`asOf`, or today). A later sync replaces that day's price. Does nothing
 * when a Market Data Provider's price of the symbol is at least as recent.
 */
export function cacheInstitutionPrice(
	db: DbExecutor,
	{
		provider,
		externalHoldingId,
		symbol,
		assetClass,
		price,
		currency,
		asOf,
		today,
		fetchedAt,
	}: {
		provider: BankSyncProviderId;
		externalHoldingId: string;
		symbol: string | null;
		assetClass: InvestmentAssetClass;
		/** Exact decimal, in major units of `currency`. */
		price: string;
		currency: string;
		asOf: Day | null;
		today: Day;
		fetchedAt: Date;
	},
): void {
	const priceDate = asOf && asOf < today ? asOf : today;
	const assetKind = assetKindForAssetClass(assetClass);
	if (
		symbol !== null &&
		readLatestPrices(
			db,
			{ symbol: normalizeSymbol(symbol), assetKind },
			today,
		).some((row) => row.priceDate >= priceDate)
	) {
		return;
	}
	const values = {
		providerDate: asOf,
		closePrice: price,
		currency,
		fetchedAt,
	};
	db.insert(marketPriceCache)
		.values({
			id: generateId(),
			symbol: externalHoldingId,
			assetKind,
			provider,
			priceDate,
			...values,
		})
		.onConflictDoUpdate({
			target: [
				marketPriceCache.symbol,
				marketPriceCache.assetKind,
				marketPriceCache.provider,
				marketPriceCache.priceDate,
			],
			set: values,
		})
		.run();
}

/** The institution's latest price of a synced Holding on or before `priceDate`. */
export function readInstitutionPrice(
	db: DbExecutor,
	externalHoldingId: string,
	priceDate: Day,
): DatedQuote | undefined {
	return db
		.select({
			price: marketPriceCache.closePrice,
			currency: marketPriceCache.currency,
			priceDate: marketPriceCache.priceDate,
			providerDate: marketPriceCache.providerDate,
		})
		.from(marketPriceCache)
		.where(
			and(
				eq(marketPriceCache.symbol, externalHoldingId),
				inArray(marketPriceCache.provider, [...BANK_SYNC_PROVIDERS]),
				lte(marketPriceCache.priceDate, priceDate),
			),
		)
		.orderBy(desc(marketPriceCache.priceDate), desc(marketPriceCache.fetchedAt))
		.limit(1)
		.get();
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
 * one quoting in the Holding's own currency is used. A synced Holding can also
 * use its institution's price, when that is more recent than any provider's.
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
					holding.manualPrice !== null
				) {
					continue;
				}
				valuationDate ??= budgetValuationDate(db, budgetId, now());
				const [market] =
					holding.symbol === null
						? []
						: readLatestPrices(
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
				const institution = holding.externalHoldingId
					? readInstitutionPrice(db, holding.externalHoldingId, valuationDate)
					: undefined;
				const best =
					institution && (!market || institution.priceDate > market.priceDate)
						? institution
						: market;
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
