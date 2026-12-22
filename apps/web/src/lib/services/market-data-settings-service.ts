import { and, eq } from "drizzle-orm";
import { budgetMarketDataSetting, marketDataProviderConfig } from "@/db/schema";
import {
	type BudgetRole,
	isMarketDataProvider,
	MARKET_DATA_PROVIDER_LABELS,
	MARKET_DATA_PROVIDERS,
	type MarketDataProviderId,
} from "@/lib/contracts/common";
import {
	type MarketDataProviderDto,
	type MarketDataSettings,
	type MarketDataVaultStatus,
	marketDataPermissions,
	REFRESH_PRICES_COOLDOWN_SECONDS,
	updateFrankfurterSettingsInputSchema,
	updateMarketDataProviderInputSchema,
} from "@/lib/contracts/market-data";
import { cooldownSecondsLeft } from "@/lib/cooldown";
import { ENCRYPTION_KEY_FILE_ENV, type Vault } from "@/lib/crypto/vault";
import { generateId } from "@/lib/id";
import { readBudgetFrankfurterBaseUrl } from "@/lib/market-data/market-data-settings";
import { normalizeHttpsBaseUrl } from "@/lib/net/https-base-url";
import {
	assertPublicHttpsUrl,
	type LookupFn,
	UnsafeUrlError,
} from "@/lib/net/ssrf";
import {
	type DbExecutor,
	ledgerInput,
	requireBudget,
	ServiceError,
} from "./payee-service";

export interface MarketDataSettingsServiceOptions {
	instanceFrankfurterBaseUrl: () => string;
	/** Seals the budget's provider API keys (ADR-0004). */
	vault: () => Vault;
	/** DNS for the SSRF check of a custom Frankfurter server. */
	lookup?: LookupFn;
	now?: () => Date;
}

const INVALID_FRANKFURTER_URL =
	"The Frankfurter server must be an https:// URL without credentials, query or fragment";

function vaultStatus(vault: Vault): MarketDataVaultStatus {
	const { status } = vault;
	if (status.enabled || status.reason !== "missing_key") return status;
	return {
		...status,
		message: `Set ${ENCRYPTION_KEY_FILE_ENV} to a file holding a 32-byte key to save Market Data API keys.`,
	};
}

function requireMarketDataOwner(actorRole: BudgetRole): void {
	if (!marketDataPermissions(actorRole).canConfigure) {
		throw new ServiceError(
			403,
			"Only the budget Owner can change Market Data settings",
		);
	}
}

/** A budget's Market Data settings. Only the Owner changes them. */
export class MarketDataSettingsService {
	constructor(
		private readonly db: DbExecutor,
		private readonly options: MarketDataSettingsServiceOptions,
	) {}

	get(budgetId: string, actorRole: BudgetRole): MarketDataSettings {
		requireBudget(this.db, budgetId);
		const customBaseUrl = readBudgetFrankfurterBaseUrl(this.db, budgetId);
		const instanceBaseUrl = this.options.instanceFrankfurterBaseUrl();
		const refresh = this.db
			.select({
				pricesRefreshedAt: budgetMarketDataSetting.pricesRefreshedAt,
				lastManualRefreshAt: budgetMarketDataSetting.lastManualRefreshAt,
			})
			.from(budgetMarketDataSetting)
			.where(eq(budgetMarketDataSetting.budgetId, budgetId))
			.get();
		return {
			frankfurter: {
				customBaseUrl,
				instanceBaseUrl,
				effectiveBaseUrl: customBaseUrl ?? instanceBaseUrl,
			},
			vault: vaultStatus(this.options.vault()),
			providers: this.listProviders(budgetId),
			refresh: {
				lastRefreshedAt: refresh?.pricesRefreshedAt?.toISOString() ?? null,
				retryAfterSeconds: cooldownSecondsLeft(
					refresh?.lastManualRefreshAt,
					this.options.now?.() ?? new Date(),
					REFRESH_PRICES_COOLDOWN_SECONDS,
				),
			},
			permissions: marketDataPermissions(actorRole),
		};
	}

	private listProviders(budgetId: string): MarketDataProviderDto[] {
		const configs = this.db
			.select({
				provider: marketDataProviderConfig.provider,
				enabled: marketDataProviderConfig.enabled,
				lastRefreshAt: marketDataProviderConfig.lastRefreshAt,
				lastError: marketDataProviderConfig.lastError,
			})
			.from(marketDataProviderConfig)
			.where(eq(marketDataProviderConfig.budgetId, budgetId))
			.all();
		return MARKET_DATA_PROVIDERS.map((provider) => {
			const config = configs.find((row) => row.provider === provider);
			return {
				provider,
				configured: config !== undefined,
				enabled: config?.enabled ?? false,
				lastRefreshAt: config?.lastRefreshAt?.toISOString() ?? null,
				lastError: config?.lastError ?? null,
			};
		});
	}

	/**
	 * Saves or rotates the provider's API key, or turns the provider on or off.
	 * A new key starts enabled; rotating one keeps the switch as it was. Saving
	 * a key needs the vault, and answers 503 while it is not set up. The next
	 * scheduled refresh then runs right away.
	 */
	updateProvider(
		budgetId: string,
		provider: string,
		input: unknown,
		actorRole: BudgetRole,
	): MarketDataSettings {
		const providerId = this.requireProvider(budgetId, provider, actorRole);
		const { apiKey, enabled } = ledgerInput(
			updateMarketDataProviderInputSchema,
			input,
		);
		const encryptedApiKey =
			apiKey === undefined ? undefined : this.sealApiKey(apiKey);
		this.db.transaction(
			(tx) => {
				const where = and(
					eq(marketDataProviderConfig.budgetId, budgetId),
					eq(marketDataProviderConfig.provider, providerId),
				);
				const existing = tx
					.select({ id: marketDataProviderConfig.id })
					.from(marketDataProviderConfig)
					.where(where)
					.get();
				if (existing) {
					tx.update(marketDataProviderConfig)
						.set({
							...(encryptedApiKey === undefined
								? {}
								: { encryptedApiKey, lastError: null }),
							...(enabled === undefined ? {} : { enabled }),
						})
						.where(where)
						.run();
				} else if (encryptedApiKey === undefined) {
					throw new ServiceError(
						404,
						`Save an API key for ${MARKET_DATA_PROVIDER_LABELS[providerId]} first`,
					);
				} else {
					tx.insert(marketDataProviderConfig)
						.values({
							id: generateId(),
							budgetId,
							provider: providerId,
							encryptedApiKey,
							enabled: enabled ?? true,
						})
						.run();
				}
				tx.update(budgetMarketDataSetting)
					.set({ pricesRefreshedFor: null, nextRefreshAt: null })
					.where(eq(budgetMarketDataSetting.budgetId, budgetId))
					.run();
			},
			{ behavior: "immediate" },
		);
		return this.get(budgetId, actorRole);
	}

	/** Deletes the provider's API key. Prices it already fetched stay cached. */
	removeProvider(
		budgetId: string,
		provider: string,
		actorRole: BudgetRole,
	): MarketDataSettings {
		const providerId = this.requireProvider(budgetId, provider, actorRole);
		this.db
			.delete(marketDataProviderConfig)
			.where(
				and(
					eq(marketDataProviderConfig.budgetId, budgetId),
					eq(marketDataProviderConfig.provider, providerId),
				),
			)
			.run();
		return this.get(budgetId, actorRole);
	}

	private requireProvider(
		budgetId: string,
		provider: string,
		actorRole: BudgetRole,
	): MarketDataProviderId {
		requireBudget(this.db, budgetId);
		requireMarketDataOwner(actorRole);
		if (!isMarketDataProvider(provider)) {
			throw new ServiceError(404, "Market Data provider not found");
		}
		return provider;
	}

	private sealApiKey(apiKey: string): string {
		const vault = this.options.vault();
		const status = vaultStatus(vault);
		if (!status.enabled) {
			throw new ServiceError(503, status.message, {
				status: "disabled",
				reason: status.reason,
			});
		}
		return vault.seal(apiKey);
	}

	/**
	 * Points the budget at its own Frankfurter server, or back at the
	 * instance's with `baseUrl: null`. The server must be public HTTPS: a
	 * private, loopback or otherwise reserved address is refused with 422.
	 */
	async updateFrankfurter(
		budgetId: string,
		input: unknown,
		actorRole: BudgetRole,
	): Promise<MarketDataSettings> {
		requireBudget(this.db, budgetId);
		requireMarketDataOwner(actorRole);
		const { baseUrl } = ledgerInput(
			updateFrankfurterSettingsInputSchema,
			input,
		);
		let frankfurterBaseUrl: string | null = null;
		if (baseUrl !== null) {
			frankfurterBaseUrl = normalizeHttpsBaseUrl(baseUrl);
			if (frankfurterBaseUrl === null) {
				throw new ServiceError(422, INVALID_FRANKFURTER_URL);
			}
			try {
				await assertPublicHttpsUrl(frankfurterBaseUrl, this.options.lookup);
			} catch (error) {
				if (error instanceof UnsafeUrlError) {
					throw new ServiceError(422, error.message);
				}
				throw error;
			}
		}
		this.db
			.insert(budgetMarketDataSetting)
			.values({ budgetId, frankfurterBaseUrl })
			.onConflictDoUpdate({
				target: budgetMarketDataSetting.budgetId,
				set: { frankfurterBaseUrl, updatedAt: new Date() },
			})
			.run();
		return this.get(budgetId, actorRole);
	}
}
