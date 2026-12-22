import { parsePercentToBps } from "@/components/goals/parse-percent";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	liabilityTermsRefusal,
	MAX_LIABILITY_APR_BPS,
} from "@/lib/contracts/goals";
import { type LoanTerms, loanTermsSchema } from "@/lib/contracts/loans";
import { formatMinorForInput } from "@/lib/currency";
import { AMOUNT_MASK, useHideAmounts } from "@/lib/hide-amounts";
import { evaluateMinorExpression } from "@/lib/math-expression";

/** A **Loan Account**'s terms as typed. */
export interface LoanTermsDraft {
	apr: string;
	minimumPayment: string;
	monthlyEscrowFees: string;
	paymentDueDay: string;
}

export function toLoanTermsDraft(
	terms: LoanTerms,
	currency: string,
): LoanTermsDraft {
	return {
		apr: (terms.aprBasisPoints / 100).toString(),
		minimumPayment: formatMinorForInput(terms.minimumPayment, currency),
		monthlyEscrowFees: formatMinorForInput(terms.monthlyEscrowFees, currency),
		paymentDueDay: terms.paymentDueDay.toString(),
	};
}

/** The terms to save, or the reason they can't be. */
export function parseLoanTermsDraft(
	draft: LoanTermsDraft,
	currency: string,
): LoanTerms | string {
	const aprBasisPoints = parsePercentToBps(draft.apr);
	if (aprBasisPoints === "invalid") return "Enter a valid APR, such as 6.25.";
	const minimumPayment = evaluateMinorExpression(
		draft.minimumPayment,
		currency,
	);
	if (minimumPayment === null)
		return "Enter a valid minimum monthly payment, such as 400.00.";
	const monthlyEscrowFees = evaluateMinorExpression(
		draft.monthlyEscrowFees,
		currency,
	);
	if (monthlyEscrowFees === null)
		return "Enter valid monthly escrow and fees, such as 50.00 or 0.";
	const parsed = loanTermsSchema.safeParse({
		aprBasisPoints: aprBasisPoints ?? 0,
		minimumPayment,
		monthlyEscrowFees,
		paymentDueDay: Number(draft.paymentDueDay),
	});
	if (!parsed.success) return `${parsed.error.issues[0].message}.`;
	const refusal = liabilityTermsRefusal(parsed.data);
	return refusal ? `${refusal}.` : parsed.data;
}

/**
 * A **Loan Account**'s term fields for the Add and Edit Account dialogs. Hide
 * Amounts masks and locks the two amounts.
 */
export function LoanTermsFields({
	idPrefix,
	draft,
	currency,
	onChange,
}: {
	idPrefix: string;
	draft: LoanTermsDraft;
	currency: string;
	onChange: (patch: Partial<LoanTermsDraft>) => void;
}) {
	const hideAmounts = useHideAmounts();
	const amountField = (
		field: "minimumPayment" | "monthlyEscrowFees",
		label: string,
		hint: string,
	) => (
		<div className="space-y-1.5">
			<Label htmlFor={`${idPrefix}-${field}`}>
				{label} ({currency})
			</Label>
			<Input
				id={`${idPrefix}-${field}`}
				inputMode="decimal"
				value={hideAmounts ? AMOUNT_MASK : draft[field]}
				disabled={hideAmounts}
				aria-describedby={`${idPrefix}-${field}-hint`}
				onChange={(event) => onChange({ [field]: event.target.value })}
				required
			/>
			<p
				id={`${idPrefix}-${field}-hint`}
				className="text-xs text-muted-foreground"
			>
				{hint}
			</p>
		</div>
	);
	return (
		<fieldset className="grid grid-cols-1 gap-3 rounded-lg border p-3 sm:grid-cols-2">
			<legend className="px-1 text-sm font-medium">Loan terms</legend>
			<div className="space-y-1.5">
				<Label htmlFor={`${idPrefix}-apr`}>APR %</Label>
				<Input
					id={`${idPrefix}-apr`}
					type="number"
					inputMode="decimal"
					min={0}
					max={MAX_LIABILITY_APR_BPS / 100}
					step="0.01"
					value={draft.apr}
					onChange={(event) => onChange({ apr: event.target.value })}
				/>
			</div>
			<div className="space-y-1.5">
				<Label htmlFor={`${idPrefix}-due-day`}>Payment Due Day</Label>
				<Input
					id={`${idPrefix}-due-day`}
					type="number"
					inputMode="numeric"
					min={1}
					max={31}
					step={1}
					value={draft.paymentDueDay}
					onChange={(event) => onChange({ paymentDueDay: event.target.value })}
					required
				/>
			</div>
			{amountField(
				"minimumPayment",
				"Minimum Monthly Payment",
				"Includes escrow and fees.",
			)}
			{amountField(
				"monthlyEscrowFees",
				"Monthly Escrow and Fees",
				"The part of the payment that never reduces the debt.",
			)}
		</fieldset>
	);
}
