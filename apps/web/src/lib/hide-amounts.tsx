import { createContext, useContext, useState } from "react";
import { formatCurrency } from "./currency";
import { saveDisplayPreference } from "./save-display-preference";

export const AMOUNT_MASK = "••••••";

const HideAmountsContext = createContext(false);

export function HideAmountsProvider({
	hideAmounts,
	children,
}: {
	hideAmounts: boolean;
	children: React.ReactNode;
}) {
	return (
		<HideAmountsContext value={hideAmounts}>{children}</HideAmountsContext>
	);
}

export function useHideAmounts(): boolean {
	return useContext(HideAmountsContext);
}

export function useAmountEditsLocked(readOnly: boolean): boolean {
	const hideAmounts = useHideAmounts();
	return readOnly || hideAmounts;
}

const maskAmount: typeof formatCurrency = () => AMOUNT_MASK;

/** Format monetary values for display, including tooltips and accessible labels. */
export function useFormatAmount(): typeof formatCurrency {
	return useHideAmounts() ? maskAmount : formatCurrency;
}

export function useHideAmountsPreference(initialHideAmounts: boolean) {
	const [hideAmounts, setHideAmounts] = useState(initialHideAmounts);
	const [saving, setSaving] = useState(false);
	const [saveFailed, setSaveFailed] = useState(false);

	async function toggle() {
		if (saving) return;
		const next = !hideAmounts;
		// Mask immediately, but never reveal amounts until the write succeeds.
		if (next) setHideAmounts(true);
		setSaving(true);
		setSaveFailed(false);
		try {
			await saveDisplayPreference("hideAmounts", next);
			setHideAmounts(next);
		} catch {
			setSaveFailed(true);
		} finally {
			setSaving(false);
		}
	}

	return { hideAmounts, saving, saveFailed, toggle };
}
