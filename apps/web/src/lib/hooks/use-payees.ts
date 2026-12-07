import { useQuery } from "@tanstack/react-query";
import type { PayeeListItem, PayeeSummary } from "@/lib/contracts/ledger";
import { queryKeys } from "@/lib/contracts/query-keys";
import type {
	CreatePayeeInput,
	UpdatePayeeInput,
} from "@/lib/services/payee-service";
import { ledgerRequest, useLedgerMutation } from "./use-accounts";

const payeesUrl = (budgetId: string) =>
	`/api/budgets/${encodeURIComponent(budgetId)}/payees`;
const payeeUrl = (budgetId: string, payeeId: string) =>
	`${payeesUrl(budgetId)}/${encodeURIComponent(payeeId)}`;

export function usePayees(budgetId: string, search = "") {
	const term = search.trim();
	const key = queryKeys.payees(budgetId);
	return useQuery({
		queryKey: term ? [...key, term] : key,
		queryFn: () =>
			ledgerRequest<PayeeSummary[]>(
				term
					? `${payeesUrl(budgetId)}?${new URLSearchParams({ search: term })}`
					: payeesUrl(budgetId),
			),
		enabled: Boolean(budgetId),
	});
}

/** Every Payee with its reference counts, for Settings > Payees. */
export function usePayeeCatalog(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.payeeCatalog(budgetId),
		queryFn: () =>
			ledgerRequest<PayeeListItem[]>(
				`${payeesUrl(budgetId)}?${new URLSearchParams({ include: "references" })}`,
			),
		enabled: Boolean(budgetId),
	});
}

export function useCreatePayee(budgetId: string) {
	return useLedgerMutation(budgetId, (input: CreatePayeeInput) =>
		ledgerRequest<PayeeSummary>(payeesUrl(budgetId), "POST", input),
	);
}

export function useUpdatePayee(budgetId: string) {
	return useLedgerMutation(
		budgetId,
		({ payeeId, ...input }: UpdatePayeeInput & { payeeId: string }) =>
			ledgerRequest<PayeeSummary>(payeeUrl(budgetId, payeeId), "PATCH", input),
	);
}

export function useDeletePayee(budgetId: string) {
	return useLedgerMutation(budgetId, (payeeId: string) =>
		ledgerRequest<{ ok: true }>(payeeUrl(budgetId, payeeId), "DELETE"),
	);
}
