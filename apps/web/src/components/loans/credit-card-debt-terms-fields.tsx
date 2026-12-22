import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function CreditCardDebtTermsFields({
	idPrefix,
	currency,
	apr,
	onAprChange,
	minPayment,
	onMinPaymentChange,
}: {
	idPrefix: string;
	currency: string;
	apr: string;
	onAprChange: (value: string) => void;
	minPayment: string;
	onMinPaymentChange: (value: string) => void;
}) {
	return (
		<div className="grid grid-cols-2 gap-3">
			<div className="space-y-1.5">
				<Label htmlFor={`${idPrefix}-apr`}>APR (%)</Label>
				<Input
					id={`${idPrefix}-apr`}
					value={apr}
					onChange={(event) => onAprChange(event.target.value)}
					placeholder="Optional (e.g. 22.90)"
				/>
			</div>
			<div className="space-y-1.5">
				<Label htmlFor={`${idPrefix}-min-payment`}>
					Minimum Payment ({currency})
				</Label>
				<Input
					id={`${idPrefix}-min-payment`}
					value={minPayment}
					onChange={(event) => onMinPaymentChange(event.target.value)}
					placeholder="Optional (e.g. 145.00)"
				/>
			</div>
		</div>
	);
}
