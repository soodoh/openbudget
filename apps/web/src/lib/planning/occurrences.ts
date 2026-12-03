import {
	addMonths,
	type Day,
	isValidDay,
	isValidMonth,
	lastDayOfMonth,
	type Month,
	monthFromDay,
	type ScheduleFrequency,
} from "../contracts/common";

const MS_PER_DAY = 86_400_000;

function dayInterval(
	frequency: ScheduleFrequency,
	intervalDays?: number | null,
): number | null {
	switch (frequency) {
		case "daily":
			return 1;
		case "weekly":
			return 7;
		case "biweekly":
			return 14;
		case "custom_days":
			return intervalDays != null &&
				Number.isSafeInteger(intervalDays) &&
				intervalDays > 0
				? intervalDays
				: null;
		default:
			return null;
	}
}

function addDays(day: Day, days: number): Day | null {
	const date = new Date(Date.parse(day) + days * MS_PER_DAY);
	if (Number.isNaN(date.getTime())) return null;
	const nextDay = date.toISOString().split("T")[0];
	return isValidDay(nextDay) ? nextDay : null;
}

export function advanceScheduledDate(
	date: Day,
	frequency: ScheduleFrequency,
	intervalDays?: number | null,
): Day | null {
	if (!isValidDay(date)) return null;
	const days = dayInterval(frequency, intervalDays);
	if (days !== null) return addDays(date, days);

	const month = monthFromDay(date);
	if (frequency === "monthly" && month !== "9999-12") {
		return clampDayOfMonth(date, addMonths(month, 1));
	}
	if (frequency === "yearly" && !month.startsWith("9999")) {
		return clampDayOfMonth(date, addMonths(month, 12));
	}
	return null;
}

function clampDayOfMonth(date: Day, month: Month): Day {
	const candidate = `${month}-${date.slice(8)}`;
	const lastDay = lastDayOfMonth(month);
	return candidate <= lastDay ? candidate : lastDay;
}

export function expandOccurrencesInMonth(
	schedule: {
		frequency: ScheduleFrequency;
		intervalDays?: number | null;
		nextDate: Day;
		endDate?: Day | null;
	},
	month: Month,
): Day[] {
	const { frequency, intervalDays, nextDate, endDate } = schedule;
	if (
		!isValidMonth(month) ||
		!isValidDay(nextDate) ||
		(endDate != null && !isValidDay(endDate))
	) {
		return [];
	}

	const firstDay = `${month}-01`;
	const lastDay = lastDayOfMonth(month);
	const through = endDate != null && endDate < lastDay ? endDate : lastDay;
	if (through < firstDay || nextDate > through) return [];

	let date: Day | null = nextDate;
	const days = dayInterval(frequency, intervalDays);
	if (days !== null && date < firstDay) {
		const daysToMonth = (Date.parse(firstDay) - Date.parse(date)) / MS_PER_DAY;
		date = addDays(date, Math.ceil(daysToMonth / days) * days);
	}

	const occurrences: Day[] = [];
	while (date !== null && date <= through) {
		if (date >= firstDay) occurrences.push(date);
		const next = advanceScheduledDate(date, frequency, intervalDays);
		if (next === null || next <= date) break;
		date = next;
	}
	return occurrences;
}
