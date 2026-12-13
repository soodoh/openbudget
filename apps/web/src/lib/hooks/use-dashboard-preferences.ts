import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	DashboardPreferences,
	UpdateDashboardPreferencesInput,
} from "@/lib/contracts/dashboard";
import { queryKeys } from "@/lib/contracts/query-keys";
import { ledgerRequest } from "./use-accounts";

function preferencesUrl(budgetId: string): string {
	return `/api/budgets/${encodeURIComponent(budgetId)}/dashboard/preferences`;
}

export function useDashboardPreferences(
	userId: string,
	budgetId: string,
	options?: { refetchOnMount?: boolean | "always" },
) {
	return useQuery({
		queryKey: queryKeys.dashboardPreferences(userId, budgetId),
		queryFn: () =>
			ledgerRequest<DashboardPreferences>(preferencesUrl(budgetId)),
		enabled: Boolean(userId && budgetId),
		refetchOnMount: options?.refetchOnMount,
	});
}

export function useUpdateDashboardPreferences(
	userId: string,
	budgetId: string,
) {
	const queryClient = useQueryClient();
	const queryKey = queryKeys.dashboardPreferences(userId, budgetId);
	return useMutation({
		mutationFn: (input: UpdateDashboardPreferencesInput) =>
			ledgerRequest<DashboardPreferences>(
				preferencesUrl(budgetId),
				"PUT",
				input,
			),
		onSuccess: (updated) => {
			queryClient.setQueryData(queryKey, updated);
			return queryClient.invalidateQueries({ queryKey });
		},
	});
}

export function useResetDashboardPreferences(userId: string, budgetId: string) {
	const queryClient = useQueryClient();
	const queryKey = queryKeys.dashboardPreferences(userId, budgetId);
	return useMutation({
		mutationFn: () =>
			ledgerRequest<DashboardPreferences>(
				`${preferencesUrl(budgetId)}/reset`,
				"POST",
			),
		onSuccess: (resetPrefs) => {
			queryClient.setQueryData(queryKey, resetPrefs);
			return queryClient.invalidateQueries({ queryKey });
		},
	});
}
