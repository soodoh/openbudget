import { z } from "zod";
import { type AccountType, isLoanAccountType } from "./common";
import {
	type LiabilityTerms,
	liabilityApr,
	liabilityTermsRefusal,
	paymentAmount,
} from "./goals";

/** The terms every **Loan Account** stores in its profile. */
export interface LoanTerms extends LiabilityTerms {
	/** Day of the month the payment is due, 1 to 31. */
	paymentDueDay: number;
}

/** What a **Loan Account** starts with when its terms aren't given. */
export const DEFAULT_LOAN_TERMS: LoanTerms = {
	aprBasisPoints: 0,
	minimumPayment: 0,
	monthlyEscrowFees: 0,
	paymentDueDay: 1,
};

/** Whether a loan posts its own interest when nothing says otherwise. */
export const DEFAULT_AUTO_INTEREST_ENABLED = true;

const PAYMENT_DUE_DAY_MESSAGE =
	"Payment due day must be from 1 to 31, as a whole number";

/** The limits of each loan term. `loanTermsRefusal` checks them together. */
export const loanTermsSchema = z.strictObject({
	aprBasisPoints: liabilityApr,
	minimumPayment: paymentAmount,
	monthlyEscrowFees: paymentAmount,
	paymentDueDay: z
		.int(PAYMENT_DUE_DAY_MESSAGE)
		.min(1, PAYMENT_DUE_DAY_MESSAGE)
		.max(31, PAYMENT_DUE_DAY_MESSAGE),
}) satisfies z.ZodType<LoanTerms>;

/** Some of a loan's terms. The rest keep what the loan has, or its defaults. */
export const loanTermsPatchSchema = loanTermsSchema.partial();
export type LoanTermsPatch = z.infer<typeof loanTermsPatchSchema>;

/**
 * Why an account of `type` can't have `terms`, or null when it can: a **Loan
 * Account** always has terms, and no other account does. Shared by
 * `AccountService` and Migration Import validation.
 */
export function loanTermsRefusal(
	type: AccountType,
	terms: LoanTerms | null,
): string | null {
	if (!isLoanAccountType(type))
		return terms === null ? null : "Loan terms apply only to Loan Accounts";
	if (terms === null) return "A Loan Account must have loan terms";
	return liabilityTermsRefusal(terms);
}
