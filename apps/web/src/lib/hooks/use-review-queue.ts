import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { ReviewQueueSummary } from "@/lib/contracts/budget";
import type {
	TransactionListFilter,
	TransactionListResponse,
} from "@/lib/contracts/ledger";
import { queryKeys } from "@/lib/contracts/query-keys";
import { ledgerRequest } from "./use-accounts";
import { buildTransactionFilterParams } from "./use-transactions";

export const REVIEW_QUEUE_PAGE_SIZE = 200;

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

/** The Review Queue's rows for one Reviewer tab, paginated by cursor. */
export function useReviewQueueRows(
	budgetId: string,
	filter: TransactionListFilter,
	pageSize = REVIEW_QUEUE_PAGE_SIZE,
) {
	const baseFilter: TransactionListFilter = { ...filter, limit: pageSize };
	return useInfiniteQuery({
		queryKey: [
			...queryKeys.transactionList(budgetId, baseFilter),
			"review-queue",
		],
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) => {
			const query = buildTransactionFilterParams({
				...baseFilter,
				...(pageParam ? { cursor: pageParam } : {}),
			});
			return ledgerRequest<TransactionListResponse>(
				`/api/budgets/${encodeURIComponent(budgetId)}/transactions?${query}`,
			);
		},
		getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
		enabled: Boolean(budgetId),
	});
}
