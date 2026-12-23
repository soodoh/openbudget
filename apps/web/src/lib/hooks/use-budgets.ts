import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	BudgetDetails,
	BudgetSummary,
	BudgetTemplateId,
	FreshStartInput,
	UpdateBudgetInput,
} from "../contracts/budget";
import type { BudgetMode, Month } from "../contracts/common";
import type {
	FlexBucketSuggestion,
	FreshStartRolloverBalance,
} from "../contracts/forecast";
import type { FreshStartInvestmentAccount } from "../contracts/investments";
import {
	invalidateBudgetFinancialQueries,
	queryKeys,
} from "../contracts/query-keys";

export function useBudgets(options?: { enabled: boolean }) {
	return useQuery({
		...options,
		queryKey: queryKeys.budgets(),
		queryFn: async () => {
			const res = await fetch("/api/budgets");
			if (!res.ok) throw new Error("Failed to fetch budgets");
			return res.json() as Promise<BudgetSummary[]>;
		},
	});
}

async function mutateBudget<T>(
	path: string,
	method: "POST" | "PATCH" | "DELETE",
	input?: object,
): Promise<T> {
	const res = await fetch(`/api/budgets${path}`, {
		method,
		...(input === undefined
			? {}
			: {
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(input),
				}),
	});
	if (!res.ok) {
		const body = (await res.json().catch(() => null)) as {
			error?: string;
		} | null;
		throw new Error(body?.error ?? "Budget request failed");
	}
	return res.json() as Promise<T>;
}

export function useCreateBudget() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (input: {
			name: string;
			currency?: string;
			template?: BudgetTemplateId;
			mode?: BudgetMode;
			timezone?: string;
		}) => mutateBudget<BudgetDetails>("", "POST", input),
		onSuccess: () =>
			queryClient.invalidateQueries({ queryKey: queryKeys.budgets() }),
	});
}

export function useUpdateBudget(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (input: UpdateBudgetInput) =>
			mutateBudget<BudgetDetails>(`/${budgetId}`, "PATCH", input),
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: queryKeys.budgets() }),
				invalidateBudgetFinancialQueries(queryClient, budgetId),
			]);
		},
	});
}

export function useDeleteBudget(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: () => mutateBudget<{ ok: true }>(`/${budgetId}`, "DELETE"),
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: queryKeys.budgets() }),
				invalidateBudgetFinancialQueries(queryClient, budgetId),
			]);
		},
	});
}

/** Suggested Flex Buckets for a Zero-Based → Forecast Fresh Start. */
export function useFlexBucketSuggestions(budgetId: string, enabled: boolean) {
	return useQuery({
		queryKey: queryKeys.freshStartReview(budgetId, "flex-buckets"),
		queryFn: async () => {
			const res = await fetch(
				`/api/budgets/${budgetId}/fresh-start/flex-bucket-suggestions`,
			);
			if (!res.ok) throw new Error("Failed to load Flex Bucket suggestions");
			return res.json() as Promise<FlexBucketSuggestion[]>;
		},
		enabled,
	});
}

/**
 * Every Rollover a Forecast → Forecast Fresh Start from `startMonth` carries
 * over, with its current balance.
 */
export function useFreshStartRolloverBalances(
	budgetId: string,
	startMonth: Month,
	enabled: boolean,
) {
	return useQuery({
		queryKey: queryKeys.freshStartReview(
			budgetId,
			"rollover-balances",
			startMonth,
		),
		queryFn: async () => {
			const res = await fetch(
				`/api/budgets/${budgetId}/fresh-start/rollover-balances?month=${startMonth}`,
			);
			if (!res.ok) throw new Error("Failed to load Rollover balances");
			return res.json() as Promise<FreshStartRolloverBalance[]>;
		},
		enabled,
	});
}

/** The open Investment Accounts a Fresh Start carries over. */
export function useFreshStartInvestmentAccounts(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.freshStartReview(budgetId, "investment-accounts"),
		queryFn: async () => {
			const res = await fetch(
				`/api/budgets/${budgetId}/fresh-start/investment-accounts`,
			);
			if (!res.ok) throw new Error("Failed to load Investment Accounts");
			return res.json() as Promise<FreshStartInvestmentAccount[]>;
		},
	});
}

export function useFreshStartBudget(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (input: FreshStartInput) =>
			mutateBudget<BudgetDetails>(`/${budgetId}/fresh-start`, "POST", input),
		onSuccess: (created) =>
			Promise.all([
				queryClient.invalidateQueries({ queryKey: queryKeys.budgets() }),
				invalidateBudgetFinancialQueries(queryClient, created.id),
			]),
	});
}
