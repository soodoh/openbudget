import {
	addMonths,
	clampDayToMonth,
	type Day,
	type Minor,
	type Month,
	monthFromDay,
} from "@/lib/contracts/common";

const BASIS_POINT_MONTHS = 10_000 * 12;

/** One month's interest on `debtBalance` (0 or more is owed). */
export function monthlyInterest(
	debtBalance: Minor,
	aprBasisPoints: number,
): Minor {
	return Math.round((debtBalance * aprBasisPoints) / BASIS_POINT_MONTHS);
}

/** The last month whose due date is on or before `day`. */
export function lastDueMonth(day: Day, paymentDueDay: number): Month {
	const month = monthFromDay(day);
	return clampDayToMonth(month, paymentDueDay) <= day
		? month
		: addMonths(month, -1);
}
