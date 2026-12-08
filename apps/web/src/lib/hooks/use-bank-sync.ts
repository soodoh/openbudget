import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	BankConnectionDto,
	BankSyncOverview,
	ConnectBankInput,
	LinkBankAccountsInput,
	LinkBankAccountsResult,
	PendingTransactionDto,
	SyncNowResult,
	UnmatchTransactionResult,
} from "@/lib/contracts/bank-sync";
import type { TransactionDto } from "@/lib/contracts/ledger";
import {
	invalidateBudgetFinancialQueries,
	queryKeys,
} from "@/lib/contracts/query-keys";
import { ledgerRequest } from "@/lib/hooks/use-accounts";

export const bankSyncUrl = (budgetId: string) =>
	`/api/budgets/${encodeURIComponent(budgetId)}/bank-sync`;
const connectionUrl = (budgetId: string, connectionId: string) =>
	`${bankSyncUrl(budgetId)}/connections/${encodeURIComponent(connectionId)}`;

/** Bank Sync status and the signed-in member's Bank Sync permissions. */
export function useBankSyncOverview(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.bankSync(budgetId),
		queryFn: () => ledgerRequest<BankSyncOverview>(bankSyncUrl(budgetId)),
		enabled: Boolean(budgetId),
	});
}

/** A Bank Sync mutation that refreshes everything under `queryKeys.bankSync`. */
function useBankSyncMutation<T, Input>(
	budgetId: string,
	mutationFn: (input: Input) => Promise<T>,
) {
	const client = useQueryClient();
	return useMutation({
		mutationFn,
		onSuccess: () =>
			client.invalidateQueries({ queryKey: queryKeys.bankSync(budgetId) }),
	});
}

export function useConnectBank(budgetId: string) {
	return useBankSyncMutation(budgetId, (input: ConnectBankInput) =>
		ledgerRequest<BankConnectionDto>(
			`${bankSyncUrl(budgetId)}/connections`,
			"POST",
			input,
		),
	);
}

export function useReconnectBank(budgetId: string) {
	return useBankSyncMutation(
		budgetId,
		({
			connectionId,
			setupToken,
		}: {
			connectionId: string;
			setupToken: string;
		}) =>
			ledgerRequest<BankConnectionDto>(
				`${connectionUrl(budgetId, connectionId)}/reconnect`,
				"POST",
				{ setupToken },
			),
	);
}

export function useRefreshBankConnection(budgetId: string) {
	return useBankSyncMutation(budgetId, (connectionId: string) =>
		ledgerRequest<BankConnectionDto>(
			`${connectionUrl(budgetId, connectionId)}/refresh`,
			"POST",
		),
	);
}

/** Linked accounts of the Budget, read from the Bank Sync overview. */
export function useBankAccountLinks(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.bankSync(budgetId),
		queryFn: () => ledgerRequest<BankSyncOverview>(bankSyncUrl(budgetId)),
		enabled: Boolean(budgetId),
		select: (overview) => overview.links,
	});
}

/** A Bank Sync mutation that also writes ledger rows. */
function useBankSyncLedgerMutation<T, Input>(
	budgetId: string,
	mutationFn: (input: Input) => Promise<T>,
) {
	const client = useQueryClient();
	return useMutation({
		mutationFn,
		onSuccess: () =>
			Promise.all([
				client.invalidateQueries({ queryKey: queryKeys.bankSync(budgetId) }),
				invalidateBudgetFinancialQueries(client, budgetId),
			]),
	});
}

export function useLinkBankAccounts(budgetId: string) {
	return useBankSyncLedgerMutation(
		budgetId,
		({
			connectionId,
			input,
		}: {
			connectionId: string;
			input: LinkBankAccountsInput;
		}) =>
			ledgerRequest<LinkBankAccountsResult>(
				`${connectionUrl(budgetId, connectionId)}/links`,
				"POST",
				input,
			),
	);
}

export function useSyncBankConnection(budgetId: string) {
	return useBankSyncLedgerMutation(budgetId, (connectionId: string) =>
		ledgerRequest<SyncNowResult>(
			`${connectionUrl(budgetId, connectionId)}/sync`,
			"POST",
		),
	);
}

/** Unmatch: splits a Transaction Match back into the entry and the import. */
export function useUnmatchTransaction(budgetId: string) {
	return useBankSyncLedgerMutation(budgetId, (transactionId: string) =>
		ledgerRequest<UnmatchTransactionResult>(
			`${bankSyncUrl(budgetId)}/transactions/${encodeURIComponent(transactionId)}/unmatch`,
			"POST",
		),
	);
}

/** The Budget's Pending Transactions, for the Register's Pending section. */
export function usePendingTransactions(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.pendingTransactions(budgetId),
		queryFn: () =>
			ledgerRequest<PendingTransactionDto[]>(
				`${bankSyncUrl(budgetId)}/pending`,
			),
		enabled: Boolean(budgetId),
	});
}

/** Enter Now: promotes a Pending Transaction into an uncleared transaction. */
export function useEnterPendingTransaction(budgetId: string) {
	return useBankSyncLedgerMutation(budgetId, (pendingId: string) =>
		ledgerRequest<TransactionDto>(
			`${bankSyncUrl(budgetId)}/pending/${encodeURIComponent(pendingId)}/enter`,
			"POST",
		),
	);
}

export function useDisconnectBank(budgetId: string) {
	return useBankSyncMutation(budgetId, (connectionId: string) =>
		ledgerRequest<{ ok: true }>(
			connectionUrl(budgetId, connectionId),
			"DELETE",
		),
	);
}
