import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	DashboardPreferences,
	DashboardResponse,
	UpdateDashboardPreferencesInput,
} from "@/lib/contracts/dashboard";
import { queryKeys } from "@/lib/contracts/query-keys";
import { ledgerRequest } from "./use-accounts";

function dashboardUrl(budgetId: string): string {
	return `/api/budgets/${encodeURIComponent(budgetId)}/dashboard`;
}

function preferencesUrl(budgetId: string): string {
	return `${dashboardUrl(budgetId)}/preferences`;
}

export function useDashboard(userId: string, budgetId: string) {
	return useQuery({
		queryKey: queryKeys.dashboard(userId, budgetId),
		queryFn: () => ledgerRequest<DashboardResponse>(dashboardUrl(budgetId)),
		enabled: Boolean(userId && budgetId),
	});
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
	const prefsKey = queryKeys.dashboardPreferences(userId, budgetId);
	const dashKey = queryKeys.dashboard(userId, budgetId);
	return useMutation({
		mutationFn: (input: UpdateDashboardPreferencesInput) =>
			ledgerRequest<DashboardPreferences>(
				preferencesUrl(budgetId),
				"PUT",
				input,
			),
		onSuccess: (updated) => {
			queryClient.setQueryData(prefsKey, updated);
			return Promise.all([
				queryClient.invalidateQueries({ queryKey: prefsKey }),
				queryClient.invalidateQueries({ queryKey: dashKey }),
			]);
		},
	});
}

export function useResetDashboardPreferences(userId: string, budgetId: string) {
	const queryClient = useQueryClient();
	const prefsKey = queryKeys.dashboardPreferences(userId, budgetId);
	const dashKey = queryKeys.dashboard(userId, budgetId);
	return useMutation({
		mutationFn: () =>
			ledgerRequest<DashboardPreferences>(
				`${preferencesUrl(budgetId)}/reset`,
				"POST",
			),
		onSuccess: (resetPrefs) => {
			queryClient.setQueryData(prefsKey, resetPrefs);
			return Promise.all([
				queryClient.invalidateQueries({ queryKey: prefsKey }),
				queryClient.invalidateQueries({ queryKey: dashKey }),
			]);
		},
	});
}
