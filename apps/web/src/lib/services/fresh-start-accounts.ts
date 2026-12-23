import { and, asc, eq, sql } from "drizzle-orm";
import {
	bankAccountLink,
	financialAccount,
	investmentHolding,
	loanAccountProfile,
	transaction,
} from "@/db/schema";
import {
	type BudgetRole,
	isInvestmentAccountType,
	type Minor,
} from "@/lib/contracts/common";
import {
	type FreshStartInvestmentAccount,
	isHoldingsValuedAccount,
} from "@/lib/contracts/investments";
import type { LoanTerms } from "@/lib/contracts/loans";
import type { CaughtUpLedger } from "./due-postings";
import { requireFreshStartOwner } from "./forecast-fresh-start";
import { loanTermsColumns } from "./loan-account-profile";
import type { DbExecutor } from "./payee-service";

/** What a **Fresh Start** carries over of one open account's value. */
export interface AccountCarryOver {
	account: typeof financialAccount.$inferSelect;
	/** Current **Holdings** to copy: only for an account valued from them. */
	holdings: (typeof investmentHolding.$inferSelect)[];
	/** A **Loan Account**'s terms and auto-interest, or null for any other account. */
	loan: {
		terms: LoanTerms;
		autoInterestEnabled: boolean;
		/** The source's **Paired Category**, copied between Zero-Based Budgets. */
		pairedCategoryId: string | null;
		/** A **Bank Connection** syncs the source account. */
		linked: boolean;
	} | null;
	/** Posted as the copy's Opening Balance unless it is 0. */
	openingBalance: Minor;
}

/**
 * What a Fresh Start carries over of each open account, in account order
 * (ADR-0005). An **Investment Account** in `Holdings` mode keeps its Holdings
 * and cash settlement balance, and any leftover ledger balance stays behind.
 * Every other account, `Balance Only` ones included, keeps its ledger balance,
 * and inactive Holdings stay behind. A **Loan Account** also keeps its terms.
 * The one rule behind both the review step and the copy. Interest on the copy
 * starts after today, so the source's `ledger` must already hold what is due.
 */
export function readAccountCarryOvers(
	db: DbExecutor,
	ledger: CaughtUpLedger,
): AccountCarryOver[] {
	const openAccounts = and(
		eq(financialAccount.budgetId, ledger.budgetId),
		eq(financialAccount.closed, false),
	);
	const holdingsByAccount = new Map<
		string,
		(typeof investmentHolding.$inferSelect)[]
	>();
	for (const { holding } of db
		.select({ holding: investmentHolding })
		.from(investmentHolding)
		.innerJoin(
			financialAccount,
			eq(investmentHolding.accountId, financialAccount.id),
		)
		.where(openAccounts)
		.orderBy(asc(investmentHolding.createdAt), asc(investmentHolding.id))
		.all()) {
		const list = holdingsByAccount.get(holding.accountId);
		if (list) list.push(holding);
		else holdingsByAccount.set(holding.accountId, [holding]);
	}
	return db
		.select({
			account: financialAccount,
			ledgerBalance: sql<number>`coalesce(sum(${transaction.amount}), 0)`,
			loanTerms: loanTermsColumns,
			autoInterestEnabled: loanAccountProfile.autoInterestEnabled,
			pairedCategoryId: loanAccountProfile.pairedCategoryId,
			linkId: bankAccountLink.id,
		})
		.from(financialAccount)
		.leftJoin(transaction, eq(transaction.accountId, financialAccount.id))
		.leftJoin(
			loanAccountProfile,
			eq(loanAccountProfile.accountId, financialAccount.id),
		)
		.leftJoin(
			bankAccountLink,
			eq(bankAccountLink.accountId, financialAccount.id),
		)
		.where(openAccounts)
		.groupBy(financialAccount.id)
		.orderBy(asc(financialAccount.sortOrder), asc(financialAccount.id))
		.all()
		.map(
			({
				account,
				ledgerBalance,
				loanTerms,
				autoInterestEnabled,
				pairedCategoryId,
				linkId,
			}) =>
				isHoldingsValuedAccount(account)
					? {
							account,
							holdings: holdingsByAccount.get(account.id) ?? [],
							loan: null,
							openingBalance: 0,
						}
					: {
							account,
							holdings: [],
							loan:
								loanTerms && autoInterestEnabled !== null
									? {
											terms: loanTerms,
											autoInterestEnabled,
											pairedCategoryId,
											linked: linkId !== null,
										}
									: null,
							openingBalance: ledgerBalance,
						},
		);
}

/**
 * The open **Investment Accounts** a Fresh Start carries over, for its review
 * step, read by the budget's Owner (403 otherwise).
 */
export function readFreshStartInvestmentAccounts(
	db: DbExecutor,
	ledger: CaughtUpLedger,
	actorRole: BudgetRole,
): FreshStartInvestmentAccount[] {
	requireFreshStartOwner(actorRole);
	return readAccountCarryOvers(db, ledger)
		.filter(({ account }) => isInvestmentAccountType(account.type))
		.map(({ account, holdings, openingBalance }) => ({
			accountId: account.id,
			name: account.name,
			valuationMode: account.valuationMode,
			holdingsCount: holdings.length,
			cashSettlementBalance: account.cashSettlementBalance,
			openingBalance,
		}));
}
