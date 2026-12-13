import { useQuery } from "@tanstack/react-query";
import type { ReviewQueueSummary } from "@/lib/contracts/budget";
import type { TransactionListFilter } from "@/lib/contracts/ledger";
import { queryKeys } from "@/lib/contracts/query-keys";
import { ledgerRequest } from "./use-accounts";
import { useTransactions } from "./use-transactions";

export function useReviewQueueSummary(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.reviewQueueSummary(budgetId),
		queryFn: () =>
			ledgerRequest<ReviewQueueSummary>(
				`/api/budgets/${encodeURIComponent(budgetId)}/review-queue/summary`,
			),
		enabled: Boolean(budgetId),
	});
}

/** The Review Queue's rows for one Reviewer tab (see `reviewQueueFilter`). */
export function useReviewQueueRows(
	budgetId: string,
	filter: TransactionListFilter,
) {
	return useTransactions(budgetId, { ...filter, limit: 200 });
}
