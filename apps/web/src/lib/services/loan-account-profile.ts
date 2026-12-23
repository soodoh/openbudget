import { eq, getTableColumns } from "drizzle-orm";
import { financialAccount, loanAccountProfile } from "@/db/schema";
import type { Day } from "@/lib/contracts/common";
import type { LoanTerms } from "@/lib/contracts/loans";
import type { CaughtUpLedger } from "./due-postings";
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
 * Gives an account that becomes a **Loan Account** its profile. A new loan has
 * nothing due yet: auto-interest starts from the first due date after `today`.
 * Callers check `loanTermsRefusal` first.
 */
export function openLoanProfile(
	db: DbExecutor,
	accountId: string,
	{
		terms,
		autoInterestEnabled,
		today,
	}: { terms: LoanTerms; autoInterestEnabled: boolean; today: Day },
): void {
	db.insert(loanAccountProfile)
		.values({
			accountId,
			...terms,
			autoInterestEnabled,
			interestStartsAfter: today,
		})
		.run();
}

/**
 * Changes a **Loan Account**'s profile. Auto-interest then starts from the
 * first due date after `ledger.today`, so reopening a loan, turning
 * auto-interest on or changing its due day never posts for that day or earlier;
 * what was already due posted with the `ledger`. It keeps the month catch-up
 * last handled, so that month never posts twice. Callers check
 * `loanTermsRefusal` first.
 */
export function changeLoanProfile(
	db: DbExecutor,
	ledger: CaughtUpLedger,
	accountId: string,
	{
		terms,
		autoInterestEnabled,
	}: { terms: LoanTerms; autoInterestEnabled: boolean },
): void {
	db.update(loanAccountProfile)
		.set({
			...terms,
			autoInterestEnabled,
			interestStartsAfter: ledger.today,
		})
		.where(eq(loanAccountProfile.accountId, accountId))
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
 * Connection**, because the lender may report its own interest. Months already
 * due would then never post, so it takes proof that they did. Does nothing for
 * an account that isn't a **Loan Account**.
 */
export function disableAutoInterest(
	db: DbExecutor,
	_ledger: CaughtUpLedger,
	accountId: string,
): void {
	db.update(loanAccountProfile)
		.set({ autoInterestEnabled: false })
		.where(eq(loanAccountProfile.accountId, accountId))
		.run();
}
