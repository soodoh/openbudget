/** Percent text to basis points; range rules live in the contract schemas. */
export function parsePercentToBps(text: string): number | null | "invalid" {
	const trimmed = text.trim();
	if (trimmed === "") return null;
	const parsed = Number(trimmed);
	if (!Number.isFinite(parsed)) return "invalid";
	return Math.round(parsed * 100);
}
