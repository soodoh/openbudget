import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Day, Month } from "../contracts/common";
import type {
	ScheduledOccurrenceInput,
	ScheduledTransactionDto,
} from "../contracts/planning";
import {
	invalidateBudgetFinancialQueries,
	queryKeys,
} from "../contracts/query-keys";
import type {
	DetectedRecurringCandidateDto,
	DismissDetectedRecurringInput,
	LinkScheduledOccurrenceInput,
	PromoteDetectedRecurringInput,
	RecurringLinkCandidateDto,
	RecurringMonthDto,
	RecurringOccurrenceDto,
} from "../contracts/recurring";
import type {
	LinkOccurrenceResult,
	UndoOccurrenceOverrideResult,
} from "../services/scheduled-transaction-service";
import { readErrorMessage } from "./read-error-message";

export function useRecurringMonth(budgetId: string, month: Month) {
	return useQuery({
		queryKey: queryKeys.recurringMonth(budgetId, month),
		queryFn: async () => {
			const params = new URLSearchParams({ month });
			const res = await fetch(
				`/api/budgets/${budgetId}/recurring?${params.toString()}`,
			);
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(
						res,
						"Failed to fetch Scheduled Transaction occurrences",
					),
				);
			}
			return res.json() as Promise<RecurringMonthDto>;
		},
	});
}

/** A schedule's posted and linked occurrences. */
export function useRecurringScheduleHistory(
	budgetId: string,
	scheduleId: string,
) {
	return useQuery({
		queryKey: queryKeys.recurringScheduleHistory(budgetId, scheduleId),
		queryFn: async () => {
			const res = await fetch(
				`/api/budgets/${budgetId}/scheduled-transactions/${scheduleId}/history`,
			);
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to fetch the schedule's history"),
				);
			}
			return res.json() as Promise<RecurringOccurrenceDto[]>;
		},
	});
}

/** The Detected Recurring candidates found in the budget's ledger. */
export function useDetectedRecurring(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.recurringDetected(budgetId),
		queryFn: async () => {
			const res = await fetch(`/api/budgets/${budgetId}/recurring/detected`);
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(
						res,
						"Failed to fetch Detected Recurring candidates",
					),
				);
			}
			return res.json() as Promise<DetectedRecurringCandidateDto[]>;
		},
	});
}

/** Dismiss a candidate's pattern for good; it leaves the list at once. */
export function useDismissDetectedRecurring(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (input: DismissDetectedRecurringInput) => {
			const res = await fetch(
				`/api/budgets/${budgetId}/recurring/detected/dismiss`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(input),
				},
			);
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to dismiss the pattern"),
				);
			}
		},
		onSuccess: () =>
			queryClient.invalidateQueries({
				queryKey: queryKeys.recurringDetected(budgetId),
			}),
	});
}

/** Add a candidate to Recurring as a Scheduled Transaction. */
export function usePromoteDetectedRecurring(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (input: PromoteDetectedRecurringInput) => {
			const res = await fetch(
				`/api/budgets/${budgetId}/recurring/detected/promote`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(input),
				},
			);
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to add to Recurring"),
				);
			}
			return res.json() as Promise<ScheduledTransactionDto>;
		},
		onSuccess: () => invalidateBudgetFinancialQueries(queryClient, budgetId),
	});
}

/** The transactions that can be linked to one occurrence; idle without one. */
export function useRecurringLinkCandidates(
	budgetId: string,
	target: { scheduleId: string; occurrenceDate: Day } | null,
) {
	return useQuery({
		queryKey: queryKeys.recurringLinkCandidates(
			budgetId,
			target?.scheduleId ?? "",
			target?.occurrenceDate ?? "",
		),
		enabled: target !== null,
		queryFn: async () => {
			if (!target) return [];
			const params = new URLSearchParams({
				occurrenceDate: target.occurrenceDate,
			});
			const res = await fetch(
				`/api/budgets/${budgetId}/scheduled-transactions/${target.scheduleId}/link-candidates?${params.toString()}`,
			);
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to fetch transactions to link"),
				);
			}
			return res.json() as Promise<RecurringLinkCandidateDto[]>;
		},
	});
}

export function useLinkScheduledOccurrence(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async ({
			scheduleId,
			...input
		}: LinkScheduledOccurrenceInput & { scheduleId: string }) => {
			const res = await fetch(
				`/api/budgets/${budgetId}/scheduled-transactions/${scheduleId}/link`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(input),
				},
			);
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to link the transaction"),
				);
			}
			return res.json() as Promise<LinkOccurrenceResult>;
		},
		onSuccess: () => invalidateBudgetFinancialQueries(queryClient, budgetId),
	});
}

/** Undo skip / Unlink: removes one occurrence's Skip or Link. */
export function useUndoScheduledOccurrenceOverride(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async ({
			scheduleId,
			occurrenceDate,
		}: ScheduledOccurrenceInput & { scheduleId: string }) => {
			const res = await fetch(
				`/api/budgets/${budgetId}/scheduled-transactions/${scheduleId}/undo`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ occurrenceDate }),
				},
			);
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(
						res,
						"Failed to undo scheduled occurrence override",
					),
				);
			}
			return res.json() as Promise<UndoOccurrenceOverrideResult>;
		},
		onSuccess: () => invalidateBudgetFinancialQueries(queryClient, budgetId),
	});
}
