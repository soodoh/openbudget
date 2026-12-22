import { eq, getTableColumns } from "drizzle-orm";
import { financialAccount, loanAccountProfile } from "@/db/schema";
import type { Day } from "@/lib/contracts/common";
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

/** One account's loan profile, or null when it isn't a **Loan Account**. */
export function readLoanProfile(db: DbExecutor, accountId: string) {
	const row = db
		.select({
			autoInterestEnabled: loanAccountProfile.autoInterestEnabled,
			terms: loanTermsColumns,
		})
		.from(loanAccountProfile)
		.where(eq(loanAccountProfile.accountId, accountId))
		.get();
	return row ?? null;
}

/**
 * Saves the account's loan profile. Auto-interest then starts from the first
 * due date after `today`, so adding a loan, reopening it, turning auto-interest
 * on or changing its due day never posts for `today` or earlier. It keeps the
 * month catch-up last handled, so that month never posts twice. An open loan
 * first needs what is already due posted (`catchUpDuePostings`), or it is
 * skipped. Callers check `loanTermsRefusal` first.
 */
export function saveLoanProfile(
	db: DbExecutor,
	accountId: string,
	{
		terms,
		autoInterestEnabled,
		today,
	}: { terms: LoanTerms; autoInterestEnabled: boolean; today: Day },
): void {
	const values = {
		...terms,
		autoInterestEnabled,
		interestStartsAfter: today,
	};
	db.insert(loanAccountProfile)
		.values({ accountId, ...values })
		.onConflictDoUpdate({
			target: loanAccountProfile.accountId,
			set: { ...values, updatedAt: new Date() },
		})
		.run();
}

/** Removes the profile of an account that stops being a **Loan Account**. */
export function deleteLoanProfile(db: DbExecutor, accountId: string): void {
	db.delete(loanAccountProfile)
		.where(eq(loanAccountProfile.accountId, accountId))
		.run();
}

/**
 * Turns auto-interest off for an account being linked to a **Bank
 * Connection**, because the lender may report its own interest. Does nothing
 * for an account that isn't a **Loan Account**.
 */
export function disableAutoInterest(db: DbExecutor, accountId: string): void {
	db.update(loanAccountProfile)
		.set({ autoInterestEnabled: false })
		.where(eq(loanAccountProfile.accountId, accountId))
		.run();
}
