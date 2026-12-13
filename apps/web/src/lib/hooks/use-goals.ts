import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	CreateSaveUpGoalInput,
	GoalDto,
	GoalListResponse,
	UpdateGoalInput,
} from "../contracts/goals";
import { queryKeys } from "../contracts/query-keys";
import { readErrorMessage } from "./read-error-message";

function invalidateGoalsAndForecast(
	client: ReturnType<typeof useQueryClient>,
	budgetId: string,
) {
	return Promise.all([
		client.invalidateQueries({ queryKey: queryKeys.goals(budgetId) }),
		client.invalidateQueries({ queryKey: queryKeys.forecast(budgetId) }),
	]);
}

export function useGoals(budgetId: string, enabled = true) {
	return useQuery({
		queryKey: queryKeys.goals(budgetId),
		enabled: Boolean(budgetId) && enabled,
		queryFn: async () => {
			const res = await fetch(`/api/budgets/${budgetId}/goals`);
			if (!res.ok) {
				throw new Error(await readErrorMessage(res, "Failed to load Goals"));
			}
			return res.json() as Promise<GoalListResponse>;
		},
	});
}

export function useCreateGoal(budgetId: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: async (input: CreateSaveUpGoalInput) => {
			const res = await fetch(`/api/budgets/${budgetId}/goals`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(input),
			});
			if (!res.ok) {
				throw new Error(await readErrorMessage(res, "Failed to create Goal"));
			}
			return res.json() as Promise<GoalDto>;
		},
		onSuccess: () => invalidateGoalsAndForecast(client, budgetId),
	});
}

export function useUpdateGoal(budgetId: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: async ({
			goalId,
			input,
		}: {
			goalId: string;
			input: UpdateGoalInput;
		}) => {
			const res = await fetch(`/api/budgets/${budgetId}/goals/${goalId}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(input),
			});
			if (!res.ok) {
				throw new Error(await readErrorMessage(res, "Failed to update Goal"));
			}
			return res.json() as Promise<GoalDto>;
		},
		onSuccess: () => invalidateGoalsAndForecast(client, budgetId),
	});
}

export function useDeleteGoal(budgetId: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: async (goalId: string) => {
			const res = await fetch(`/api/budgets/${budgetId}/goals/${goalId}`, {
				method: "DELETE",
			});
			if (!res.ok) {
				throw new Error(await readErrorMessage(res, "Failed to delete Goal"));
			}
			return res.json() as Promise<{ deleted: true }>;
		},
		onSuccess: () => invalidateGoalsAndForecast(client, budgetId),
	});
}

export function useReorderGoals(budgetId: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: async (goalIds: string[]) => {
			const res = await fetch(`/api/budgets/${budgetId}/goals/reorder`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ goalIds }),
			});
			if (!res.ok) {
				throw new Error(await readErrorMessage(res, "Failed to reorder Goals"));
			}
			return res.json() as Promise<GoalListResponse>;
		},
		onSuccess: () => invalidateGoalsAndForecast(client, budgetId),
	});
}
