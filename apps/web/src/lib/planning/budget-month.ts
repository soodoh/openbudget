import { type Month, monthFromDay } from "@/lib/contracts/common";
import { getTodayInTimezone } from "./occurrences";

/**
 * The current month in the budget's timezone. Pass `now` so callers (and
 * tests) can pin "today".
 */
export function currentBudgetMonth(timezone: string, now = new Date()): Month {
	return monthFromDay(getTodayInTimezone(timezone, now));
}
