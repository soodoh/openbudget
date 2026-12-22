/**
 * Refreshing market prices: what Refresh Prices and the daily scheduler run.
 *
 * A run fetches the prices not yet cached for the Budget's today, then today's
 * FX Rates, then writes the day's `valuation` **Account Balance Snapshot** of
 * every open Holdings-mode Investment Account. It never writes ledger
 * transactions or Holdings.
 *
 * Every run holds the Budget's lease (`refreshLockedUntil`) while it runs, as
 * Bank Sync does per connection: taking it is one immediate transaction, so two
 * runs that start together, even in different processes sharing the SQLite file,
 * cannot both get it. A crashed run's lease expires.
 */
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import {
	budgetMarketDataSetting,
	financialAccount,
	investmentHolding,
	marketDataProviderConfig,
} from "@/db/schema";
import { addMinutes, retryBackoffMinutes } from "@/lib/bank-sync/sync-timing";
import {
	assetKindForAssetClass,
	type BudgetRole,
	type Day,
	INVESTMENT_ACCOUNT_TYPES,
	type MarketDataProviderId,
} from "@/lib/contracts/common";
import { isHoldingsValuedAccount } from "@/lib/contracts/investments";
import {
	REFRESH_PRICES_COOLDOWN_SECONDS,
	type RefreshPricesResult,
} from "@/lib/contracts/market-data";
import { cooldownError, cooldownSecondsLeft } from "@/lib/cooldown";
import type { Vault } from "@/lib/crypto/vault";
import { VaultError } from "@/lib/crypto/vault";
import {
	describeError,
	startInProcessScheduler,
} from "@/lib/in-process-scheduler";
import type { InvestmentValuationResolvers } from "@/lib/investments/resolvers";
import type { SafeFetchDeps } from "@/lib/net/ssrf";
import { AccountService } from "@/lib/services/account-service";
import {
	type DbExecutor,
	type LedgerDb,
	requireBudget,
	requireWriteRole,
} from "@/lib/services/payee-service";
import { writeAccountBalanceSnapshot } from "@/lib/services/write-account-balance-snapshot";
import { budgetValuationDate } from "./budget-valuation-date";
import { createInvestmentValuationResolvers } from "./fx-cache";
import type { FxRateRefresher } from "./fx-rate-service";
import {
	cachePrice,
	hasCachedPrice,
	type MarketSymbol,
	marketSymbolKey,
	normalizeSymbol,
	providersForAssetKind,
	readInstitutionPrice,
} from "./price-cache";
import { createMarketDataProvider, type ProviderQuotes } from "./providers";

/** How long a run may hold a Budget before another run may take over. */
const REFRESH_LEASE_MINUTES = 15;

const VAULT_DISABLED =
	"The server's encryption key is not set up, so the saved API key can't be used. Ask the server administrator to restore it.";
const UNREADABLE_KEY =
	"The saved API key can't be decrypted. Enter the API key again.";

type ProviderConfigRow = typeof marketDataProviderConfig.$inferSelect;
type RefreshStateRow = typeof budgetMarketDataSetting.$inferSelect;

interface WantedSymbol extends MarketSymbol {
	/** Some Holding of it is kept in US dollars. */
	heldInUsd: boolean;
	/** Every Holding of it has its institution's price to fall back on. */
	institutionPriced: boolean;
}

export interface PriceRefreshDeps {
	vault: () => Vault;
	fxRates: FxRateRefresher;
	fetchDeps?: SafeFetchDeps;
	now?: () => Date;
}

export class PriceRefreshService {
	private readonly now: () => Date;
	private readonly resolvers: InvestmentValuationResolvers;

	constructor(
		private readonly db: LedgerDb,
		private readonly deps: PriceRefreshDeps,
	) {
		this.now = deps.now ?? (() => new Date());
		this.resolvers = createInvestmentValuationResolvers(db, { now: this.now });
	}

	/**
	 * Refresh Prices, for an Owner or Editor. Throws 429 with `Retry-After`
	 * within the Budget's cooldown. When another run holds the lease, nothing
	 * starts and the cooldown is left untouched.
	 */
	async refreshNow(
		budgetId: string,
		actorRole: BudgetRole,
	): Promise<RefreshPricesResult> {
		requireWriteRole(actorRole, "Viewers can't refresh prices");
		requireBudget(this.db, budgetId);
		const lease = this.takeLease(budgetId, (state, now) => {
			const wait = cooldownSecondsLeft(
				state.lastManualRefreshAt,
				now,
				REFRESH_PRICES_COOLDOWN_SECONDS,
			);
			if (wait > 0) throw cooldownError("Refresh Prices", wait);
			return { lastManualRefreshAt: now };
		});
		if (!lease) {
			return {
				started: false,
				fetchedCount: 0,
				unpricedSymbols: [],
				providerErrors: [],
			};
		}
		return this.run(budgetId, lease);
	}

	/**
	 * The daily refresh: runs every Budget with an open Holdings-mode account
	 * that has not completed one on its own today, one at a time. Budgets with no
	 * API key are included, for their FX Rates and snapshots. Returns the
	 * Budgets it ran; an unexpected failure is logged and retried later.
	 */
	async refreshDue(): Promise<string[]> {
		const refreshed: string[] = [];
		for (const budgetId of this.budgetsWithHoldingsAccounts()) {
			try {
				if (!this.isDue(budgetId, this.readState(budgetId), this.now())) {
					continue;
				}
				// Checked again with the lease: another process may have just finished.
				const lease = this.takeLease(budgetId, (state, now) =>
					this.isDue(budgetId, state, now) ? {} : null,
				);
				if (!lease) continue;
				await this.run(budgetId, lease);
				refreshed.push(budgetId);
			} catch (error) {
				console.error(
					`Market price refresh failed for Budget ${budgetId}`,
					describeError(error),
				);
			}
		}
		return refreshed;
	}

	private budgetsWithHoldingsAccounts(): string[] {
		return this.db
			.selectDistinct({ budgetId: financialAccount.budgetId })
			.from(financialAccount)
			.where(openHoldingsAccount())
			.all()
			.map(({ budgetId }) => budgetId);
	}

	private readState(budgetId: string): RefreshStateRow | undefined {
		return this.db
			.select()
			.from(budgetMarketDataSetting)
			.where(eq(budgetMarketDataSetting.budgetId, budgetId))
			.get();
	}

	private isDue(
		budgetId: string,
		state: RefreshStateRow | undefined,
		now: Date,
	): boolean {
		return (
			state?.pricesRefreshedFor !==
				budgetValuationDate(this.db, budgetId, now) &&
			(!state?.nextRefreshAt || state.nextRefreshAt <= now)
		);
	}

	/**
	 * Takes the Budget's lease, returning its expiry, which identifies it, or
	 * null when another run holds it. `claim` sees the state inside the same
	 * transaction: it returns what else to record, or null not to run.
	 */
	private takeLease(
		budgetId: string,
		claim: (
			state: RefreshStateRow,
			now: Date,
		) => Partial<RefreshStateRow> | null,
	): Date | null {
		const now = this.now();
		return this.db.transaction(
			(tx) => {
				tx.insert(budgetMarketDataSetting)
					.values({ budgetId })
					.onConflictDoNothing()
					.run();
				const state = this.readState(budgetId);
				if (!state) return null;
				const claimed = claim(state, now);
				if (!claimed) return null;
				if (state.refreshLockedUntil && state.refreshLockedUntil > now) {
					return null;
				}
				const refreshLockedUntil = addMinutes(now, REFRESH_LEASE_MINUTES);
				tx.update(budgetMarketDataSetting)
					.set({ ...claimed, refreshLockedUntil })
					.where(eq(budgetMarketDataSetting.budgetId, budgetId))
					.run();
				return refreshLockedUntil;
			},
			{ behavior: "immediate" },
		);
	}

	/** Refreshes under `lease`, then records the outcome and releases it. */
	private async run(
		budgetId: string,
		lease: Date,
	): Promise<RefreshPricesResult> {
		const valuationDate = budgetValuationDate(this.db, budgetId, this.now());
		let result: RefreshPricesResult | null = null;
		try {
			const fetched = await this.fetchMissingPrices(budgetId, valuationDate);
			await this.deps.fxRates.refreshBudgetRates(budgetId);
			this.writeSnapshots(budgetId, valuationDate);
			result = { started: true, ...fetched };
			return result;
		} finally {
			this.finish(budgetId, lease, valuationDate, result);
		}
	}

	private finish(
		budgetId: string,
		lease: Date,
		valuationDate: Day,
		result: RefreshPricesResult | null,
	): void {
		const state = this.readState(budgetId);
		// Deleted meanwhile, or the lease expired and another run took over.
		if (state?.refreshLockedUntil?.getTime() !== lease.getTime()) return;
		const now = this.now();
		const complete = result !== null && result.providerErrors.length === 0;
		const updated = complete || (result?.fetchedCount ?? 0) > 0;
		// A provider that is still delivering starts the backoff over.
		const refreshFailures = complete
			? 0
			: updated
				? 1
				: state.refreshFailures + 1;
		this.db
			.update(budgetMarketDataSetting)
			.set({
				refreshLockedUntil: null,
				refreshFailures,
				nextRefreshAt: complete
					? null
					: addMinutes(now, retryBackoffMinutes(refreshFailures)),
				...(complete ? { pricesRefreshedFor: valuationDate } : {}),
				...(updated ? { pricesRefreshedAt: now } : {}),
			})
			.where(
				and(
					eq(budgetMarketDataSetting.budgetId, budgetId),
					eq(budgetMarketDataSetting.refreshLockedUntil, lease),
				),
			)
			.run();
	}

	/**
	 * Fetches every wanted symbol not cached for `valuationDate`, each from the
	 * first enabled provider that has it.
	 */
	private async fetchMissingPrices(
		budgetId: string,
		valuationDate: Day,
	): Promise<Omit<RefreshPricesResult, "started">> {
		let missing = this.wantedSymbols(budgetId, valuationDate).filter(
			(wanted) => !hasCachedPrice(this.db, wanted, valuationDate),
		);
		const missingCount = missing.length;
		const configs = new Map(
			this.db
				.select()
				.from(marketDataProviderConfig)
				.where(
					and(
						eq(marketDataProviderConfig.budgetId, budgetId),
						eq(marketDataProviderConfig.enabled, true),
					),
				)
				.all()
				.map((config) => [config.provider, config]),
		);
		const outcomes = new Map<MarketDataProviderId, string | null>();
		for (let choice = 0; missing.length > 0; choice++) {
			const batches = new Map<ProviderConfigRow, WantedSymbol[]>();
			let choicesLeft = false;
			for (const wanted of missing) {
				const provider = providerPreference(wanted).filter((id) =>
					configs.has(id),
				)[choice];
				const config = provider && configs.get(provider);
				if (!config) continue;
				choicesLeft = true;
				if (outcomes.get(config.provider)) continue; // It already failed.
				batches.set(config, [...(batches.get(config) ?? []), wanted]);
			}
			if (!choicesLeft) break;
			await Promise.all(
				[...batches].map(async ([config, wanted]) => {
					const { quotes, error } = await this.fetchFrom(config, wanted);
					for (const market of wanted) {
						const quote = quotes.get(market.symbol);
						if (!quote) continue;
						cachePrice(this.db, market, {
							provider: config.provider,
							priceDate: valuationDate,
							quote,
							fetchedAt: this.now(),
						});
					}
					outcomes.set(config.provider, error);
				}),
			);
			missing = missing.filter(
				(wanted) => !hasCachedPrice(this.db, wanted, valuationDate),
			);
		}
		const providerErrors: RefreshPricesResult["providerErrors"] = [];
		for (const [provider, message] of outcomes) {
			const config = configs.get(provider);
			if (config) this.recordOutcome(config, message);
			if (message) providerErrors.push({ provider, message });
		}
		return {
			fetchedCount: missingCount - missing.length,
			unpricedSymbols: missing
				.filter(({ institutionPriced }) => !institutionPriced)
				.map(({ symbol }) => symbol),
			providerErrors,
		};
	}

	/**
	 * The distinct market symbols of the Budget's open Holdings-mode accounts.
	 * Manually priced Holdings and `Balance Only` accounts need none.
	 */
	private wantedSymbols(budgetId: string, valuationDate: Day): WantedSymbol[] {
		const rows = this.db
			.select({
				symbol: investmentHolding.symbol,
				assetClass: investmentHolding.assetClass,
				quoteCurrency: investmentHolding.quoteCurrency,
				externalHoldingId: investmentHolding.externalHoldingId,
			})
			.from(investmentHolding)
			.innerJoin(
				financialAccount,
				eq(financialAccount.id, investmentHolding.accountId),
			)
			.where(
				and(
					eq(financialAccount.budgetId, budgetId),
					openHoldingsAccount(),
					eq(investmentHolding.pricingSource, "market"),
					isNotNull(investmentHolding.symbol),
				),
			)
			.all();
		const wanted = new Map<string, WantedSymbol>();
		for (const row of rows) {
			const symbol = normalizeSymbol(row.symbol ?? "");
			if (symbol === "") continue;
			const market = {
				symbol,
				assetKind: assetKindForAssetClass(row.assetClass),
			};
			const key = marketSymbolKey(market);
			wanted.set(key, {
				...market,
				heldInUsd:
					(wanted.get(key)?.heldInUsd ?? false) ||
					row.quoteCurrency.toUpperCase() === "USD",
				institutionPriced:
					(wanted.get(key)?.institutionPriced ?? true) &&
					row.externalHoldingId !== null &&
					readInstitutionPrice(
						this.db,
						row.externalHoldingId,
						valuationDate,
					) !== undefined,
			});
		}
		return [...wanted.values()].sort((a, b) =>
			a.symbol.localeCompare(b.symbol),
		);
	}

	private async fetchFrom(
		config: ProviderConfigRow,
		wanted: readonly WantedSymbol[],
	): Promise<ProviderQuotes> {
		const vault = this.deps.vault();
		if (!vault.status.enabled) {
			return { quotes: new Map(), error: VAULT_DISABLED };
		}
		let apiKey: string;
		try {
			apiKey = vault.open(config.encryptedApiKey);
		} catch (error) {
			if (!(error instanceof VaultError)) throw error;
			return { quotes: new Map(), error: UNREADABLE_KEY };
		}
		return createMarketDataProvider(config.provider, {
			apiKey,
			fetchDeps: this.deps.fetchDeps,
		}).fetchQuotes(wanted.map(({ symbol }) => symbol));
	}

	/** Records a run on the provider, unless its key was replaced meanwhile. */
	private recordOutcome(config: ProviderConfigRow, error: string | null): void {
		this.db.transaction(
			(tx) => {
				const current = tx
					.select({ encryptedApiKey: marketDataProviderConfig.encryptedApiKey })
					.from(marketDataProviderConfig)
					.where(eq(marketDataProviderConfig.id, config.id))
					.get();
				if (current?.encryptedApiKey !== config.encryptedApiKey) return;
				tx.update(marketDataProviderConfig)
					.set({
						lastError: error,
						...(error === null ? { lastRefreshAt: this.now() } : {}),
					})
					.where(eq(marketDataProviderConfig.id, config.id))
					.run();
			},
			{ behavior: "immediate" },
		);
	}

	/** Records what each open Holdings-mode account is worth on `date`. */
	private writeSnapshots(budgetId: string, date: Day): void {
		const accounts = new AccountService(
			this.db,
			this.resolvers,
			this.deps.fxRates,
		);
		this.db.transaction(
			(tx: DbExecutor) => {
				for (const account of accounts.list(budgetId)) {
					if (account.closed || !isHoldingsValuedAccount(account)) continue;
					writeAccountBalanceSnapshot(tx, account.id, {
						date,
						balance: account.workingBalance,
						source: "valuation",
					});
				}
			},
			{ behavior: "immediate" },
		);
	}
}

/** The SQL form of an open account for which `isHoldingsValuedAccount` holds. */
function openHoldingsAccount() {
	return and(
		inArray(financialAccount.type, [...INVESTMENT_ACCOUNT_TYPES]),
		eq(financialAccount.valuationMode, "holdings"),
		eq(financialAccount.closed, false),
	);
}

/**
 * The providers to ask for a symbol, in order. Tiingo lists only US
 * securities, so a symbol held only in other currencies is asked of the global
 * provider first.
 */
function providerPreference({
	assetKind,
	heldInUsd,
}: WantedSymbol): MarketDataProviderId[] {
	const providers = providersForAssetKind(assetKind);
	return heldInUsd ? providers : providers.reverse();
}

/**
 * Starts the in-process daily refresh unless the instance turned its schedulers
 * off with `OPENBUDGET_SYNC_SCHEDULER_ENABLED=false`. Returns the stop
 * function, or null.
 */
export function startPriceRefreshSchedulerIfEnabled(
	service: PriceRefreshService,
	enabled: boolean,
	intervalMs?: number,
): (() => void) | null {
	return enabled
		? startInProcessScheduler(
				"Market price refresh",
				() => service.refreshDue(),
				intervalMs,
			)
		: null;
}
