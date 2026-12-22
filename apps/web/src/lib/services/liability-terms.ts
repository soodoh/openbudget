import type { goalLiabilityLink } from "@/db/schema";
import type { LiabilityTerms } from "@/lib/contracts/goals";
import type { DbExecutor } from "./payee-service";

/**
 * The **Loan Account** profile terms of a Budget's accounts, by account ID.
 * Extension seam for Loan Accounts (#51): `loan_account_profile` is read here,
 * and an account in the map ignores the terms its Goal link stores.
 */
export type LoanTermsProvider = (
	db: DbExecutor,
	budgetId: string,
) => ReadonlyMap<string, LiabilityTerms>;

/** No account has a profile until Loan Accounts (#51) exist. */
export const loadLoanTerms: LoanTermsProvider = () => new Map();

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
