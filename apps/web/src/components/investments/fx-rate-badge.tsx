import { Badge } from "@/components/ui/badge";
import {
	type HoldingDto,
	isForeignCurrencyHolding,
} from "@/lib/contracts/investments";
import { AMOUNT_MASK, useHideAmounts } from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";

/**
 * The FX badge on a foreign-currency Holding's price: the rate that converts
 * its `quoteCurrency` into the Budget's currency. Hide Amounts masks the rate.
 */
export function FxRateBadge({
	holding,
	budgetCurrency,
}: {
	holding: Pick<
		HoldingDto,
		"id" | "quoteCurrency" | "fxRate" | "fxRateDate" | "fxRateStale"
	>;
	budgetCurrency: string;
}) {
	const hideAmounts = useHideAmounts();
	if (
		holding.fxRate === null ||
		!isForeignCurrencyHolding(holding, budgetCurrency)
	) {
		return null;
	}
	const quote = holding.quoteCurrency.toUpperCase();
	const budget = budgetCurrency.toUpperCase();
	const rate = hideAmounts ? AMOUNT_MASK : holding.fxRate;
	const title = holding.fxRateDate
		? `${quote} to ${budget} rate for ${holding.fxRateDate}${
				holding.fxRateStale ? "; today's rate could not be fetched" : ""
			}`
		: `${quote} to ${budget} rate`;
	return (
		<Badge
			variant="outline"
			className={cn(
				"font-sans text-[10px]",
				holding.fxRateStale && "border-amber-500/60 text-amber-700",
			)}
			title={title}
			data-testid={`holding-fx-${holding.id}`}
		>
			FX 1 {quote} = {rate} {budget}
			{holding.fxRateStale ? " (stale)" : ""}
		</Badge>
	);
}
