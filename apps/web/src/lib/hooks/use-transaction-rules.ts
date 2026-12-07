import {
	keepPreviousData,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import {
	invalidateBudgetFinancialQueries,
	queryKeys,
} from "@/lib/contracts/query-keys";
import type {
	ApplyTransactionRulesInput,
	CreateTransactionRuleInput,
	PreviewTransactionRuleInput,
	TransactionRuleApplyPreview,
	TransactionRuleApplyResult,
	TransactionRuleDto,
	TransactionRulePreview,
	TransactionRuleUndoResult,
	TransactionXRay,
	TransactionXRayInput,
	UpdateTransactionRuleInput,
} from "@/lib/contracts/transaction-rules";
import { ledgerRequest } from "./use-accounts";

const rulesUrl = (budgetId: string) =>
	`/api/budgets/${encodeURIComponent(budgetId)}/rules`;
const ruleUrl = (budgetId: string, ruleId: string) =>
	`${rulesUrl(budgetId)}/${encodeURIComponent(ruleId)}`;

/** The Budget's Transaction Rules in cascade order. */
export function useTransactionRules(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.transactionRules(budgetId),
		queryFn: () => ledgerRequest<TransactionRuleDto[]>(rulesUrl(budgetId)),
		enabled: Boolean(budgetId),
	});
}

/** Rows each rule matches when the full cascade dry-runs over the ledger. */
export function useTransactionRuleMatches(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.transactionRuleMatches(budgetId),
		queryFn: () =>
			ledgerRequest<Record<string, number>>(`${rulesUrl(budgetId)}/matches`),
		enabled: Boolean(budgetId),
	});
}

/** Rule writes change no ledger rows, so they refresh only the rules and counts. */
function useRuleMutation<T, Input>(
	budgetId: string,
	mutationFn: (input: Input) => Promise<T>,
	onMutate?: (input: Input) => void,
) {
	const client = useQueryClient();
	const queryKey = queryKeys.transactionRules(budgetId);
	return useMutation({
		mutationFn,
		onMutate: async (input: Input) => {
			if (!onMutate) return;
			await client.cancelQueries({ queryKey, exact: true });
			onMutate(input);
		},
		onSettled: () => client.invalidateQueries({ queryKey }),
	});
}

export function useUpdateTransactionRule(budgetId: string) {
	const client = useQueryClient();
	return useRuleMutation(
		budgetId,
		({ ruleId, ...input }: UpdateTransactionRuleInput & { ruleId: string }) =>
			ledgerRequest<TransactionRuleDto>(
				ruleUrl(budgetId, ruleId),
				"PATCH",
				input,
			),
		({ ruleId, ...input }) =>
			client.setQueryData<TransactionRuleDto[]>(
				queryKeys.transactionRules(budgetId),
				(rules) =>
					rules?.map((rule) =>
						rule.id === ruleId
							? ({ ...rule, ...input } as TransactionRuleDto)
							: rule,
					),
			),
	);
}

export function useDeleteTransactionRule(budgetId: string) {
	return useRuleMutation(budgetId, (ruleId: string) =>
		ledgerRequest<{ deletedRuleId: string }>(
			ruleUrl(budgetId, ruleId),
			"DELETE",
		),
	);
}

/** Saves a new rule; `position: 0` puts it at #1. */
export function useCreateTransactionRule(budgetId: string) {
	return useRuleMutation(budgetId, (input: CreateTransactionRuleInput) =>
		ledgerRequest<TransactionRuleDto>(rulesUrl(budgetId), "POST", input),
	);
}

/**
 * The rule editor's live Before → After preview. Pass `null` while the draft
 * is incomplete; the last preview stays on screen while the next one loads.
 */
export function useTransactionRulePreview(
	budgetId: string,
	input: PreviewTransactionRuleInput | null,
) {
	return useQuery({
		queryKey: queryKeys.transactionRulePreview(budgetId, input),
		queryFn: () =>
			ledgerRequest<TransactionRulePreview>(
				`${rulesUrl(budgetId)}/preview`,
				"POST",
				input,
			),
		enabled: Boolean(budgetId) && input !== null,
		placeholderData: keepPreviousData,
	});
}

/**
 * Transaction X-Ray for a ledger row or a Custom Sandbox row. Pass `null` until
 * something is picked; the last trace stays on screen while the next loads.
 */
export function useTransactionXRay(
	budgetId: string,
	input: TransactionXRayInput | null,
) {
	return useQuery({
		queryKey: queryKeys.transactionRuleXRay(budgetId, input),
		queryFn: () =>
			ledgerRequest<TransactionXRay>(
				`${rulesUrl(budgetId)}/xray`,
				"POST",
				input,
			),
		enabled: Boolean(budgetId) && input !== null,
		placeholderData: keepPreviousData,
	});
}

/** Saves a new cascade order; the table shows it before the server answers. */
export function useReorderTransactionRules(budgetId: string) {
	const client = useQueryClient();
	return useRuleMutation(
		budgetId,
		(orderedIds: string[]) =>
			ledgerRequest<TransactionRuleDto[]>(
				`${rulesUrl(budgetId)}/reorder`,
				"PUT",
				{ orderedIds },
			),
		(orderedIds) =>
			client.setQueryData<TransactionRuleDto[]>(
				queryKeys.transactionRules(budgetId),
				(rules) =>
					rules &&
					orderedIds.flatMap((id, priority) =>
						rules
							.filter((rule) => rule.id === id)
							.map((rule) => ({ ...rule, priority })),
					),
			),
	);
}

/**
 * Counts for the retroactive apply dialog of one rule, or every rule when
 * `ruleId` is null. Pass `undefined` while the dialog is closed; each opening
 * fetches fresh counts.
 */
export function useTransactionRuleApplyPreview(
	budgetId: string,
	ruleId: string | null | undefined,
) {
	return useQuery({
		queryKey: queryKeys.transactionRuleApplyPreview(budgetId, ruleId ?? null),
		queryFn: () =>
			ledgerRequest<TransactionRuleApplyPreview>(
				`${rulesUrl(budgetId)}/apply-preview`,
				"POST",
				{ ruleId },
			),
		enabled: Boolean(budgetId) && ruleId !== undefined,
		gcTime: 0,
	});
}

/** Retroactive apply and its Undo rewrite ledger rows, so both refresh them. */
function useLedgerRuleMutation<T, Input>(
	budgetId: string,
	mutationFn: (input: Input) => Promise<T>,
) {
	const client = useQueryClient();
	return useMutation({
		mutationFn,
		onSettled: () => invalidateBudgetFinancialQueries(client, budgetId),
	});
}

export function useApplyTransactionRules(budgetId: string) {
	return useLedgerRuleMutation(budgetId, (input: ApplyTransactionRulesInput) =>
		ledgerRequest<TransactionRuleApplyResult>(
			`${rulesUrl(budgetId)}/apply`,
			"POST",
			input,
		),
	);
}

export function useUndoTransactionRuleApply(budgetId: string) {
	return useLedgerRuleMutation(budgetId, (batchId: string) =>
		ledgerRequest<TransactionRuleUndoResult>(
			`${rulesUrl(budgetId)}/undo`,
			"POST",
			{ batchId },
		),
	);
}
