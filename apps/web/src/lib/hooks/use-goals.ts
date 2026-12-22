import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	CreateGoalInput,
	GoalDto,
	GoalListResponse,
	ResolveDoubleCountInput,
	SetFundAllocationInput,
	SetLiabilityTrackingInput,
	UpdateGoalInput,
} from "../contracts/goals";
import {
	invalidateBudgetFinancialQueries,
	queryKeys,
} from "../contracts/query-keys";
import { readErrorMessage } from "./read-error-message";
import { ledgerRequest, useLedgerMutation } from "./use-accounts";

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
		mutationFn: async (input: CreateGoalInput) => {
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
		// Deleting a Goal unlinks its transactions, which changes Actual and
		// Reports, and turns off Transaction Rules that link to it.
		onSuccess: () =>
			Promise.all([
				invalidateBudgetFinancialQueries(client, budgetId),
				client.invalidateQueries({
					queryKey: queryKeys.transactionRules(budgetId),
				}),
			]),
	});
}

/** Allocation writes run one at a time, in the order they were made. */
const allocationScope = (budgetId: string) => ({
	id: `goal-allocations-${budgetId}`,
});

export function useSetFundAllocation(budgetId: string) {
	const client = useQueryClient();
	return useMutation({
		scope: allocationScope(budgetId),
		mutationFn: async ({
			goalId,
			accountId,
			input,
		}: {
			goalId: string;
			accountId: string;
			input: SetFundAllocationInput;
		}) => {
			const res = await fetch(
				`/api/budgets/${budgetId}/goals/${goalId}/allocations/${accountId}`,
				{
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(input),
				},
			);
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to save Fund Allocation"),
				);
			}
			return res.json() as Promise<GoalListResponse>;
		},
		onSuccess: () =>
			client.invalidateQueries({ queryKey: queryKeys.goals(budgetId) }),
	});
}

export function useTrimToFit(budgetId: string) {
	const client = useQueryClient();
	return useMutation({
		scope: allocationScope(budgetId),
		mutationFn: async (accountId: string) => {
			const res = await fetch(
				`/api/budgets/${budgetId}/goals/allocations/${accountId}/trim`,
				{ method: "POST" },
			);
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to trim Fund Allocations"),
				);
			}
			return res.json() as Promise<GoalListResponse>;
		},
		onSuccess: () =>
			client.invalidateQueries({ queryKey: queryKeys.goals(budgetId) }),
	});
}

interface LiabilityRef {
	goalId: string;
	accountId: string;
}

const liabilityUrl = (budgetId: string, { goalId, accountId }: LiabilityRef) =>
	`/api/budgets/${encodeURIComponent(budgetId)}/goals/${encodeURIComponent(goalId)}/liabilities/${encodeURIComponent(accountId)}`;

/** Both change Category **Planned** too, so every planning query refreshes. */
export function useSetLiabilityTracking(budgetId: string) {
	return useLedgerMutation(
		budgetId,
		({ input, ...ref }: LiabilityRef & { input: SetLiabilityTrackingInput }) =>
			ledgerRequest<GoalListResponse>(
				`${liabilityUrl(budgetId, ref)}/tracking`,
				"PUT",
				input,
			),
	);
}

export function useResolveDoubleCount(budgetId: string) {
	return useLedgerMutation(
		budgetId,
		({ input, ...ref }: LiabilityRef & { input: ResolveDoubleCountInput }) =>
			ledgerRequest<GoalListResponse>(
				`${liabilityUrl(budgetId, ref)}/resolve`,
				"POST",
				input,
			),
	);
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
