import {
	isLoanAccountType,
	type Minor,
	type Month,
} from "@/lib/contracts/common";
import type { LiabilityTerms } from "@/lib/contracts/goals";
import type { AccountSummary } from "@/lib/contracts/ledger";
import {
	type CardTerms,
	type LoanTerms,
	takesCardTerms,
} from "@/lib/contracts/loans";
import { useAccounts } from "@/lib/hooks/use-accounts";
import { useBudgetGrid } from "@/lib/hooks/use-budget-grid";
import { carryingBalance } from "@/lib/planning/loan-planner";

/** An open **Loan Account** as the **Loan Planner** shows it. */
export interface PlannerLoanAccount {
	kind: "loan";
	account: AccountSummary;
	terms: LoanTerms;
	/** What is owed today, 0 once the loan is paid off. */
	debtBalance: Minor;
}

/** An open credit card **Budget Account** that carries a balance. */
export interface PlannerCard {
	kind: "card";
	account: AccountSummary;
	terms: CardTerms | null;
	/** Its carrying balance, more than 0. */
	debtBalance: Minor;
}

export type PlannerLoan = PlannerLoanAccount | PlannerCard;

/**
 * Whether anyone has entered this debt's terms. A loan of all zeros is what an
 * account gets without them (`DEFAULT_LOAN_TERMS`), and 0% APR alone is a real
 * rate.
 */
export function hasTerms({ kind, terms }: PlannerLoan): boolean {
	if (kind === "card") return terms !== null;
	return (
		terms.minimumPayment > 0 ||
		terms.aprBasisPoints > 0 ||
		terms.monthlyEscrowFees > 0
	);
}

/** A debt's terms as the payoff engine takes them, or null when it has none. */
export function payoffTerms(loan: PlannerLoan): LiabilityTerms | null {
	if (loan.kind === "loan") return loan.terms;
	// A card has no escrow or fees.
	return loan.terms && { ...loan.terms, monthlyEscrowFees: 0 };
}

/**
 * The Budget's open Loan Accounts and the credit cards that carry a balance, in
 * account order. Every mount reads them again and waits for that read, because
 * the server posts due interest before it answers: the planner never starts
 * from a balance cached before then. A card with a Credit Card Payment Category
 * takes both what it owes and what is set aside from the budget grid's current
 * month, so a transaction dated in a later month counts in neither; it waits for
 * that read, and is left out if it fails.
 */
export function usePlannerLoans(
	budgetId: string,
	currentMonth: Month,
): {
	loans: PlannerLoan[];
	isPending: boolean;
	error: Error | null;
} {
	const accounts = useAccounts(budgetId, { refetchOnMount: "always" });
	const open = (accounts.data ?? []).filter((account) => !account.closed);
	const needsGrid = open.some(
		(account) =>
			takesCardTerms(account.type, account.onBudget) &&
			account.linkedCategoryId !== null,
	);
	const grid = useBudgetGrid(budgetId, currentMonth, {
		enabled: needsGrid,
		refetchOnMount: "always",
	});
	const paymentCategories =
		grid.data?.groups.flatMap(({ categories }) => categories) ?? [];

	const loans = open.flatMap((account): PlannerLoan[] => {
		let owed = Math.max(0, -account.workingBalance);
		if (isLoanAccountType(account.type)) {
			const { loanTerms: terms } = account;
			return terms ? [{ kind: "loan", account, terms, debtBalance: owed }] : [];
		}
		if (!takesCardTerms(account.type, account.onBudget)) return [];
		let setAside = 0;
		if (account.linkedCategoryId !== null) {
			const category = paymentCategories.find(
				({ linkedAccountId }) => linkedAccountId === account.id,
			);
			const cardPayment = category?.plan.cardPayment;
			if (!category || !cardPayment) return [];
			// The working balance counts later months, which Available doesn't.
			owed = cardPayment.debt;
			setAside = category.available;
		}
		const debtBalance = carryingBalance(owed, setAside);
		return debtBalance > 0
			? [{ kind: "card", account, terms: account.cardTerms, debtBalance }]
			: [];
	});
	return {
		loans,
		isPending:
			!accounts.isFetchedAfterMount || (needsGrid && !grid.isFetchedAfterMount),
		error: accounts.error ?? (needsGrid ? grid.error : null),
	};
}
