import { z } from "zod";
import type { BudgetRole, MarketDataProviderId } from "./common";

/** Minimum time between two Refresh Prices requests for one Budget. */
export const REFRESH_PRICES_COOLDOWN_SECONDS = 5 * 60;

/** Whether the credential vault can hold Market Data API keys. */
export type MarketDataVaultStatus =
	| { enabled: true }
	| {
			enabled: false;
			reason: "missing_key" | "invalid_key";
			message: string;
	  };

/** One provider as clients see it. Never carries the API key. */
export interface MarketDataProviderDto {
	provider: MarketDataProviderId;
	/** An API key is saved. */
	configured: boolean;
	/** The key is saved and used by price refreshes. */
	enabled: boolean;
	/** ISO time the provider last answered a refresh in full. */
	lastRefreshAt: string | null;
	lastError: string | null;
}

export interface MarketDataPermissions {
	/** Only the budget Owner changes Market Data settings and API keys. */
	canConfigure: boolean;
	/** Owner and Editor: Refresh Prices. */
	canRefresh: boolean;
}

export function marketDataPermissions(role: BudgetRole): MarketDataPermissions {
	return {
		canConfigure: role === "owner",
		canRefresh: role === "owner" || role === "editor",
	};
}

/** A budget's Market Data settings, as `Settings > Market Data` shows them. */
export interface MarketDataSettings {
	frankfurter: {
		/** The budget's own Frankfurter server, or null to use the instance's. */
		customBaseUrl: string | null;
		instanceBaseUrl: string;
		/** The server FX rates for this budget are fetched from. */
		effectiveBaseUrl: string;
	};
	vault: MarketDataVaultStatus;
	/** Every supported provider, configured or not. */
	providers: MarketDataProviderDto[];
	refresh: {
		/** ISO time prices were last updated. */
		lastRefreshedAt: string | null;
		/** Seconds until Refresh Prices may run again; 0 when it may run now. */
		retryAfterSeconds: number;
	};
	permissions: MarketDataPermissions;
}

/** `baseUrl: null` resets the budget to the instance's Frankfurter server. */
export const updateFrankfurterSettingsInputSchema = z.object({
	baseUrl: z.string().trim().min(1).max(2048).nullable(),
});

export type UpdateFrankfurterSettingsInput = z.input<
	typeof updateFrankfurterSettingsInputSchema
>;

/** Saves or rotates a provider's API key, turns it on or off, or both. */
export const updateMarketDataProviderInputSchema = z
	.object({
		apiKey: z
			.string()
			.trim()
			.min(1, "Enter an API key")
			.max(512, "The API key is too long")
			// Keys travel in request headers, so only visible ASCII can work.
			.regex(/^[\x21-\x7e]+$/, "The API key has characters a key cannot have")
			.optional(),
		enabled: z.boolean().optional(),
	})
	.refine(
		(value) => value.apiKey !== undefined || value.enabled !== undefined,
		"Provide apiKey or enabled",
	);

export type UpdateMarketDataProviderInput = z.input<
	typeof updateMarketDataProviderInputSchema
>;

/** What a Refresh Prices request did. */
export interface RefreshPricesResult {
	/** False when another refresh of the budget was already running. */
	started: boolean;
	/** Symbols whose price was fetched; cached symbols are not fetched again. */
	fetchedCount: number;
	/** Symbols left without a price: no enabled provider has one, nor does the bank that synced them. */
	unpricedSymbols: string[];
	providerErrors: Array<{ provider: MarketDataProviderId; message: string }>;
}
