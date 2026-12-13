import { useQuery } from "@tanstack/react-query";
import type {
	CarryingCreditCardDto,
	CreateLoanAccountInput,
	LoanAccountDto,
	LoanPlannerOverviewDto,
	UpdateCreditCardTermsInput,
	UpdateLoanAccountInput,
} from "@/lib/contracts/loans";
import { queryKeys } from "@/lib/contracts/query-keys";
import { ledgerRequest, useLedgerMutation } from "./use-accounts";

const loansUrl = (budgetId: string) =>
	`/api/budgets/${encodeURIComponent(budgetId)}/loans`;

const loanUrl = (budgetId: string, accountId: string) =>
	`${loansUrl(budgetId)}/${encodeURIComponent(accountId)}`;

const creditCardTermsUrl = (budgetId: string, accountId: string) =>
	`${loansUrl(budgetId)}/credit-cards/${encodeURIComponent(accountId)}`;

export function useLoanPlannerOverview(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.loans(budgetId),
		queryFn: () => ledgerRequest<LoanPlannerOverviewDto>(loansUrl(budgetId)),
		enabled: Boolean(budgetId),
	});
}

export function useCreateLoanAccount(budgetId: string) {
	return useLedgerMutation(budgetId, (input: CreateLoanAccountInput) =>
		ledgerRequest<LoanAccountDto>(loansUrl(budgetId), "POST", input),
	);
}

export function useUpdateLoanAccount(budgetId: string) {
	return useLedgerMutation(
		budgetId,
		({ accountId, ...input }: UpdateLoanAccountInput & { accountId: string }) =>
			ledgerRequest<LoanAccountDto>(
				loanUrl(budgetId, accountId),
				"PATCH",
				input,
			),
	);
}

export function useUpdateCreditCardTerms(budgetId: string) {
	return useLedgerMutation(
		budgetId,
		({
			accountId,
			...input
		}: UpdateCreditCardTermsInput & { accountId: string }) =>
			ledgerRequest<CarryingCreditCardDto>(
				creditCardTermsUrl(budgetId, accountId),
				"PATCH",
				input,
			),
	);
}
