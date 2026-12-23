import { z } from "zod";
import type { TargetDefinition } from "./budget";
import {
	type AccountType,
	type BudgetMode,
	type CategoryGroupKind,
	isLoanAccountType,
	type Minor,
} from "./common";
import { paymentAmount } from "./goals";
import type { LoanTerms } from "./loans";

/** What the Target on a **Paired Category** is called. */
export const PAIRED_TARGET_LABEL = "Monthly Debt Payment";

/** The terms a **Paired Category**'s Target follows. */
export type PairedTargetTerms = Pick<
	LoanTerms,
	"minimumPayment" | "paymentDueDay"
>;

/** The part of a Target the pairing rules read. */
type PairableTarget = Pick<
	TargetDefinition,
	"cadence" | "rolloverBehavior" | "amount" | "dayOfMonth"
>;

const targetAmount = paymentAmount.optional();

/**
 * The Category to pair a **Loan Account** with: an existing one, or one to
 * create in an expense Category Group. `targetAmount` is what the user chose to
 * set aside each month (`pairedTargetAmount`).
 */
export const loanPairingSchema = z.union([
	z.strictObject({ categoryId: z.string().min(1), targetAmount }),
	z.strictObject({
		newCategory: z.strictObject({
			groupId: z.string().min(1),
			name: z.string().trim().min(1),
		}),
		targetAmount,
	}),
]);
export type LoanPairing = z.infer<typeof loanPairingSchema>;

/** Why a `mode` Budget can't pair a loan, or null when it can. */
export function loanPairingModeRefusal(mode: BudgetMode): string | null {
	return mode === "zero_based"
		? null
		: "Pairing a Loan Account with a Category is only available in Zero-Based Mode";
}

/** Why an account can't be paired with a Category, or null when it can. */
export function pairedAccountRefusal(
	type: AccountType,
	closed: boolean,
): string | null {
	if (!isLoanAccountType(type))
		return "Only a Loan Account can be paired with a Category";
	return closed ? "A closed loan can't be paired with a Category" : null;
}

/** Why a loan can't be paired with this kind of Category, or null when it can. */
export function pairedCategoryRefusal({
	groupKind,
	linkedAccountId,
}: {
	groupKind: CategoryGroupKind;
	linkedAccountId: string | null;
}): string | null {
	if (groupKind === "cc_payment" || linkedAccountId !== null)
		return "A Credit Card Payment Category can't be paired with a Loan Account";
	return groupKind === "expense"
		? null
		: "Only an expense Category can be paired with a Loan Account";
}

export const PAIRED_TARGET_AMOUNT_REQUIRED =
	"This loan has no minimum payment, so enter a Target amount to pair it";
export const PAIRED_TARGET_BELOW_MINIMUM =
	"The Target amount can't be less than the loan's minimum payment";

/** What an existing Target sets aside monthly, or 0 for one that isn't monthly. */
export function monthlyTargetAmount(
	existing: Pick<TargetDefinition, "cadence" | "amount"> | null,
): Minor {
	return existing?.cadence === "monthly" ? existing.amount : 0;
}

/**
 * The Target amount pairing saves: the most of what the user `chose`, the
 * loan's minimum and the Category's own monthly Target. Null when the loan has
 * no minimum and nothing was chosen.
 */
export function pairedTargetAmount(
	{ minimumPayment }: Pick<PairedTargetTerms, "minimumPayment">,
	existing: Pick<TargetDefinition, "cadence" | "amount"> | null,
	chosen: Minor | undefined,
): Minor | null {
	return minimumPayment === 0 && !chosen
		? null
		: Math.max(chosen ?? 0, minimumPayment, monthlyTargetAmount(existing));
}

/** Whether pairing changes what an existing Target asks for, not just its size. */
export function pairingReplacesTarget(
	existing: Pick<TargetDefinition, "cadence" | "rolloverBehavior"> | null,
): boolean {
	return (
		existing !== null &&
		(existing.cadence !== "monthly" ||
			existing.rolloverBehavior !== "set_aside")
	);
}

/**
 * Why a **Paired Category** can't have `target` (null for none), or null when
 * it can. Shared by every path that writes Targets and Migration Import
 * validation. It names the loan but no amount, which Hide Amounts would miss.
 */
export function pairedTargetRefusal(
	loan: PairedTargetTerms & { name: string },
	target: PairableTarget | null,
): string | null {
	const because = `This Category is paired with the loan "${loan.name}", so its Target`;
	if (target === null)
		return `${because} can't be deleted. Unpair the loan first.`;
	if (target.cadence !== "monthly" || target.rolloverBehavior !== "set_aside")
		return `${because} must be a monthly set-aside Target`;
	if (target.amount < loan.minimumPayment)
		return `${because} can't be less than the loan's minimum payment`;
	return target.dayOfMonth === loan.paymentDueDay
		? null
		: `${because} must be due on the loan's payment due day, ${loan.paymentDueDay}`;
}
