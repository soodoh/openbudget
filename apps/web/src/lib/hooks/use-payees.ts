import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	type BulkPayeeInput,
	type BulkPayeeResult,
	type MergePayeesInput,
	PAYEE_NAME_COLLISION,
	type PayeeListItem,
	type PayeeNameCollisionBody,
	type PayeeSummary,
} from "@/lib/contracts/ledger";
import { queryKeys } from "@/lib/contracts/query-keys";
import type {
	CreatePayeeInput,
	UpdatePayeeInput,
} from "@/lib/services/payee-service";
import {
	LedgerRequestError,
	ledgerRequest,
	useLedgerMutation,
} from "./use-accounts";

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

/**
 * Merge Payees: the survivor keeps its name and settings; sources are deleted.
 * The merge repoints Transaction Rules too, so they refresh.
 */
export function useMergePayees(budgetId: string) {
	const client = useQueryClient();
	return useLedgerMutation(budgetId, async (input: MergePayeesInput) => {
		const survivor = await ledgerRequest<PayeeSummary>(
			`${payeesUrl(budgetId)}/merge`,
			"POST",
			input,
		);
		await client.invalidateQueries({
			queryKey: queryKeys.transactionRules(budgetId),
		});
		return survivor;
	});
}

/** Bulk Hide or Delete; Delete refuses used and system Payees. */
export function useBulkPayeeAction(budgetId: string) {
	return useLedgerMutation(budgetId, (input: BulkPayeeInput) =>
		ledgerRequest<BulkPayeeResult>(
			`${payeesUrl(budgetId)}/bulk`,
			"POST",
			input,
		),
	);
}

/** The Payee a rename collided with, when `error` is a rename collision. */
export function payeeNameCollision(
	error: unknown,
): PayeeNameCollisionBody["existingPayee"] | null {
	if (!(error instanceof LedgerRequestError) || error.status !== 409)
		return null;
	const body = error.body as Partial<PayeeNameCollisionBody> | null;
	return body?.code === PAYEE_NAME_COLLISION && body.existingPayee
		? body.existingPayee
		: null;
}
