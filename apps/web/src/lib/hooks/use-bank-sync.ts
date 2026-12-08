import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	BankConnectionDto,
	BankSyncOverview,
	ConnectBankInput,
} from "@/lib/contracts/bank-sync";
import { queryKeys } from "@/lib/contracts/query-keys";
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

export function useDisconnectBank(budgetId: string) {
	return useBankSyncMutation(budgetId, (connectionId: string) =>
		ledgerRequest<{ ok: true }>(
			connectionUrl(budgetId, connectionId),
			"DELETE",
		),
	);
}
