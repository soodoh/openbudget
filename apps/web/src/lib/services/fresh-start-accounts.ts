import { and, asc, eq, sql } from "drizzle-orm";
import { financialAccount, investmentHolding, transaction } from "@/db/schema";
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
import { requireFreshStartOwner } from "./forecast-fresh-start";
import { loadLoanProfiles } from "./loan-account-profile";
import type { DbExecutor } from "./payee-service";

/** What a **Fresh Start** carries over of one open account's value. */
export interface AccountCarryOver {
	account: typeof financialAccount.$inferSelect;
	/** Current **Holdings** to copy: only for an account valued from them. */
	holdings: (typeof investmentHolding.$inferSelect)[];
	/** A **Loan Account**'s terms, or null for any other account. */
	loanTerms: LoanTerms | null;
	/** Posted as the copy's Opening Balance unless it is 0. */
	openingBalance: Minor;
}

/**
 * What a Fresh Start carries over of each open account, in account order
 * (ADR-0005). An **Investment Account** in `Holdings` mode keeps its Holdings
 * and cash settlement balance, and any leftover ledger balance stays behind.
 * Every other account, `Balance Only` ones included, keeps its ledger balance,
 * and inactive Holdings stay behind. A **Loan Account** also keeps its terms. The one rule behind both the review step
 * and the copy.
 */
export function readAccountCarryOvers(
	db: DbExecutor,
	sourceBudgetId: string,
): AccountCarryOver[] {
	const openAccounts = and(
		eq(financialAccount.budgetId, sourceBudgetId),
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
	const loanTerms = loadLoanProfiles(db, sourceBudgetId);
	return db
		.select({
			account: financialAccount,
			ledgerBalance: sql<number>`coalesce(sum(${transaction.amount}), 0)`,
		})
		.from(financialAccount)
		.leftJoin(transaction, eq(transaction.accountId, financialAccount.id))
		.where(openAccounts)
		.groupBy(financialAccount.id)
		.orderBy(asc(financialAccount.sortOrder), asc(financialAccount.id))
		.all()
		.map(({ account, ledgerBalance }) =>
			isHoldingsValuedAccount(account)
				? {
						account,
						holdings: holdingsByAccount.get(account.id) ?? [],
						loanTerms: null,
						openingBalance: 0,
					}
				: {
						account,
						holdings: [],
						loanTerms: loanTerms.get(account.id) ?? null,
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
	sourceBudgetId: string,
	actorRole: BudgetRole,
): FreshStartInvestmentAccount[] {
	requireFreshStartOwner(actorRole);
	return readAccountCarryOvers(db, sourceBudgetId)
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
