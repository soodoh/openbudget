import { useQuery } from "@tanstack/react-query";
import type {
	AccountBalanceSnapshotDto,
	ImportAccountBalanceSnapshotsCsvInput,
	ImportAccountBalanceSnapshotsCsvResult,
	UpsertAccountBalanceSnapshotInput,
} from "@/lib/contracts/ledger";
import { queryKeys } from "@/lib/contracts/query-keys";
import { ledgerRequest, useLedgerMutation } from "./use-accounts";

const snapshotsUrl = (budgetId: string, accountId: string) =>
	`/api/budgets/${encodeURIComponent(budgetId)}/accounts/${encodeURIComponent(accountId)}/snapshots`;

export function useAccountBalanceSnapshots(
	budgetId: string,
	accountId: string,
) {
	return useQuery({
		queryKey: queryKeys.accountSnapshots(budgetId, accountId),
		queryFn: () =>
			ledgerRequest<AccountBalanceSnapshotDto[]>(
				snapshotsUrl(budgetId, accountId),
			),
		enabled: Boolean(budgetId && accountId),
	});
}

export function useUpsertAccountBalanceSnapshot(
	budgetId: string,
	accountId: string,
) {
	return useLedgerMutation(
		budgetId,
		(input: UpsertAccountBalanceSnapshotInput) =>
			ledgerRequest<AccountBalanceSnapshotDto>(
				snapshotsUrl(budgetId, accountId),
				"PUT",
				input,
			),
	);
}

export function useDeleteAccountBalanceSnapshot(
	budgetId: string,
	accountId: string,
) {
	return useLedgerMutation(budgetId, (snapshotId: string) =>
		ledgerRequest<{ ok: true }>(
			`${snapshotsUrl(budgetId, accountId)}/${encodeURIComponent(snapshotId)}`,
			"DELETE",
		),
	);
}

export function useImportAccountBalanceSnapshotsCsv(
	budgetId: string,
	accountId: string,
) {
	return useLedgerMutation(
		budgetId,
		(input: ImportAccountBalanceSnapshotsCsvInput) =>
			ledgerRequest<ImportAccountBalanceSnapshotsCsvResult>(
				`${snapshotsUrl(budgetId, accountId)}/import`,
				"POST",
				input,
			),
	);
}
