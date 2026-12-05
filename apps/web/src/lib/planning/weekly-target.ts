import { type Day, lastDayOfMonth, type Month } from "../contracts/common";

export function weeklyTargetOccurrences(
	month: Month,
	dayOfWeek: number,
): Day[] {
	const lastDay = Number(lastDayOfMonth(month).slice(8));
	const firstWeekday = new Date(`${month}-01T00:00:00Z`).getUTCDay();
	const firstOccurrence = 1 + ((dayOfWeek - firstWeekday + 7) % 7);
	const occurrences: Day[] = [];
	for (let day = firstOccurrence; day <= lastDay; day += 7) {
		occurrences.push(`${month}-${String(day).padStart(2, "0")}`);
	}
	return occurrences;
}
