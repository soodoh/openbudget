import { eq } from "drizzle-orm";
import { financialAccount, type goalLiabilityLink } from "@/db/schema";
import type { LiabilityTerms } from "@/lib/contracts/goals";
import { cardTermsFromColumns } from "@/lib/contracts/loans";
import { loadLoanProfiles } from "./loan-account-profile";
import type { DbExecutor } from "./payee-service";

/**
 * The terms a Budget's accounts save themselves, by account ID. An account in
 * the map ignores the terms its Goal link stores.
 */
export type LoanTermsProvider = (
	db: DbExecutor,
	budgetId: string,
) => ReadonlyMap<string, LiabilityTerms>;

/** Credit cards with saved terms. A card has no escrow or fees. */
function loadCardTerms(
	db: DbExecutor,
	budgetId: string,
): [string, LiabilityTerms][] {
	return db
		.select({
			accountId: financialAccount.id,
			cardAprBasisPoints: financialAccount.cardAprBasisPoints,
			cardMinimumPayment: financialAccount.cardMinimumPayment,
		})
		.from(financialAccount)
		.where(eq(financialAccount.budgetId, budgetId))
		.all()
		.flatMap(({ accountId, ...columns }): [string, LiabilityTerms][] => {
			const terms = cardTermsFromColumns(columns);
			return terms ? [[accountId, { ...terms, monthlyEscrowFees: 0 }]] : [];
		});
}

/** **Loan Account** profiles and the terms saved on credit cards. */
export const loadLoanTerms: LoanTermsProvider = (db, budgetId) =>
	new Map([
		...[...loadLoanProfiles(db, budgetId)].map(
			([accountId, { paymentDueDay: _, ...terms }]): [
				string,
				LiabilityTerms,
			] => [accountId, terms],
		),
		...loadCardTerms(db, budgetId),
	]);

/** A liability's terms: its account's own, or else what its Goal link stores. */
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
