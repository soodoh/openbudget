import { negateMinor } from "@/lib/currency";
import type { Minor } from "./common";
import type { IncomeExpenseReport } from "./planning";

/**
 * How many of the report's months, from the first, an average covers: those that
 * have ended, unless the rest are included or none has ended.
 */
export function averagedMonthCount(
	{
		rows,
		completedMonths,
	}: Pick<IncomeExpenseReport, "rows" | "completedMonths">,
	includeCurrentMonth: boolean,
): number {
	return includeCurrentMonth || completedMonths === 0
		? rows.length
		: completedMonths;
}

/**
 * The mean of a row's first `monthCount` months, zeros included, rounded to the
 * minor unit with halves away from zero.
 */
export function reportAverage(amounts: Minor[], monthCount: number): Minor {
	const sum = amounts
		.slice(0, monthCount)
		.reduce((total, amount) => total + amount, 0);
	const size = Math.round(Math.abs(sum) / monthCount);
	return sum < 0 ? negateMinor(size) : size;
}
