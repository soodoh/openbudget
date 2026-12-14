/**
 * Reading `fx_rate_cache`: the synchronous side of FX valuation. Services value
 * Holdings inside synchronous SQLite work, so they read only cached rates;
 * `FxRateService` fills the cache from the network beforehand.
 */
import { and, desc, eq, lte } from "drizzle-orm";
import { budget, fxRateCache } from "@/db/schema";
import {
	defaultPriceResolver,
	type FxRateResolver,
	fxPairKey,
	type InvestmentValuationResolvers,
	type ResolvedFxRate,
} from "@/lib/investments/resolvers";
import { getTodayInTimezone } from "@/lib/planning/occurrences";
import type { DbExecutor } from "@/lib/services/payee-service";
import { readBudgetFrankfurterBaseUrl } from "./market-data-settings";

export interface CachedFxRate {
	rate: string;
	rateDate: string;
	providerDate: string | null;
	/** Set when a custom-server budget fell back to the instance's rate. */
	fromShared?: true;
}

/** The scope of the rows fetched from the instance's servers. */
export const SHARED_FX_SCOPE = "";

/**
 * The rows a budget writes: the instance's shared rows, or only those from
 * its own Frankfurter server. A budget never writes rows another budget reads.
 */
export function fxCacheScope(customFrankfurterBaseUrl: string | null): string {
	return customFrankfurterBaseUrl ?? SHARED_FX_SCOPE;
}

function readSharedFallback(
	db: DbExecutor,
	baseCurrency: string,
	quoteCurrency: string,
	valuationDate: string,
): (CachedFxRate & { fromShared: true }) | undefined {
	const shared = readCachedFxRate(
		db,
		SHARED_FX_SCOPE,
		baseCurrency,
		quoteCurrency,
		valuationDate,
		{ onOrBefore: true },
	);
	return shared && { ...shared, fromShared: true };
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

/**
 * The cached rate in `scope` for exactly `rateDate`, or with `onOrBefore`, the
 * most recent one on or before it.
 */
export function readCachedFxRate(
	db: DbExecutor,
	scope: string,
	baseCurrency: string,
	quoteCurrency: string,
	rateDate: string,
	{ onOrBefore = false }: { onOrBefore?: boolean } = {},
): CachedFxRate | undefined {
	return db
		.select({
			rate: fxRateCache.rate,
			rateDate: fxRateCache.rateDate,
			providerDate: fxRateCache.providerDate,
		})
		.from(fxRateCache)
		.where(
			and(
				eq(fxRateCache.customFrankfurterBaseUrl, scope),
				eq(fxRateCache.baseCurrency, baseCurrency),
				eq(fxRateCache.quoteCurrency, quoteCurrency),
				onOrBefore
					? lte(fxRateCache.rateDate, rateDate)
					: eq(fxRateCache.rateDate, rateDate),
			),
		)
		.orderBy(desc(fxRateCache.rateDate))
		.limit(1)
		.get();
}

/**
 * Resolves rates from `fx_rate_cache` for the budget's valuation date, from
 * the rows of the Frankfurter server the budget uses. Same currencies are `1`.
 * When that day has no rate (the providers were unreachable), the most recent
 * earlier rate is used and marked stale.
 */
export function createCachedFxRateResolver(
	db: DbExecutor,
	{ now = () => new Date() }: { now?: () => Date } = {},
): FxRateResolver {
	return {
		resolveRates(budgetId, requests) {
			const results = new Map<string, ResolvedFxRate>();
			let context: { valuationDate: string; scope: string } | null = null;
			for (const request of requests) {
				const base = request.baseCurrency.toUpperCase();
				const quote = request.quoteCurrency.toUpperCase();
				const key = fxPairKey(base, quote);
				if (results.has(key)) continue;
				if (base === quote) {
					results.set(key, { rate: "1" });
					continue;
				}
				context ??= {
					valuationDate: budgetValuationDate(db, budgetId, now()),
					scope: fxCacheScope(readBudgetFrankfurterBaseUrl(db, budgetId)),
				};
				const cached =
					readCachedFxRate(
						db,
						context.scope,
						base,
						quote,
						context.valuationDate,
						{ onOrBefore: true },
					) ??
					// A budget whose own server has never supplied this pair still
					// gets the instance's last rate rather than none, marked stale.
					// Reading the shared rows is safe; only writing them is not.
					(context.scope === SHARED_FX_SCOPE
						? undefined
						: readSharedFallback(db, base, quote, context.valuationDate));
				const stale =
					cached !== undefined &&
					(cached.rateDate !== context.valuationDate || cached.fromShared);
				results.set(
					key,
					cached
						? {
								rate: cached.rate,
								asOf: cached.providerDate ?? cached.rateDate,
								stale,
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
