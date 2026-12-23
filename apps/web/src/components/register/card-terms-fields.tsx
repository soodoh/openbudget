import { parsePercentToBps } from "@/components/goals/parse-percent";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MAX_LIABILITY_APR_BPS } from "@/lib/contracts/goals";
import { type CardTerms, cardTermsSchema } from "@/lib/contracts/loans";
import { formatMinorForInput } from "@/lib/currency";
import { AMOUNT_MASK, useHideAmounts } from "@/lib/hide-amounts";
import { evaluateMinorExpression } from "@/lib/math-expression";

/** A credit card's terms as typed. Both empty means none. */
export interface CardTermsDraft {
	apr: string;
	minimumPayment: string;
}

export function toCardTermsDraft(
	terms: CardTerms | null,
	currency: string,
): CardTermsDraft {
	return terms
		? {
				apr: (terms.aprBasisPoints / 100).toString(),
				minimumPayment: formatMinorForInput(terms.minimumPayment, currency),
			}
		: { apr: "", minimumPayment: "" };
}

/** The terms to save (null for none), or the reason they can't be. */
export function parseCardTermsDraft(
	draft: CardTermsDraft,
	currency: string,
): CardTerms | null | string {
	const aprBasisPoints = parsePercentToBps(draft.apr);
	if (aprBasisPoints === "invalid") return "Enter a valid APR, such as 19.99.";
	const minimumBlank = draft.minimumPayment.trim() === "";
	if (aprBasisPoints === null && minimumBlank) return null;
	if (aprBasisPoints === null || minimumBlank)
		return "Enter both the APR and the minimum payment, or leave both empty.";
	const minimumPayment = evaluateMinorExpression(
		draft.minimumPayment,
		currency,
	);
	if (minimumPayment === null)
		return "Enter a valid minimum monthly payment, such as 35.00.";
	const parsed = cardTermsSchema.safeParse({ aprBasisPoints, minimumPayment });
	return parsed.success ? parsed.data : `${parsed.error.issues[0].message}.`;
}

/**
 * A credit card's term fields for the Add and Edit Account dialogs. Hide
 * Amounts masks and locks the minimum payment.
 */
export function CardTermsFields({
	idPrefix,
	draft,
	currency,
	onChange,
}: {
	idPrefix: string;
	draft: CardTermsDraft;
	currency: string;
	onChange: (patch: Partial<CardTermsDraft>) => void;
}) {
	const hideAmounts = useHideAmounts();
	return (
		<fieldset className="grid grid-cols-1 gap-3 rounded-lg border p-3 sm:grid-cols-2">
			<legend className="px-1 text-sm font-medium">Card terms</legend>
			<p
				id={`${idPrefix}-card-terms-hint`}
				className="text-xs text-muted-foreground sm:col-span-2"
			>
				Optional, for a card that carries a balance. Enter both, or leave both
				empty.
			</p>
			<div className="space-y-1.5">
				<Label htmlFor={`${idPrefix}-card-apr`}>APR %</Label>
				<Input
					id={`${idPrefix}-card-apr`}
					type="number"
					inputMode="decimal"
					min={0}
					max={MAX_LIABILITY_APR_BPS / 100}
					step="0.01"
					value={draft.apr}
					aria-describedby={`${idPrefix}-card-terms-hint`}
					onChange={(event) => onChange({ apr: event.target.value })}
				/>
			</div>
			<div className="space-y-1.5">
				<Label htmlFor={`${idPrefix}-card-minimum`}>
					Minimum Monthly Payment ({currency})
				</Label>
				<Input
					id={`${idPrefix}-card-minimum`}
					inputMode="decimal"
					value={
						hideAmounts && draft.minimumPayment
							? AMOUNT_MASK
							: draft.minimumPayment
					}
					disabled={hideAmounts}
					aria-describedby={`${idPrefix}-card-terms-hint`}
					onChange={(event) => onChange({ minimumPayment: event.target.value })}
				/>
			</div>
		</fieldset>
	);
}
