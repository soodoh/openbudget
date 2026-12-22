/** Monarch exports carry no currency; its Budgets are US dollars. */
export const MONARCH_CURRENCY = "USD";

const RECOGNIZED_INCOME_NAMES = new Set([
	"income",
	"paycheck",
	"paychecks",
	"salary",
	"salaries",
	"wages",
	"payroll",
	"bonus",
	"bonuses",
	"interest",
	"dividend",
	"dividends",
	"dividends & capital gains",
	"commission",
	"commissions",
	"pension",
	"social security",
]);

/** Folds case and whitespace, so names match across a bundle's files. */
export function normalizeKeyPart(value: string | null): string {
	if (!value) return "";
	return value.trim().toLocaleLowerCase().replace(/\s+/g, " ");
}

/** Whether a Monarch Category or Category Group name reads as income. */
export function isRecognizedIncomeName(name: string): boolean {
	const normalized = normalizeKeyPart(name);
	return (
		RECOGNIZED_INCOME_NAMES.has(normalized) || normalized.endsWith(" income")
	);
}

export function cell(row: string[], index: number | undefined): string {
	if (index === undefined) return "";
	return (row[index] ?? "").trim();
}
