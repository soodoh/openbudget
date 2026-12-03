import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	AssignmentBatchInput,
	GridData,
	MoveMoneyInput,
} from "../contracts/budget";
import {
	invalidateBudgetFinancialQueries,
	queryKeys,
} from "../contracts/query-keys";

export function useBudgetGrid(budgetId: string, month: string) {
	return useQuery({
		queryKey: queryKeys.budgetGrid(budgetId, month),
		queryFn: async () => {
			const res = await fetch(`/api/budgets/${budgetId}/grid?month=${month}`);
			if (!res.ok) throw new Error("Failed to fetch grid data");
			return res.json() as Promise<GridData>;
		},
	});
}

function useGridMutation<Input>(
	budgetId: string,
	action: string,
	method: "PUT" | "POST",
) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (input: Input) => {
			const res = await fetch(`/api/budgets/${budgetId}/grid/${action}`, {
				method,
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(input),
			});
			if (!res.ok) {
				const body = (await res.json().catch(() => null)) as {
					error?: string;
				} | null;
				throw Object.assign(new Error(body?.error ?? `Failed to ${action}`), {
					status: res.status,
				});
			}
			return res.json() as Promise<{ ok: true }>;
		},
		onSuccess: () => invalidateBudgetFinancialQueries(queryClient, budgetId),
	});
}

export function useAssignMoney(budgetId: string) {
	return useGridMutation<{ categoryId: string; month: string; amount: number }>(
		budgetId,
		"assign",
		"PUT",
	);
}

export function useBatchAssign(budgetId: string) {
	return useGridMutation<AssignmentBatchInput>(
		budgetId,
		"batch-assign",
		"POST",
	);
}

export function useMoveMoney(budgetId: string) {
	return useGridMutation<MoveMoneyInput>(budgetId, "move-money", "POST");
}
