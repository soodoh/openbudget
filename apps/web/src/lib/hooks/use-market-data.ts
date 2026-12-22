import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	MarketDataSettings,
	UpdateFrankfurterSettingsInput,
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
