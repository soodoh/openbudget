import { eq, getTableColumns } from "drizzle-orm";
import { financialAccount, loanAccountProfile } from "@/db/schema";
import type { LoanTerms } from "@/lib/contracts/loans";
import type { DbExecutor } from "./payee-service";

const { aprBasisPoints, minimumPayment, monthlyEscrowFees, paymentDueDay } =
	getTableColumns(loanAccountProfile);

/** The `LoanTerms` columns, to select on their own or through a left join. */
export const loanTermsColumns = {
	aprBasisPoints,
	minimumPayment,
	monthlyEscrowFees,
	paymentDueDay,
};

/** Every **Loan Account**'s terms in a Budget, by account ID. */
export function loadLoanProfiles(
	db: DbExecutor,
	budgetId: string,
): Map<string, LoanTerms> {
	return new Map(
		db
			.select({ accountId: loanAccountProfile.accountId, ...loanTermsColumns })
			.from(loanAccountProfile)
			.innerJoin(
				financialAccount,
				eq(financialAccount.id, loanAccountProfile.accountId),
			)
			.where(eq(financialAccount.budgetId, budgetId))
			.all()
			.map(({ accountId, ...terms }) => [accountId, terms]),
	);
}

/** One account's loan terms, or null when it isn't a **Loan Account**. */
export function readLoanTerms(
	db: DbExecutor,
	accountId: string,
): LoanTerms | null {
	return (
		db
			.select(loanTermsColumns)
			.from(loanAccountProfile)
			.where(eq(loanAccountProfile.accountId, accountId))
			.get() ?? null
	);
}

/**
 * Makes `terms` the account's loan profile, or removes it when null. Callers
 * check `loanTermsRefusal` first.
 */
export function saveLoanTerms(
	db: DbExecutor,
	accountId: string,
	terms: LoanTerms | null,
): void {
	if (terms === null) {
		db.delete(loanAccountProfile)
			.where(eq(loanAccountProfile.accountId, accountId))
			.run();
		return;
	}
	db.insert(loanAccountProfile)
		.values({ accountId, ...terms })
		.onConflictDoUpdate({
			target: loanAccountProfile.accountId,
			set: { ...terms, updatedAt: new Date() },
		})
		.run();
}
