import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	BankAccountLinkDto,
	BankConnectionDto,
	BankSyncOverview,
	ConnectBankInput,
	CreatePlaidLinkTokenInput,
	LinkBankAccountsInput,
	LinkBankAccountsResult,
	PendingTransactionDto,
	PlaidLinkTokenDto,
	ReconnectSessionDto,
	SyncNowResult,
	UnlinkTransferResult,
	UnmatchTransactionResult,
	UpdateBankAccountLinkInput,
	UpdateBankConnectionScheduleInput,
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

/** How often the overview refreshes while a background sync runs. */
export const SYNC_PROGRESS_POLL_MS = 2_000;

const anySyncing = (overview: BankSyncOverview | undefined) =>
	overview?.connections.some((connection) => connection.syncing) ?? false;

/**
 * The overview query. It polls while a background sync runs, and when a sync
 * ends it refreshes the ledger queries the sync may have changed.
 */
function useBankSyncOverviewQuery<T = BankSyncOverview>(
	budgetId: string,
	select?: (overview: BankSyncOverview) => T,
) {
	const client = useQueryClient();
	const queryKey = queryKeys.bankSync(budgetId);
	return useQuery({
		queryKey,
		queryFn: async () => {
			const before = client.getQueryData<BankSyncOverview>(queryKey);
			const overview = await ledgerRequest<BankSyncOverview>(
				bankSyncUrl(budgetId),
			);
			if (anySyncing(before) && !anySyncing(overview)) {
				void invalidateBudgetFinancialQueries(client, budgetId);
				void client.invalidateQueries({
					queryKey: queryKeys.pendingTransactions(budgetId),
				});
			}
			return overview;
		},
		enabled: Boolean(budgetId),
		refetchInterval: (query) =>
			anySyncing(query.state.data) ? SYNC_PROGRESS_POLL_MS : false,
		select,
	});
}

/** Bank Sync status and the signed-in member's Bank Sync permissions. */
export function useBankSyncOverview(budgetId: string) {
	return useBankSyncOverviewQuery(budgetId);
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

export function useCreatePlaidLinkToken(budgetId: string) {
	return useMutation({
		mutationFn: (input: CreatePlaidLinkTokenInput) =>
			ledgerRequest<PlaidLinkTokenDto>(
				`${bankSyncUrl(budgetId)}/plaid/link-token`,
				"POST",
				input,
			),
	});
}

export function useCreateReconnectSession(budgetId: string) {
	return useMutation({
		mutationFn: (connectionId: string) =>
			ledgerRequest<ReconnectSessionDto>(
				`${connectionUrl(budgetId, connectionId)}/reconnect-session`,
				"POST",
			),
	});
}

export function useReconnectBank(budgetId: string) {
	return useBankSyncMutation(
		budgetId,
		({
			connectionId,
			setupToken,
		}: {
			connectionId: string;
			setupToken?: string;
		}) =>
			ledgerRequest<BankConnectionDto>(
				`${connectionUrl(budgetId, connectionId)}/reconnect`,
				"POST",
				setupToken ? { setupToken } : {},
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
	return useBankSyncOverviewQuery(budgetId, (overview) => overview.links);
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

/**
 * Sync Now for a connection, or for one linked account with `linkId`. The
 * server answers at once; the overview then polls until the sync ends. A
 * refusal within the cooldown is a `429` `LedgerRequestError` whose body
 * carries `retryAfterSeconds`.
 */
export function useSyncBankConnection(budgetId: string) {
	const client = useQueryClient();
	const queryKey = queryKeys.bankSync(budgetId);
	return useMutation({
		mutationFn: ({
			connectionId,
			linkId,
		}: {
			connectionId: string;
			linkId?: string;
		}) =>
			ledgerRequest<SyncNowResult>(
				linkId
					? `${connectionUrl(budgetId, connectionId)}/links/${encodeURIComponent(linkId)}/sync`
					: `${connectionUrl(budgetId, connectionId)}/sync`,
				"POST",
			),
		onSuccess: ({ connection }) => {
			// Show it as running first: a sync that ends before the next overview
			// arrives must still refresh what it changed.
			client.setQueryData<BankSyncOverview>(
				queryKey,
				(overview) =>
					overview && {
						...overview,
						connections: overview.connections.map((current) =>
							current.id === connection.id ? connection : current,
						),
					},
			);
			return client.invalidateQueries({ queryKey });
		},
	});
}

/** Owner only: how often the connection syncs. */
export function useUpdateBankConnectionSchedule(budgetId: string) {
	return useBankSyncMutation(
		budgetId,
		({
			connectionId,
			...input
		}: UpdateBankConnectionScheduleInput & { connectionId: string }) =>
			ledgerRequest<BankConnectionDto>(
				connectionUrl(budgetId, connectionId),
				"PATCH",
				input,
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

export function useUnlinkTransfer(budgetId: string) {
	return useBankSyncLedgerMutation(budgetId, (transactionId: string) =>
		ledgerRequest<UnlinkTransferResult>(
			`${bankSyncUrl(budgetId)}/transactions/${encodeURIComponent(transactionId)}/unlink`,
			"POST",
		),
	);
}

/** Owner only: change a linked account's Sync Mode. */
export function useSetBankLinkSyncMode(budgetId: string) {
	return useBankSyncMutation(
		budgetId,
		({
			link,
			input,
		}: {
			link: Pick<BankAccountLinkDto, "id" | "bankConnectionId">;
			input: UpdateBankAccountLinkInput;
		}) =>
			ledgerRequest<BankAccountLinkDto>(
				`${connectionUrl(budgetId, link.bankConnectionId)}/links/${encodeURIComponent(link.id)}`,
				"PATCH",
				input,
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
