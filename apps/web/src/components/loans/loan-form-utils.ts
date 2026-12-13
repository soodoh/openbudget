import { isValidAprBasisPoints } from "@/lib/contracts/loans";

/**
 * Parses an APR percentage string (e.g. "6.25" or "0") into integer basis points (0..10000).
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
