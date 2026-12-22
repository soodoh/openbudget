import { isValidAprBasisPoints } from "@/lib/contracts/loans";
import { getMinorUnitExponent, toMinorUnits } from "@/lib/currency";
import { evaluateMinorExpression } from "@/lib/math-expression";

/**
 * Parses an APR percentage string (e.g. "6.25" or "0") into integer basis points (0..100000).
 * Returns `null` when empty or out of bounds.
 */
export function parseAprPercentInput(raw: string): number | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	const num = Number(trimmed);
	if (!Number.isFinite(num) || num < 0 || num > 100) return null;
	const bps = Math.round(num * 100);
	return isValidAprBasisPoints(bps) ? bps : null;
}

/**
 * Formats integer basis points (e.g. 625 -> "6.25", 650 -> "6.5") for form inputs.
 */
export function formatAprBasisPointsInput(
	aprBasisPoints: number | null | undefined,
): string {
	if (aprBasisPoints === null || aprBasisPoints === undefined) return "";
	return String(Number((aprBasisPoints / 100).toFixed(2)));
}

/**
 * Parses a payment due day string ("1".."31") into an integer 1..31.
 */
export function parseDueDayInput(raw: string): number | null {
	const trimmed = raw.trim();
	if (!trimmed || !/^\d+$/.test(trimmed)) return null;
	const day = Number.parseInt(trimmed, 10);
	return Number.isInteger(day) && day >= 1 && day <= 31 ? day : null;
}

/**
 * Validates optional Credit Card APR (%) and minimum monthly payment inputs.
 */
export function parseCreditCardDebtTermsInputs(
	aprRaw: string,
	minPaymentRaw: string,
	currency: string,
):
	| {
			ok: true;
			aprBasisPoints: number | null;
			minimumPayment: number | null;
	  }
	| { ok: false; error: string } {
	const trimmedApr = aprRaw.trim();
	const aprBasisPoints = trimmedApr ? parseAprPercentInput(trimmedApr) : null;
	if (trimmedApr && aprBasisPoints === null) {
		return { ok: false, error: "Enter a valid APR between 0% and 100%." };
	}

	const trimmedMin = minPaymentRaw.trim();
	const minimumPayment = trimmedMin
		? evaluateMinorExpression(trimmedMin, currency)
		: null;
	if (trimmedMin && (minimumPayment === null || minimumPayment < 0)) {
		return {
			ok: false,
			error: "Enter a valid non-negative minimum monthly payment.",
		};
	}

	return { ok: true, aprBasisPoints, minimumPayment };
}

/**
 * Currency-aware slider range in minor units for extra monthly debt payment sliders,
 * scaling major units cleanly across 0-, 2-, and 3-decimal currencies.
 */
export function extraMonthlySliderScale(
	currency: string,
	maxMajorUnits = 2_000,
	defaultMajorUnits = 150,
): {
	defaultMinor: number;
	maxMinor: number;
	stepMinor: number;
} {
	const zeroDecimalScale = getMinorUnitExponent(currency) === 0 ? 100 : 1;
	return {
		defaultMinor: toMinorUnits(defaultMajorUnits * zeroDecimalScale, currency),
		maxMinor: toMinorUnits(maxMajorUnits * zeroDecimalScale, currency),
		stepMinor: toMinorUnits(25 * zeroDecimalScale, currency),
	};
}

export function lumpSumSliderScale(
	currency: string,
	principalMinor: number,
): {
	defaultMinor: number;
	maxMinor: number;
	stepMinor: number;
} {
	const zeroDecimalScale = getMinorUnitExponent(currency) === 0 ? 100 : 1;
	const minMax = toMinorUnits(1_000 * zeroDecimalScale, currency);
	const hardCap = toMinorUnits(100_000 * zeroDecimalScale, currency);
	const stepMinor = toMinorUnits(100 * zeroDecimalScale, currency);
	const maxMinor = Math.max(
		minMax,
		Math.min(Math.max(minMax, principalMinor), hardCap),
	);
	const defaultMinor = Math.min(maxMinor, minMax);
	return { defaultMinor, maxMinor, stepMinor };
}
