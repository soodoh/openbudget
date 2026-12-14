/**
 * Reading `fx_rate_cache`: the synchronous side of FX valuation. Services value
 * Holdings inside synchronous SQLite work, so they read only cached rates;
 * `FxRateService` fills the cache from the network beforehand.
 */
import { and, desc, eq, lte } from "drizzle-orm";
import { budget, fxRateCache } from "@/db/schema";
import type { FxRateSource } from "@/lib/contracts/common";
import {
	defaultPriceResolver,
	type FxRateResolver,
	fxPairKey,
	type InvestmentValuationResolvers,
	type ResolvedFxRate,
} from "@/lib/investments/resolvers";
import { getTodayInTimezone } from "@/lib/planning/occurrences";
import type { DbExecutor } from "@/lib/services/payee-service";

export interface CachedFxRate {
	rate: string;
	rateDate: string;
	source: FxRateSource;
}

/** The valuation date for a budget: today in its timezone. */
export function budgetValuationDate(
	db: DbExecutor,
	budgetId: string,
	now: Date,
): string {
	const row = db
		.select({ timezone: budget.timezone })
		.from(budget)
		.where(eq(budget.id, budgetId))
		.get();
	try {
		return getTodayInTimezone(row?.timezone ?? "UTC", now);
	} catch {
		return getTodayInTimezone("UTC", now);
	}
}

/** The cached rate for exactly `rateDate`, if any. */
export function readCachedFxRate(
	db: DbExecutor,
	baseCurrency: string,
	quoteCurrency: string,
	rateDate: string,
): CachedFxRate | undefined {
	return db
		.select({
			rate: fxRateCache.rate,
			rateDate: fxRateCache.rateDate,
			source: fxRateCache.source,
		})
		.from(fxRateCache)
		.where(
			and(
				eq(fxRateCache.baseCurrency, baseCurrency),
				eq(fxRateCache.quoteCurrency, quoteCurrency),
				eq(fxRateCache.rateDate, rateDate),
			),
		)
		.get();
}

/** The most recent cached rate on or before `rateDate`, if any. */
export function readLatestCachedFxRate(
	db: DbExecutor,
	baseCurrency: string,
	quoteCurrency: string,
	rateDate: string,
): CachedFxRate | undefined {
	return db
		.select({
			rate: fxRateCache.rate,
			rateDate: fxRateCache.rateDate,
			source: fxRateCache.source,
		})
		.from(fxRateCache)
		.where(
			and(
				eq(fxRateCache.baseCurrency, baseCurrency),
				eq(fxRateCache.quoteCurrency, quoteCurrency),
				lte(fxRateCache.rateDate, rateDate),
			),
		)
		.orderBy(desc(fxRateCache.rateDate))
		.limit(1)
		.get();
}

/**
 * Resolves rates from `fx_rate_cache` for the budget's valuation date. Same
 * currencies are `1`. When that day has no rate (the providers were
 * unreachable), the most recent earlier rate is used and marked stale.
 */
export function createCachedFxRateResolver(
	db: DbExecutor,
	{ now = () => new Date() }: { now?: () => Date } = {},
): FxRateResolver {
	return {
		resolveRates(budgetId, requests) {
			const results = new Map<string, ResolvedFxRate>();
			let valuationDate: string | null = null;
			for (const request of requests) {
				const base = request.baseCurrency.toUpperCase();
				const quote = request.quoteCurrency.toUpperCase();
				const key = fxPairKey(base, quote);
				if (results.has(key)) continue;
				if (base === quote) {
					results.set(key, { rate: "1" });
					continue;
				}
				valuationDate ??= budgetValuationDate(db, budgetId, now());
				const cached = readLatestCachedFxRate(db, base, quote, valuationDate);
				results.set(
					key,
					cached
						? {
								rate: cached.rate,
								asOf: cached.rateDate,
								source: cached.source,
								stale: cached.rateDate !== valuationDate,
							}
						: { rate: null },
				);
			}
			return results;
		},
	};
}

/** The resolvers services value Holdings with: manual prices and cached FX rates. */
export function createInvestmentValuationResolvers(
	db: DbExecutor,
	options: { now?: () => Date } = {},
): InvestmentValuationResolvers {
	return {
		priceResolver: defaultPriceResolver,
		fxRateResolver: createCachedFxRateResolver(db, options),
	};
}
