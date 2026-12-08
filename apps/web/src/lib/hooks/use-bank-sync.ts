import { useQuery } from "@tanstack/react-query";
import type { BankSyncOverview } from "@/lib/contracts/bank-sync";
import { queryKeys } from "@/lib/contracts/query-keys";
import { ledgerRequest } from "@/lib/hooks/use-accounts";

export const bankSyncUrl = (budgetId: string) =>
	`/api/budgets/${encodeURIComponent(budgetId)}/bank-sync`;

/** Bank Sync status and the signed-in member's Bank Sync permissions. */
export function useBankSyncOverview(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.bankSync(budgetId),
		queryFn: () => ledgerRequest<BankSyncOverview>(bankSyncUrl(budgetId)),
		enabled: Boolean(budgetId),
	});
}
