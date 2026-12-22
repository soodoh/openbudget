import { getMinorUnitExponent } from "@/lib/currency";

/** One stop of a Goal's money sliders, in minor units of `currency`. */
export function goalSliderStep(currency: string): number {
	const exp = getMinorUnitExponent(currency);
	if (exp === 0) return 100;
	if (exp === 3) return 25_000;
	return 2_500;
}
