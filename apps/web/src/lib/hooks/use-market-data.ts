import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MarketDataProviderId } from "@/lib/contracts/common";
import type {
	MarketDataSettings,
	RefreshPricesResult,
	UpdateFrankfurterSettingsInput,
	UpdateMarketDataProviderInput,
} from "@/lib/contracts/market-data";
import {
	invalidateBudgetFinancialQueries,
	queryKeys,
} from "@/lib/contracts/query-keys";
import { ledgerRequest } from "@/lib/hooks/use-accounts";

const marketDataUrl = (budgetId: string) =>
	`/api/budgets/${encodeURIComponent(budgetId)}/market-data`;

export function useMarketDataSettings(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.marketData(budgetId),
		queryFn: () => ledgerRequest<MarketDataSettings>(marketDataUrl(budgetId)),
		enabled: Boolean(budgetId),
	});
}

/** Sets or resets the budget's Frankfurter server; every balance valued with FX rates refreshes after. */
export function useUpdateFrankfurterSettings(budgetId: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (input: UpdateFrankfurterSettingsInput) =>
			ledgerRequest<MarketDataSettings>(marketDataUrl(budgetId), "PUT", input),
		onSuccess: (settings) => {
			client.setQueryData(queryKeys.marketData(budgetId), settings);
			void invalidateBudgetFinancialQueries(client, budgetId);
		},
	});
}

const providerUrl = (budgetId: string, provider: MarketDataProviderId) =>
	`${marketDataUrl(budgetId)}/providers/${provider}`;

/** Owner only: saves or rotates a provider's API key, or turns it on or off. */
export function useUpdateMarketDataProvider(
	budgetId: string,
	provider: MarketDataProviderId,
) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (input: UpdateMarketDataProviderInput) =>
			ledgerRequest<MarketDataSettings>(
				providerUrl(budgetId, provider),
				"PUT",
				input,
			),
		onSuccess: (settings) =>
			client.setQueryData(queryKeys.marketData(budgetId), settings),
	});
}

/** Owner only: deletes a provider's API key. */
export function useRemoveMarketDataProvider(
	budgetId: string,
	provider: MarketDataProviderId,
) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: () =>
			ledgerRequest<MarketDataSettings>(
				providerUrl(budgetId, provider),
				"DELETE",
			),
		onSuccess: (settings) =>
			client.setQueryData(queryKeys.marketData(budgetId), settings),
	});
}

/**
 * Refresh Prices: every balance valued from Holdings refreshes after. Within
 * the cooldown it fails with a `429` whose body has `retryAfterSeconds`.
 */
export function useRefreshPrices(budgetId: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: () =>
			ledgerRequest<RefreshPricesResult>(
				`${marketDataUrl(budgetId)}/refresh`,
				"POST",
			),
		onSuccess: () => invalidateBudgetFinancialQueries(client, budgetId),
		onSettled: () =>
			client.invalidateQueries({ queryKey: queryKeys.marketData(budgetId) }),
	});
}
