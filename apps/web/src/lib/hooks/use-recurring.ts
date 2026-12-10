import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Day, Month } from "../contracts/common";
import {
	invalidateBudgetFinancialQueries,
	queryKeys,
} from "../contracts/query-keys";
import type {
	LinkScheduledOccurrenceInput,
	RecurringLinkCandidateDto,
	RecurringMonthDto,
} from "../contracts/recurring";
import type { LinkOccurrenceResult } from "../services/scheduled-transaction-service";

async function readError(res: Response, fallback: string): Promise<Error> {
	const data = (await res.json().catch(() => null)) as {
		error?: string;
	} | null;
	return new Error(data?.error || fallback);
}

export function useRecurringMonth(budgetId: string, month: Month) {
	return useQuery({
		queryKey: queryKeys.recurringMonth(budgetId, month),
		queryFn: async () => {
			const params = new URLSearchParams({ month });
			const res = await fetch(
				`/api/budgets/${budgetId}/recurring?${params.toString()}`,
			);
			if (!res.ok) {
				throw await readError(
					res,
					"Failed to fetch Scheduled Transaction occurrences",
				);
			}
			return res.json() as Promise<RecurringMonthDto>;
		},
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
				throw await readError(res, "Failed to fetch transactions to link");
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
				throw await readError(res, "Failed to link the transaction");
			}
			return res.json() as Promise<LinkOccurrenceResult>;
		},
		onSuccess: () => invalidateBudgetFinancialQueries(queryClient, budgetId),
	});
}
