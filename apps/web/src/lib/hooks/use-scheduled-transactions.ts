import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	CreateScheduledInput,
	ScheduledOccurrenceInput,
	ScheduledTransactionDto,
	UpdateScheduledInput,
} from "../contracts/planning";
import {
	invalidateBudgetFinancialQueries,
	queryKeys,
} from "../contracts/query-keys";
import type {
	PostOccurrenceResult,
	SkipOccurrenceResult,
} from "../services/scheduled-transaction-service";

const schedulesPath = (budgetId: string) =>
	`/api/budgets/${budgetId}/scheduled-transactions`;

async function readErrorMessage(
	res: Response,
	fallback: string,
): Promise<string> {
	const data = (await res.json().catch(() => null)) as {
		error?: string;
	} | null;
	return typeof data?.error === "string" && data.error.length > 0
		? data.error
		: fallback;
}

export function useScheduledTransactions(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.scheduledTransactions(budgetId),
		queryFn: async () => {
			const res = await fetch(schedulesPath(budgetId));
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to fetch scheduled transactions"),
				);
			}
			return res.json() as Promise<ScheduledTransactionDto[]>;
		},
	});
}

export function useCreateScheduledTransaction(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (input: CreateScheduledInput) => {
			const res = await fetch(schedulesPath(budgetId), {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(input),
			});
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to create scheduled transaction"),
				);
			}
			return res.json() as Promise<ScheduledTransactionDto>;
		},
		onSuccess: () => invalidateBudgetFinancialQueries(queryClient, budgetId),
	});
}

export function useUpdateScheduledTransaction(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async ({
			scheduleId,
			...input
		}: UpdateScheduledInput & { scheduleId: string }) => {
			const res = await fetch(`${schedulesPath(budgetId)}/${scheduleId}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(input),
			});
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to update scheduled transaction"),
				);
			}
			return res.json() as Promise<ScheduledTransactionDto>;
		},
		onSuccess: () => invalidateBudgetFinancialQueries(queryClient, budgetId),
	});
}

export function useDeleteScheduledTransaction(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (scheduleId: string) => {
			const res = await fetch(`${schedulesPath(budgetId)}/${scheduleId}`, {
				method: "DELETE",
			});
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to delete scheduled transaction"),
				);
			}
		},
		onSuccess: () => invalidateBudgetFinancialQueries(queryClient, budgetId),
	});
}

export function usePostScheduledOccurrence(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async ({
			scheduleId,
			occurrenceDate,
		}: ScheduledOccurrenceInput & { scheduleId: string }) => {
			const res = await fetch(`${schedulesPath(budgetId)}/${scheduleId}/post`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ occurrenceDate }),
			});
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to post scheduled occurrence"),
				);
			}
			return res.json() as Promise<PostOccurrenceResult>;
		},
		onSuccess: () => invalidateBudgetFinancialQueries(queryClient, budgetId),
	});
}

export function useSkipScheduledOccurrence(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async ({
			scheduleId,
			occurrenceDate,
		}: ScheduledOccurrenceInput & { scheduleId: string }) => {
			const res = await fetch(`${schedulesPath(budgetId)}/${scheduleId}/skip`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ occurrenceDate }),
			});
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to skip scheduled occurrence"),
				);
			}
			return res.json() as Promise<SkipOccurrenceResult>;
		},
		onSuccess: () => invalidateBudgetFinancialQueries(queryClient, budgetId),
	});
}
