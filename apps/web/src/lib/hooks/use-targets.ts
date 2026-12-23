import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Month } from "../contracts/common";
import type { TargetDto, UpsertTargetInput } from "../contracts/planning";
import {
	invalidateBudgetFinancialQueries,
	queryKeys,
} from "../contracts/query-keys";
import { readErrorMessage } from "./read-error-message";

export function useTargets(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.targets(budgetId),
		queryFn: async () => {
			const res = await fetch(`/api/budgets/${budgetId}/targets`);
			if (!res.ok) throw new Error("Failed to fetch targets");
			return res.json() as Promise<TargetDto[]>;
		},
	});
}

export function useUpsertTarget(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async ({
			categoryId,
			...input
		}: UpsertTargetInput & { categoryId: string }) => {
			const res = await fetch(
				`/api/budgets/${budgetId}/targets/${categoryId}`,
				{
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(input),
				},
			);
			if (!res.ok)
				throw new Error(await readErrorMessage(res, "Failed to save target"));
			return res.json() as Promise<TargetDto>;
		},
		onSuccess: () => invalidateBudgetFinancialQueries(queryClient, budgetId),
	});
}

export function useSetTargetSnooze(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async ({
			categoryId,
			month,
			snoozed,
		}: {
			categoryId: string;
			month: Month;
			snoozed: boolean;
		}) => {
			const res = await fetch(
				`/api/budgets/${budgetId}/targets/${categoryId}/snooze/${month}`,
				{ method: snoozed ? "PUT" : "DELETE" },
			);
			if (!res.ok)
				throw new Error(
					snoozed ? "Failed to snooze Target" : "Failed to unsnooze Target",
				);
		},
		onSuccess: () =>
			queryClient.invalidateQueries({
				queryKey: queryKeys.budgetGrids(budgetId),
			}),
	});
}

export function useDeleteTarget(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (categoryId: string) => {
			const res = await fetch(
				`/api/budgets/${budgetId}/targets/${categoryId}`,
				{ method: "DELETE" },
			);
			if (!res.ok)
				throw new Error(await readErrorMessage(res, "Failed to delete target"));
		},
		onSuccess: () => invalidateBudgetFinancialQueries(queryClient, budgetId),
	});
}
