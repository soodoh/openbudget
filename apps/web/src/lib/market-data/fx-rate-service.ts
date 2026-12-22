/**
 * Filling `fx_rate_cache` from the network: Frankfurter first, then
 * ExchangeRate-API for whatever Frankfurter failed on or does not list.
 * Cached rows are never fetched again that day, and concurrent refreshes share
 * one request per currency. A budget pointed at its own Frankfurter server
 * caches into rows keyed by that server (`fxCacheScope`), never the shared ones.
 */
import { eq } from "drizzle-orm";
import {
	budget,
	financialAccount,
	fxRateCache,
	investmentHolding,
} from "@/db/schema";
import { generateId } from "@/lib/id";
import { type FxRateRequest, fxPairKey } from "@/lib/investments/resolvers";
import type { SafeFetchDeps } from "@/lib/net/ssrf";
import type { DbExecutor } from "@/lib/services/payee-service";
import { budgetValuationDate } from "./budget-valuation-date";
import {
	createExchangeRateApiFxRateProvider,
	createFrankfurterFxRateProvider,
	type FxRateProvider,
	type FxRateQuote,
} from "./fx";
import { fxCacheScope, readCachedFxRate } from "./fx-cache";
import { readBudgetFrankfurterBaseUrl } from "./market-data-settings";
import { marketPriceCurrencies } from "./price-cache";

export interface FxRateServiceOptions {
	/** The instance's Frankfurter base URL, read only when a request is needed. */
	instanceFrankfurterBaseUrl: () => string;
	fetchDeps?: SafeFetchDeps;
	now?: () => Date;
	/** Builds the providers to try, in order, for one Frankfurter base URL. */
	providers?: (frankfurterBaseUrl: string) => readonly FxRateProvider[];
}

export interface EnsureFxRatesOptions {
	/** The `YYYY-MM-DD` day the rates are cached under. */
	rateDate: string;
	/** Fetch the providers' latest rates for `rateDate` (today) instead of that historical day. */
	latest?: boolean;
	/**
	 * The budget's own Frankfurter server, or null for the instance's. The
	 * rates are fetched from it and cached only for budgets that use it.
	 */
	customFrankfurterBaseUrl?: string | null;
}

/** What the services that value Holdings need: caching today's rates for a budget. */
export type FxRateRefresher = Pick<FxRateService, "refreshBudgetRates">;

/** How long a rate no provider could supply waits before it is requested again. */
export const FX_RETRY_BACKOFF_MS = 10 * 60 * 1000;

/** Fetch state every service instance on one database shares. */
interface FxFetchState {
	/** Requests in flight, keyed by what they fetch. */
	inFlight: Map<string, Promise<void>>;
	/** When each failed fetch (keyed like `inFlight`) may be tried again, in epoch ms. */
	retryAfter: Map<string, number>;
}

// The server bundle can carry this module in more than one chunk (one per
// service and route), so the state is kept on a global, as the instance
// configuration is. It is per database: a fetch writes into one database's
// cache, so separate databases (such as parallel tests) never share one.
const FX_SHARED_STATE = Symbol.for("openbudget.fxRateServiceState");
const sharedHolder = globalThis as {
	[FX_SHARED_STATE]?: WeakMap<object, FxFetchState>;
};
sharedHolder[FX_SHARED_STATE] ??= new WeakMap();
const fetchStateByDb = sharedHolder[FX_SHARED_STATE];

function fetchStateFor(db: object): FxFetchState {
	let state = fetchStateByDb.get(db);
	if (!state) {
		state = { inFlight: new Map(), retryAfter: new Map() };
		fetchStateByDb.set(db, state);
	}
	return state;
}

export class FxRateService {
	private readonly now: () => Date;
	private readonly inFlight: Map<string, Promise<void>>;
	private readonly retryAfter: Map<string, number>;
	private readonly providers: (
		frankfurterBaseUrl: string,
	) => readonly FxRateProvider[];

	constructor(
		private readonly db: DbExecutor,
		private readonly options: FxRateServiceOptions,
	) {
		this.now = options.now ?? (() => new Date());
		const state = fetchStateFor(db);
		this.inFlight = state.inFlight;
		this.retryAfter = state.retryAfter;
		this.providers =
			options.providers ??
			((baseUrl) => [
				createFrankfurterFxRateProvider({ baseUrl, deps: options.fetchDeps }),
				createExchangeRateApiFxRateProvider({ deps: options.fetchDeps }),
			]);
	}

	/**
	 * Caches today's rate (in the budget's timezone) from every foreign
	 * currency its Holdings and their market prices are quoted in to the
	 * budget's currency, and from `extraCurrencies`: those a write is about to
	 * bring in. Provider failures
	 * are not errors: valuation then uses the last cached rate, marked stale, or
	 * reports the FX rate unavailable.
	 */
	async refreshBudgetRates(
		budgetId: string,
		extraCurrencies: readonly string[] = [],
	): Promise<void> {
		const rateDate = budgetValuationDate(this.db, budgetId, this.now());
		const held = this.db
			.selectDistinct({ currency: investmentHolding.quoteCurrency })
			.from(investmentHolding)
			.innerJoin(
				financialAccount,
				eq(financialAccount.id, investmentHolding.accountId),
			)
			.where(eq(financialAccount.budgetId, budgetId))
			.all();
		const currencies = [
			...held.map(({ currency }) => currency),
			...marketPriceCurrencies(this.db, budgetId, rateDate),
			...extraCurrencies,
		];
		if (currencies.length === 0) return;
		const budgetRow = this.db
			.select({ currency: budget.currency })
			.from(budget)
			.where(eq(budget.id, budgetId))
			.get();
		if (!budgetRow) return;
		const requests = currencies.map((currency) => ({
			baseCurrency: currency,
			quoteCurrency: budgetRow.currency,
		}));
		await this.ensureRates(requests, {
			rateDate,
			latest: true,
			customFrankfurterBaseUrl: readBudgetFrankfurterBaseUrl(this.db, budgetId),
		});
	}

	/** Fetches and caches every requested rate not yet cached for `rateDate`. */
	async ensureRates(
		requests: readonly FxRateRequest[],
		{
			rateDate,
			latest = false,
			customFrankfurterBaseUrl = null,
		}: EnsureFxRatesOptions,
	): Promise<void> {
		const scope = fxCacheScope(customFrankfurterBaseUrl);
		const missing = this.missingPairs(requests, scope, rateDate);
		if (missing.length === 0) return;
		const frankfurterBaseUrl =
			customFrankfurterBaseUrl ?? this.options.instanceFrankfurterBaseUrl();
		const quotesByBase = new Map<string, string[]>();
		for (const { baseCurrency, quoteCurrency } of missing) {
			const quotes = quotesByBase.get(baseCurrency) ?? [];
			quotes.push(quoteCurrency);
			quotesByBase.set(baseCurrency, quotes);
		}
		await Promise.all(
			[...quotesByBase].map(([base, quotes]) => {
				const key = JSON.stringify([
					scope,
					frankfurterBaseUrl,
					base,
					[...quotes].sort(),
					rateDate,
					latest,
				]);
				if ((this.retryAfter.get(key) ?? 0) > this.now().getTime()) {
					return Promise.resolve();
				}
				let pending = this.inFlight.get(key);
				if (!pending) {
					pending = this.fetchAndCache(base, quotes, {
						scope,
						rateDate,
						latest,
						frankfurterBaseUrl,
					})
						.then((complete) => {
							if (complete) this.retryAfter.delete(key);
							else
								this.retryAfter.set(
									key,
									this.now().getTime() + FX_RETRY_BACKOFF_MS,
								);
						})
						.finally(() => this.inFlight.delete(key));
					this.inFlight.set(key, pending);
				}
				return pending;
			}),
		);
	}

	/** Distinct foreign pairs, upper-cased, with no cached rate for `rateDate`. */
	private missingPairs(
		requests: readonly FxRateRequest[],
		scope: string,
		rateDate: string,
	): FxRateRequest[] {
		const seen = new Set<string>();
		const missing: FxRateRequest[] = [];
		for (const request of requests) {
			const baseCurrency = request.baseCurrency.toUpperCase();
			const quoteCurrency = request.quoteCurrency.toUpperCase();
			const key = fxPairKey(baseCurrency, quoteCurrency);
			if (baseCurrency === quoteCurrency || seen.has(key)) continue;
			seen.add(key);
			if (
				!readCachedFxRate(this.db, scope, baseCurrency, quoteCurrency, rateDate)
			) {
				missing.push({ baseCurrency, quoteCurrency });
			}
		}
		return missing;
	}

	private async fetchAndCache(
		baseCurrency: string,
		quoteCurrencies: readonly string[],
		{
			scope,
			rateDate,
			latest,
			frankfurterBaseUrl,
		}: {
			scope: string;
			rateDate: string;
			latest: boolean;
			frankfurterBaseUrl: string;
		},
	): Promise<boolean> {
		let remaining = [...quoteCurrencies];
		for (const provider of this.providers(frankfurterBaseUrl)) {
			if (remaining.length === 0) break;
			let quote: FxRateQuote;
			try {
				quote = await provider.fetchRates({
					baseCurrency,
					quoteCurrencies: remaining,
					date: latest ? "latest" : rateDate,
				});
			} catch {
				continue;
			}
			const { rates } = quote;
			for (const [quoteCurrency, rate] of rates) {
				if (!remaining.includes(quoteCurrency)) continue;
				this.db
					.insert(fxRateCache)
					.values({
						id: generateId(),
						customFrankfurterBaseUrl: scope,
						baseCurrency,
						quoteCurrency,
						rateDate,
						rate,
						providerDate: quote.date,
						source: provider.source,
						fetchedAt: this.now(),
					})
					.onConflictDoNothing()
					.run();
			}
			remaining = remaining.filter((currency) => !rates.has(currency));
		}
		return remaining.length === 0;
	}
}
