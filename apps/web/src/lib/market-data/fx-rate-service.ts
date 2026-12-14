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
import type { FxRateRequest } from "@/lib/investments/resolvers";
import type { SafeFetchDeps } from "@/lib/net/ssrf";
import type { DbExecutor } from "@/lib/services/payee-service";
import {
	createExchangeRateApiFxRateProvider,
	createFrankfurterFxRateProvider,
	type FxRateProvider,
	type FxRateQuote,
} from "./fx";
import {
	budgetValuationDate,
	fxCacheScope,
	readCachedFxRate,
} from "./fx-cache";
import { readBudgetFrankfurterBaseUrl } from "./market-data-settings";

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

// The server bundle can carry this module in more than one chunk (one per API
// route), so the state every route's service must share lives on a global, as
// the instance configuration does.
const FX_SHARED_STATE = Symbol.for("openbudget.fxRateServiceState");
const sharedHolder = globalThis as {
	[FX_SHARED_STATE]?: {
		inFlight: Map<string, Promise<void>>;
		retryAfterByDb: WeakMap<object, Map<string, number>>;
	};
};
sharedHolder[FX_SHARED_STATE] ??= {
	inFlight: new Map(),
	retryAfterByDb: new WeakMap(),
};

/** Requests in flight across every service instance, keyed by what they fetch. */
const inFlight = sharedHolder[FX_SHARED_STATE].inFlight;

/** How long a rate no provider could supply waits before it is requested again. */
export const FX_RETRY_BACKOFF_MS = 10 * 60 * 1000;

/**
 * When each failed fetch (keyed like `inFlight`) may be tried again, in epoch
 * ms. Per database, so every route's service on it shares one backoff while
 * separate test databases stay independent.
 */
const retryAfterByDb = sharedHolder[FX_SHARED_STATE].retryAfterByDb;

export class FxRateService {
	private readonly now: () => Date;
	private readonly retryAfter: Map<string, number>;
	private readonly providers: (
		frankfurterBaseUrl: string,
	) => readonly FxRateProvider[];

	constructor(
		private readonly db: DbExecutor,
		private readonly options: FxRateServiceOptions,
	) {
		this.now = options.now ?? (() => new Date());
		let retryAfter = retryAfterByDb.get(db);
		if (!retryAfter) {
			retryAfter = new Map();
			retryAfterByDb.set(db, retryAfter);
		}
		this.retryAfter = retryAfter;
		this.providers =
			options.providers ??
			((baseUrl) => [
				createFrankfurterFxRateProvider({ baseUrl, deps: options.fetchDeps }),
				createExchangeRateApiFxRateProvider({ deps: options.fetchDeps }),
			]);
	}

	/**
	 * Caches today's rate (in the budget's timezone) from every foreign
	 * currency its Holdings are quoted in to the budget's currency. Provider
	 * failures are not errors: valuation then uses the last cached rate, marked
	 * stale, or reports the FX rate unavailable.
	 */
	async refreshBudgetRates(budgetId: string): Promise<void> {
		const rows = this.db
			.selectDistinct({ currency: investmentHolding.quoteCurrency })
			.from(investmentHolding)
			.innerJoin(
				financialAccount,
				eq(financialAccount.id, investmentHolding.accountId),
			)
			.where(eq(financialAccount.budgetId, budgetId))
			.all();
		if (rows.length === 0) return;
		const budgetRow = this.db
			.select({ currency: budget.currency })
			.from(budget)
			.where(eq(budget.id, budgetId))
			.get();
		if (!budgetRow) return;
		const requests = rows.map(({ currency }) => ({
			baseCurrency: currency,
			quoteCurrency: budgetRow.currency,
		}));
		await this.ensureRates(requests, {
			rateDate: budgetValuationDate(this.db, budgetId, this.now()),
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
				let pending = inFlight.get(key);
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
						.finally(() => inFlight.delete(key));
					inFlight.set(key, pending);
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
			const key = `${baseCurrency}:${quoteCurrency}`;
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
