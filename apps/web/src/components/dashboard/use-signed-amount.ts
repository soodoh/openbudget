import { useFormatAmount, useHideAmounts } from "@/lib/hide-amounts";

/** How the trend bands show a signed amount: its text and its color. */
export function useSignedAmount(currency: string) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	return (amount: number) => {
		// The mask carries no sign or color, which would give the direction away.
		if (hideAmounts || amount === 0) {
			return {
				text: formatAmount(amount, currency),
				tone: "text-foreground",
			};
		}
		return {
			text: `${amount > 0 ? "+" : "-"}${formatAmount(Math.abs(amount), currency)}`,
			tone:
				amount > 0
					? "text-emerald-700 dark:text-emerald-300"
					: "text-rose-600 dark:text-rose-400",
		};
	};
}
