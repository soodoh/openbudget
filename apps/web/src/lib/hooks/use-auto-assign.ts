import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
	AutoAssignApplyInput,
	AutoAssignPreview,
	AutoAssignPreviewInput,
} from "../contracts/planning";
import {
	invalidateBudgetFinancialQueries,
	queryKeys,
} from "../contracts/query-keys";

export function useAutoAssignPreview(budgetId: string) {
	return useMutation({
		mutationFn: async (input: AutoAssignPreviewInput) => {
			const res = await fetch(`/api/budgets/${budgetId}/auto-assign/preview`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(input),
			});
			if (!res.ok) throw new Error("Failed to preview auto-assign");
			return res.json() as Promise<AutoAssignPreview>;
		},
	});
}

export function useApplyAutoAssign(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (input: AutoAssignApplyInput) => {
			const res = await fetch(`/api/budgets/${budgetId}/auto-assign/apply`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(input),
			});
			if (res.status === 409)
				throw new Error(
					input.strategy === "reduce_overfunding"
						? "Overfunding changed; preview again"
						: "Assigned amounts changed; preview again",
				);
			if (!res.ok) throw new Error("Failed to apply auto-assign");
		},
		onSuccess: () =>
			Promise.all([
				invalidateBudgetFinancialQueries(queryClient, budgetId),
				queryClient.invalidateQueries({
					queryKey: queryKeys.recentMoves(budgetId),
				}),
			]),
	});
}
