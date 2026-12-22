import { isLoanAccountType, type Minor } from "@/lib/contracts/common";
import type { AccountSummary } from "@/lib/contracts/ledger";
import type { LoanTerms } from "@/lib/contracts/loans";
import { useAccounts } from "@/lib/hooks/use-accounts";

/** An open **Loan Account** as the **Loan Planner** shows it. */
export interface PlannerLoan {
	account: AccountSummary;
	terms: LoanTerms;
	/** What is owed today, 0 once the loan is paid off. */
	debtBalance: Minor;
}

/**
 * Whether anyone has entered this loan's terms: all zeros is what an account
 * gets without them (`DEFAULT_LOAN_TERMS`). 0% APR alone is a real rate.
 */
export function hasTerms({ terms }: PlannerLoan): boolean {
	return (
		terms.minimumPayment > 0 ||
		terms.aprBasisPoints > 0 ||
		terms.monthlyEscrowFees > 0
	);
}

/**
 * The Budget's open Loan Accounts. Every mount reads them again and waits for
 * that read, because the server posts due interest before it answers: the
 * planner never starts from a balance cached before then.
 */
export function usePlannerLoans(budgetId: string): {
	loans: PlannerLoan[];
	isPending: boolean;
	error: Error | null;
} {
	const { data, error, isFetchedAfterMount } = useAccounts(budgetId, {
		refetchOnMount: "always",
	});
	const loans = (data ?? []).flatMap((account): PlannerLoan[] =>
		isLoanAccountType(account.type) && !account.closed && account.loanTerms
			? [
					{
						account,
						terms: account.loanTerms,
						debtBalance: Math.max(0, -account.workingBalance),
					},
				]
			: [],
	);
	return { loans, isPending: !isFetchedAfterMount, error };
}
