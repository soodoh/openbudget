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
import { computeCategoryPlan } from "../planning/target-progress";

export function useBudgetGrid(
	budgetId: string,
	month: string,
	options?: { enabled?: boolean; refetchOnMount?: "always" },
) {
	return useQuery({
		...options,
		queryKey: queryKeys.budgetGrid(budgetId, month),
		queryFn: async () => {
			const res = await fetch(`/api/budgets/${budgetId}/grid?month=${month}`);
			if (!res.ok) throw new Error("Failed to fetch grid data");
			return res.json() as Promise<GridData>;
		},
	});
}

type AssignmentEdit = { categoryId: string; before?: number; after: number };

function withAssignments(grid: GridData, edits: AssignmentEdit[]): GridData {
	const byCategory = new Map(edits.map((edit) => [edit.categoryId, edit]));
	let totalDelta = 0;
	let underfundedDelta = 0;
	const groups = grid.groups.map((group) => {
		let groupDelta = 0;
		const categories = group.categories.map((category) => {
			const edit = byCategory.get(category.id);
			if (
				!edit ||
				(edit.before !== undefined && edit.before !== category.assigned)
			)
				return category;
			const delta = edit.after - category.assigned;
			if (!delta) return category;
			const available = category.available + delta;
			const plan = computeCategoryPlan({
				...category.plan,
				month: grid.month,
				assigned: edit.after,
				activity: category.activity,
				available,
			});
			groupDelta += delta;
			underfundedDelta += plan.needed - category.plan.needed;
			// Keep known credit overspending until the server recalculates card activity and carryover.
			const deficit = Math.max(0, -available);
			const creditOverspent = Math.min(deficit, category.creditOverspent);
			return {
				...category,
				assigned: edit.after,
				available,
				plan,
				creditOverspent,
				cashOverspent: deficit - creditOverspent,
			};
		});
		totalDelta += groupDelta;
		return {
			...group,
			categories,
			assigned: group.assigned + groupDelta,
			available: group.available + groupDelta,
		};
	});
	const breakdown = grid.readyToAssignBreakdown;
	const futureDraw = breakdown.assignedInFuture + breakdown.stealingFromFuture;
	const assignedInFuture = Math.min(
		futureDraw,
		Math.max(0, grid.readyToAssign + futureDraw - totalDelta),
	);
	return {
		...grid,
		groups,
		readyToAssign: grid.readyToAssign - totalDelta,
		readyToAssignBreakdown: {
			...breakdown,
			assignedThisMonth: breakdown.assignedThisMonth + totalDelta,
			assignedInFuture,
			stealingFromFuture: futureDraw - assignedInFuture,
		},
		summary: {
			...grid.summary,
			totalAssigned: grid.summary.totalAssigned + totalDelta,
			totalAvailable: grid.summary.totalAvailable + totalDelta,
			totalUnderfunded: grid.summary.totalUnderfunded + underfundedDelta,
		},
	};
}

function useGridMutation<Input extends { month: string }>(
	budgetId: string,
	action: string,
	method: "PUT" | "POST",
	getEdits?: (input: Input) => AssignmentEdit[],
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
		onMutate: async (input) => {
			if (!getEdits) return;
			const key = queryKeys.budgetGrid(budgetId, input.month);
			await queryClient.cancelQueries({ queryKey: key });
			const previous = queryClient.getQueryData<GridData>(key);
			if (!previous) return;
			const optimistic = queryClient.setQueryData(
				key,
				withAssignments(previous, getEdits(input)),
			);
			return { key, previous, optimistic };
		},
		onError: (error, _input, snapshot) => {
			if (!snapshot) return;
			const { key, previous, optimistic } = snapshot;
			if (queryClient.getQueryData(key) === optimistic)
				queryClient.setQueryData(key, previous);
			if (isAssignmentConflict(error))
				return queryClient.invalidateQueries({ queryKey: key });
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

export function isAssignmentConflict(error: Error): boolean {
	return "status" in error && error.status === 409;
}

export function useAssignMoney(budgetId: string) {
	return useGridMutation<{ categoryId: string; month: string; amount: number }>(
		budgetId,
		"assign",
		"PUT",
		({ categoryId, amount }) => [{ categoryId, after: amount }],
	);
}

export function useApplyAssignmentBatch(budgetId: string) {
	return useGridMutation<AssignmentBatchInput>(
		budgetId,
		"batch-assign",
		"POST",
		({ changes }) => changes,
	);
}

export const useBatchAssign = useApplyAssignmentBatch;

export function useMoveMoney(budgetId: string) {
	return useGridMutation<MoveMoneyInput>(budgetId, "move-money", "POST");
}
