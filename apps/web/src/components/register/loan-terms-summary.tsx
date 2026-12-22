import type { LoanTerms } from "@/lib/contracts/loans";
import { useFormatAmount } from "@/lib/hide-amounts";

/** A **Loan Account**'s terms, read-only, for its register header. */
export function LoanTermsSummary({
	terms,
	currency,
}: {
	terms: LoanTerms;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	const rows = [
		["APR", `${(terms.aprBasisPoints / 100).toFixed(2)}%`],
		["Minimum Monthly Payment", formatAmount(terms.minimumPayment, currency)],
		[
			"Monthly Escrow and Fees",
			formatAmount(terms.monthlyEscrowFees, currency),
		],
		["Payment Due Day", String(terms.paymentDueDay)],
	];
	return (
		<dl
			className="grid grid-cols-2 gap-3 border-t pt-3 sm:grid-cols-4"
			data-testid="loan-terms"
		>
			{rows.map(([label, value]) => (
				<div key={label} className="space-y-0.5">
					<dt className="text-xs text-muted-foreground">{label}</dt>
					<dd className="text-sm font-medium tabular-nums">{value}</dd>
				</div>
			))}
		</dl>
	);
}
