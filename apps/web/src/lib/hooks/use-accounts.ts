import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	type Day,
	isValidDay,
	isValidMinor,
	type Minor,
} from "@/lib/contracts/common";
import type {
	AccountSummary,
	CreateAccountInput,
	ReconcileInput,
	ReconcilePreview,
	ReconcileResult,
	UpdateAccountInput,
} from "@/lib/contracts/ledger";
import {
	invalidateBudgetFinancialQueries,
	queryKeys,
} from "@/lib/contracts/query-keys";

/** A failed ledger request, keeping the status and JSON body for callers that branch on them. */
export class LedgerRequestError extends Error {
	constructor(
		readonly status: number,
		readonly body: unknown,
		message: string,
	) {
		super(message);
		this.name = "LedgerRequestError";
	}
}

/** Seconds an action on cooldown asks to wait, from a `429` body. */
export function retryAfterSeconds(error: unknown): number | null {
	if (!(error instanceof LedgerRequestError) || error.status !== 429) {
		return null;
	}
	const seconds = (error.body as { retryAfterSeconds?: unknown } | null)
		?.retryAfterSeconds;
	return typeof seconds === "number" && seconds > 0 ? seconds : null;
}

export async function ledgerRequest<T>(
	url: string,
	method = "GET",
	input?: unknown,
): Promise<T> {
	const response = await fetch(url, {
		method,
		...(input === undefined
			? {}
			: {
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(input),
				}),
	});
	if (!response.ok) {
		const body = await response.json().catch(() => null);
		throw new LedgerRequestError(
			response.status,
			body,
			typeof body?.error === "string"
				? body.error
				: `Request failed (${response.status})`,
		);
	}
	return response.json();
}

export function useLedgerMutation<T, Input>(
	budgetId: string,
	mutationFn: (input: Input) => Promise<T>,
) {
	const client = useQueryClient();
	return useMutation({
		mutationFn,
		onSuccess: () => invalidateBudgetFinancialQueries(client, budgetId),
	});
}

const accountsUrl = (budgetId: string) =>
	`/api/budgets/${encodeURIComponent(budgetId)}/accounts`;
const accountUrl = (budgetId: string, accountId: string) =>
	`${accountsUrl(budgetId)}/${encodeURIComponent(accountId)}`;

export function useAccounts(
	budgetId: string,
	options?: { refetchOnMount?: "always"; enabled?: boolean },
) {
	return useQuery({
		...options,
		queryKey: queryKeys.accounts(budgetId),
		queryFn: () => ledgerRequest<AccountSummary[]>(accountsUrl(budgetId)),
		enabled: Boolean(budgetId) && options?.enabled !== false,
	});
}

export function useCreateAccount(budgetId: string) {
	return useLedgerMutation(budgetId, (input: CreateAccountInput) =>
		ledgerRequest<AccountSummary>(accountsUrl(budgetId), "POST", input),
	);
}

export function useUpdateAccount(budgetId: string) {
	return useLedgerMutation(
		budgetId,
		({ accountId, ...input }: UpdateAccountInput & { accountId: string }) =>
			ledgerRequest<AccountSummary>(
				accountUrl(budgetId, accountId),
				"PATCH",
				input,
			),
	);
}

export function useDeleteAccount(budgetId: string) {
	return useLedgerMutation(budgetId, (accountId: string) =>
		ledgerRequest<{ ok: true }>(accountUrl(budgetId, accountId), "DELETE"),
	);
}

export function useReconcilePreview(
	budgetId: string,
	accountId: string,
	asOfDate: Day,
	statementBalance: Minor,
) {
	const query = new URLSearchParams({
		asOfDate,
		statementBalance: String(statementBalance),
	});
	return useQuery({
		queryKey: [
			...queryKeys.accounts(budgetId),
			"reconcile-preview",
			accountId,
			asOfDate,
			statementBalance,
		],
		queryFn: () =>
			ledgerRequest<ReconcilePreview>(
				`${accountUrl(budgetId, accountId)}/reconcile?${query}`,
			),
		enabled:
			Boolean(budgetId && accountId) &&
			isValidDay(asOfDate) &&
			isValidMinor(statementBalance),
	});
}

export function useReconcileAccount(budgetId: string) {
	return useLedgerMutation(budgetId, (input: ReconcileInput) =>
		ledgerRequest<ReconcileResult>(
			`${accountUrl(budgetId, input.accountId)}/reconcile`,
			"POST",
			input,
		),
	);
}
