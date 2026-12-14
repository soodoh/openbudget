/**
 * Filling `fx_rate_cache` from the network: Frankfurter first, then
 * ExchangeRate-API for whatever Frankfurter failed on or does not list.
 * Cached `(baseCurrency, quoteCurrency, rateDate)` rows are never fetched
 * again, and concurrent refreshes share one request per currency.
 */
import { eq } from "drizzle-orm";
import {
	budget,
	budgetMarketDataSetting,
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
} from "./fx";
import { budgetValuationDate, readCachedFxRate } from "./fx-cache";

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
	frankfurterBaseUrl: string;
}

/** Requests in flight across every service instance, keyed by what they fetch. */
const inFlight = new Map<string, Promise<void>>();

/** How long a rate no provider could supply waits before it is requested again. */
export const FX_RETRY_BACKOFF_MS = 10 * 60 * 1000;

/** The Frankfurter base URL a budget uses: its own override, or the instance's. */
export function readBudgetFrankfurterBaseUrl(
	db: DbExecutor,
	budgetId: string,
): string | null {
	return (
		db
			.select({ url: budgetMarketDataSetting.frankfurterBaseUrl })
			.from(budgetMarketDataSetting)
			.where(eq(budgetMarketDataSetting.budgetId, budgetId))
			.get()?.url ?? null
	);
}

export class FxRateService {
	private readonly now: () => Date;
	/** When each failed fetch (keyed like `inFlight`) may be tried again, in epoch ms. */
	private readonly retryAfter = new Map<string, number>();
	private readonly providers: (
		frankfurterBaseUrl: string,
	) => readonly FxRateProvider[];

	constructor(
		private readonly db: DbExecutor,
		private readonly options: FxRateServiceOptions,
	) {
		this.now = options.now ?? (() => new Date());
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
		const rateDate = budgetValuationDate(this.db, budgetId, this.now());
		if (this.missingPairs(requests, rateDate).length === 0) return;
		await this.ensureRates(requests, {
			rateDate,
			latest: true,
			frankfurterBaseUrl:
				readBudgetFrankfurterBaseUrl(this.db, budgetId) ??
				this.options.instanceFrankfurterBaseUrl(),
		});
	}

	/** Fetches and caches every requested rate not yet cached for `rateDate`. */
	async ensureRates(
		requests: readonly FxRateRequest[],
		{ rateDate, latest = false, frankfurterBaseUrl }: EnsureFxRatesOptions,
	): Promise<void> {
		const quotesByBase = new Map<string, string[]>();
		for (const { baseCurrency, quoteCurrency } of this.missingPairs(
			requests,
			rateDate,
		)) {
			const quotes = quotesByBase.get(baseCurrency) ?? [];
			quotes.push(quoteCurrency);
			quotesByBase.set(baseCurrency, quotes);
		}
		await Promise.all(
			[...quotesByBase].map(([base, quotes]) => {
				const key = JSON.stringify([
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
			if (!readCachedFxRate(this.db, baseCurrency, quoteCurrency, rateDate)) {
				missing.push({ baseCurrency, quoteCurrency });
			}
		}
		return missing;
	}

	private async fetchAndCache(
		baseCurrency: string,
		quoteCurrencies: readonly string[],
		{ rateDate, latest, frankfurterBaseUrl }: Required<EnsureFxRatesOptions>,
	): Promise<boolean> {
		let remaining = [...quoteCurrencies];
		for (const provider of this.providers(frankfurterBaseUrl)) {
			if (remaining.length === 0) break;
			let rates: Map<string, string>;
			try {
				rates = await provider.fetchRates({
					baseCurrency,
					quoteCurrencies: remaining,
					date: latest ? "latest" : rateDate,
				});
			} catch {
				continue;
			}
			for (const [quoteCurrency, rate] of rates) {
				if (!remaining.includes(quoteCurrency)) continue;
				this.db
					.insert(fxRateCache)
					.values({
						id: generateId(),
						baseCurrency,
						quoteCurrency,
						rateDate,
						rate,
						source: provider.source,
						fetchedAt: this.now(),
					})
					.onConflictDoNothing()
					.run();
			}
			remaining = remaining.filter((quote) => !rates.has(quote));
		}
		return remaining.length === 0;
	}
}
