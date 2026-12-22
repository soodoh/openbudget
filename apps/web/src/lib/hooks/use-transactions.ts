import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type {
	BulkTransactionInput,
	CreateTransactionInput,
	DeleteTransactionInput,
	TransactionDto,
	TransactionListFilter,
	TransactionListResponse,
	UpdateTransactionInput,
} from "@/lib/contracts/ledger";
import { queryKeys } from "@/lib/contracts/query-keys";
import { ledgerRequest, useLedgerMutation } from "./use-accounts";

const transactionsUrl = (budgetId: string) =>
	`/api/budgets/${encodeURIComponent(budgetId)}/transactions`;
const transactionUrl = (budgetId: string, transactionId: string) =>
	`${transactionsUrl(budgetId)}/${encodeURIComponent(transactionId)}`;

export function buildTransactionFilterParams(
	filter: TransactionListFilter,
): URLSearchParams {
	const query = new URLSearchParams();
	for (const [name, value] of Object.entries(filter)) {
		if (value === undefined) continue;
		if (Array.isArray(value)) {
			for (const item of value) {
				query.append(name, String(item));
			}
		} else {
			query.set(name, String(value));
		}
	}
	return query;
}

export function useTransactions(
	budgetId: string,
	filter: TransactionListFilter = {},
	enabled = true,
) {
	const query = buildTransactionFilterParams(filter);
	return useQuery({
		queryKey: queryKeys.transactionList(budgetId, filter),
		queryFn: () =>
			ledgerRequest<TransactionListResponse>(
				`${transactionsUrl(budgetId)}?${query}`,
			),
		enabled: Boolean(budgetId) && enabled,
	});
}

/** The matching rows page by page, for lists with **Load More**. */
export function useTransactionPages(
	budgetId: string,
	filter: TransactionListFilter,
	enabled = true,
) {
	return useInfiniteQuery({
		queryKey: [...queryKeys.transactionList(budgetId, filter), "infinite"],
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) => {
			const query = buildTransactionFilterParams({
				...filter,
				...(pageParam ? { cursor: pageParam } : {}),
			});
			return ledgerRequest<TransactionListResponse>(
				`${transactionsUrl(budgetId)}?${query}`,
			);
		},
		getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
		enabled: Boolean(budgetId) && enabled,
	});
}

/** Rows of every loaded page, each once even if a new row shifted the pages. */
export function mergeTransactionPages(
	pages: readonly TransactionListResponse[] | undefined,
): TransactionDto[] {
	const byId = new Map<string, TransactionDto>();
	for (const tx of pages?.flatMap((page) => page.transactions) ?? []) {
		if (!byId.has(tx.id)) byId.set(tx.id, tx);
	}
	return [...byId.values()];
}

export function useCreateTransaction(budgetId: string) {
	return useLedgerMutation(budgetId, (input: CreateTransactionInput) =>
		ledgerRequest<TransactionDto>(transactionsUrl(budgetId), "POST", input),
	);
}

export function useUpdateTransaction(budgetId: string) {
	return useLedgerMutation(
		budgetId,
		({
			transactionId,
			...input
		}: UpdateTransactionInput & { transactionId: string }) =>
			ledgerRequest<TransactionDto>(
				transactionUrl(budgetId, transactionId),
				"PATCH",
				input,
			),
	);
}

export function useDeleteTransaction(budgetId: string) {
	return useLedgerMutation(
		budgetId,
		({
			transactionId,
			confirmedSplitRemovals,
		}: DeleteTransactionInput & { transactionId: string }) =>
			ledgerRequest<{ ok: true }>(
				transactionUrl(budgetId, transactionId),
				"DELETE",
				confirmedSplitRemovals ? { confirmedSplitRemovals } : undefined,
			),
	);
}

export function useBulkTransactionAction(budgetId: string) {
	return useLedgerMutation(budgetId, (input: BulkTransactionInput) =>
		ledgerRequest<{ ok: true; count: number }>(
			`${transactionsUrl(budgetId)}/bulk`,
			"POST",
			input,
		),
	);
}
