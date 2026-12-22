import type { goalLiabilityLink } from "@/db/schema";
import type { LiabilityTerms } from "@/lib/contracts/goals";
import { loadLoanProfiles } from "./loan-account-profile";
import type { DbExecutor } from "./payee-service";

/**
 * The **Loan Account** profile terms of a Budget's accounts, by account ID. An
 * account in the map ignores the terms its Goal link stores.
 */
export type LoanTermsProvider = (
	db: DbExecutor,
	budgetId: string,
) => ReadonlyMap<string, LiabilityTerms>;

/** Reads `loan_account_profile`, which only **Loan Accounts** have. */
export const loadLoanTerms: LoanTermsProvider = (db, budgetId) =>
	new Map(
		[...loadLoanProfiles(db, budgetId)].map(
			([accountId, { paymentDueDay: _, ...terms }]) => [accountId, terms],
		),
	);

/** A liability's terms: its loan profile's, or else what its Goal link stores. */
export function resolveLiabilityTerms(
	loanTerms: LiabilityTerms | undefined,
	link: Pick<
		typeof goalLiabilityLink.$inferSelect,
		"aprBasisPoints" | "minimumPayment" | "monthlyEscrowFees"
	>,
): LiabilityTerms {
	return (
		loanTerms ?? {
			aprBasisPoints: link.aprBasisPoints ?? 0,
			minimumPayment: link.minimumPayment ?? 0,
			monthlyEscrowFees: link.monthlyEscrowFees ?? 0,
		}
	);
}
