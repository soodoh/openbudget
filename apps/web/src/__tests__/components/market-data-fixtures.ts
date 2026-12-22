import type { BudgetRole } from "@/lib/contracts/common";
import {
	type MarketDataSettings,
	marketDataPermissions,
} from "@/lib/contracts/market-data";

export const MARKET_DATA_URL = "/api/budgets/b1/market-data";
export const INSTANCE_FRANKFURTER = "https://api.frankfurter.dev";

/** Budget `b1`'s Market Data settings, with no API key saved. */
export function marketDataSettings(
	role: BudgetRole = "owner",
	overrides: Partial<MarketDataSettings> = {},
): MarketDataSettings {
	return {
		frankfurter: {
			customBaseUrl: null,
			instanceBaseUrl: INSTANCE_FRANKFURTER,
			effectiveBaseUrl: INSTANCE_FRANKFURTER,
		},
		vault: { enabled: true },
		providers: (["tiingo", "twelve_data", "coingecko_demo"] as const).map(
			(provider) => ({
				provider,
				configured: false,
				enabled: false,
				lastRefreshAt: null,
				lastError: null,
			}),
		),
		refresh: { lastRefreshedAt: null, retryAfterSeconds: 0 },
		permissions: marketDataPermissions(role),
		...overrides,
	};
}
