import {
	addMonths,
	clampDayToMonth,
	type Day,
	isValidDay,
	isValidDayOfMonth,
	isValidMonth,
	isValidTimezone,
	lastDayOfMonth,
	type Month,
	monthFromDay,
	type ScheduleFrequency,
	type ScheduleStatus,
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
		case "every_4_weeks":
			return 28;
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

function monthInterval(frequency: ScheduleFrequency): number | null {
	switch (frequency) {
		case "monthly":
			return 1;
		case "every_other_month":
			return 2;
		case "every_3_months":
			return 3;
		case "every_4_months":
			return 4;
		case "twice_a_year":
			return 6;
		case "yearly":
			return 12;
		case "every_other_year":
			return 24;
		default:
			return null;
	}
}

const DAYS_PER_MONTH = 365.25 / 12;

/**
 * The average number of days between a schedule's occurrences, or null when
 * it doesn't repeat (`once`, or `custom_days` without a valid interval).
 */
export function averageIntervalDays(
	frequency: ScheduleFrequency,
	intervalDays?: number | null,
): number | null {
	if (frequency === "twice_a_month") return DAYS_PER_MONTH / 2;
	const months = monthInterval(frequency);
	return months !== null
		? months * DAYS_PER_MONTH
		: dayInterval(frequency, intervalDays);
}

function resolveAnchorDay(date: Day, anchorDay?: number | null): number {
	if (anchorDay != null && isValidDayOfMonth(anchorDay)) {
		return anchorDay;
	}
	return Number(date.slice(8));
}

function twiceAMonthDays(anchorDay: number): [number, number] {
	if (anchorDay === 1) return [1, 15];
	if (anchorDay + 15 <= 31) return [anchorDay, anchorDay + 15];
	return [anchorDay - 15, anchorDay];
}

/**
 * Derives a schedule's `anchorDay` from an optional original start date
 * (`firstDate`) and its current `nextDate`, preserving end-of-month clamping
 * (e.g. `2026-01-31` → `2026-02-28` keeps `31`) and `twice_a_month` cadence
 * anchors (e.g. `2026-01-01` → `2026-04-15` keeps `1`). Falls back to
 * `nextDate`'s day when `firstDate` is absent, invalid, or no longer matches
 * the occurrence day(s) implied in `monthFromDay(nextDate)`.
 */
export function deriveScheduleAnchorDay(
	frequency: ScheduleFrequency,
	nextDate: Day,
	firstDate?: Day | null,
): number {
	if (!isValidDay(nextDate)) return 1;
	if (!firstDate || !isValidDay(firstDate)) return Number(nextDate.slice(8));
	return keepAnchorDay(frequency, nextDate, Number(firstDate.slice(8)));
}

/**
 * Keeps `anchorDay` when `nextDate` is still an occurrence it anchors for
 * `frequency`; otherwise re-anchors on `nextDate`'s own day.
 */
export function keepAnchorDay(
	frequency: ScheduleFrequency,
	nextDate: Day,
	anchorDay: number,
): number {
	return isAnchoredDay(nextDate, frequency, anchorDay)
		? anchorDay
		: Number(nextDate.slice(8));
}

function addDays(day: Day, days: number): Day | null {
	const date = new Date(Date.parse(day) + days * MS_PER_DAY);
	if (Number.isNaN(date.getTime())) return null;
	const nextDay = date.toISOString().split("T")[0];
	return isValidDay(nextDay) ? nextDay : null;
}

export function tryAddMonths(month: Month, delta: number): Month | null {
	try {
		return addMonths(month, delta);
	} catch {
		return null;
	}
}

function monthIndex(month: Month): number {
	return Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1;
}

export function getTodayInTimezone(
	timezone: string = "UTC",
	now: Date = new Date(),
): Day {
	if (!isValidTimezone(timezone)) {
		throw new RangeError(`Invalid IANA timezone: ${timezone}`);
	}
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: timezone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(now);
	const year = parts.find((p) => p.type === "year")?.value;
	const month = parts.find((p) => p.type === "month")?.value;
	const day = parts.find((p) => p.type === "day")?.value;
	const formatted = `${year}-${month}-${day}`;
	if (!isValidDay(formatted)) {
		throw new RangeError(
			`Failed to format calendar day in timezone ${timezone}`,
		);
	}
	return formatted;
}

export function advanceScheduledDate(
	date: Day,
	frequency: ScheduleFrequency,
	intervalDays?: number | null,
	anchorDay?: number | null,
): Day | null {
	if (!isValidDay(date)) return null;

	const days = dayInterval(frequency, intervalDays);
	if (days !== null) return addDays(date, days);

	const resolvedAnchor = resolveAnchorDay(date, anchorDay);
	const month = monthFromDay(date);

	if (frequency === "twice_a_month") {
		const [firstTarget, secondTarget] = twiceAMonthDays(resolvedAnchor);
		const firstOcc = clampDayToMonth(month, firstTarget);
		const secondOcc = clampDayToMonth(month, secondTarget);
		if (date < firstOcc) return firstOcc;
		if (date < secondOcc) return secondOcc;
		const nextMonth = tryAddMonths(month, 1);
		return nextMonth ? clampDayToMonth(nextMonth, firstTarget) : null;
	}

	const months = monthInterval(frequency);
	if (months !== null) {
		const targetMonth = tryAddMonths(month, months);
		return targetMonth ? clampDayToMonth(targetMonth, resolvedAnchor) : null;
	}

	return null;
}

export function expandOccurrencesInMonth(
	schedule: {
		frequency: ScheduleFrequency;
		intervalDays?: number | null;
		nextDate: Day;
		endDate?: Day | null;
		anchorDay?: number | null;
		status?: ScheduleStatus;
	},
	month: Month,
): Day[] {
	const { frequency, intervalDays, nextDate, endDate, anchorDay, status } =
		schedule;
	if (status === "paused" || status === "ended") {
		return [];
	}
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

	const resolvedAnchor = resolveAnchorDay(nextDate, anchorDay);

	if (frequency === "once") {
		return nextDate >= firstDay && nextDate <= through ? [nextDate] : [];
	}

	const months = monthInterval(frequency);
	if (months !== null) {
		const startMonth = monthFromDay(nextDate);
		const delta = monthIndex(month) - monthIndex(startMonth);
		if (delta < 0 || delta % months !== 0) return [];
		const occurrence =
			delta === 0 ? nextDate : clampDayToMonth(month, resolvedAnchor);
		return occurrence >= firstDay &&
			occurrence >= nextDate &&
			occurrence <= through
			? [occurrence]
			: [];
	}

	if (frequency === "twice_a_month") {
		const [firstTarget, secondTarget] = twiceAMonthDays(resolvedAnchor);
		const occ1 = clampDayToMonth(month, firstTarget);
		const occ2 = clampDayToMonth(month, secondTarget);
		const occurrences: Day[] = [];
		if (monthFromDay(nextDate) === month) {
			let current: Day | null = nextDate;
			while (current !== null && current <= through) {
				if (current >= firstDay) occurrences.push(current);
				const next = advanceScheduledDate(
					current,
					frequency,
					intervalDays,
					resolvedAnchor,
				);
				if (next === null || next <= current) break;
				current = next;
			}
			return occurrences;
		}
		if (occ1 >= firstDay && occ1 <= through) occurrences.push(occ1);
		if (occ2 >= firstDay && occ2 <= through) occurrences.push(occ2);
		return occurrences;
	}

	let date: Day | null = nextDate;
	const days = dayInterval(frequency, intervalDays);
	if (days !== null && date < firstDay) {
		const daysToMonth = (Date.parse(firstDay) - Date.parse(date)) / MS_PER_DAY;
		date = addDays(date, Math.ceil(daysToMonth / days) * days);
	}

	const occurrences: Day[] = [];
	while (date !== null && date <= through) {
		if (date >= firstDay) occurrences.push(date);
		const next = advanceScheduledDate(
			date,
			frequency,
			intervalDays,
			resolvedAnchor,
		);
		if (next === null || next <= date) break;
		date = next;
	}
	return occurrences;
}

type OccurrenceSchedule = Parameters<typeof expandOccurrencesInMonth>[0];

/**
 * Whether `date` is an occurrence the schedule has yet to reach: on or after
 * `nextDate` and on its cadence.
 */
export function isUpcomingOccurrence(
	schedule: OccurrenceSchedule,
	date: Day,
): boolean {
	return (
		date >= schedule.nextDate &&
		expandOccurrencesInMonth(schedule, monthFromDay(date)).includes(date)
	);
}

/**
 * Whether `frequency` anchors occurrences to a day of the month
 * (`twice_a_month` and month-based cadences).
 */
export function usesAnchorDay(frequency: ScheduleFrequency): boolean {
	return frequency === "twice_a_month" || monthInterval(frequency) !== null;
}

/**
 * Whether `date` sits on `anchorDay` (clamped to `date`'s month) for an
 * anchored `frequency` (`twice_a_month` or month-based). Non-anchored
 * cadences return `false`.
 */
export function isAnchoredDay(
	date: Day,
	frequency: ScheduleFrequency,
	anchorDay: number,
): boolean {
	if (!isValidDay(date) || !isValidDayOfMonth(anchorDay)) {
		return false;
	}
	const month = monthFromDay(date);
	if (frequency === "twice_a_month") {
		return twiceAMonthDays(anchorDay).some(
			(target) => clampDayToMonth(month, target) === date,
		);
	}
	if (monthInterval(frequency) !== null) {
		return clampDayToMonth(month, anchorDay) === date;
	}
	return false;
}

/**
 * Whether rewinding `nextDate` to `date` re-opens only `date`: `date`, before
 * `nextDate`, falls on the schedule's current cadence, and stepping forward
 * from it across `resolvedDates` lands on `nextDate`.
 */
export function canRewindNextDate(
	schedule: OccurrenceSchedule,
	date: Day,
	resolvedDates: ReadonlySet<Day>,
): boolean {
	const { frequency, intervalDays, nextDate } = schedule;
	if (!isValidDay(date) || !isValidDay(nextDate) || date >= nextDate) {
		return false;
	}
	const anchorDay = resolveAnchorDay(nextDate, schedule.anchorDay);
	if (usesAnchorDay(frequency) && !isAnchoredDay(date, frequency, anchorDay)) {
		return false;
	}
	let day: Day | null = date;
	do {
		day = advanceScheduledDate(day, frequency, intervalDays, anchorDay);
	} while (day !== null && day < nextDate && resolvedDates.has(day));
	return day === nextDate;
}

/**
 * Whether a Skip or Link recorded for `date` is stale: an Active schedule's
 * cadence was edited so `date`, due on or after `nextDate`, is no longer one
 * of its occurrences. A stale override neither shows nor holds its linked
 * transaction.
 */
export function isStaleOverride(
	schedule: OccurrenceSchedule & { status: ScheduleStatus },
	date: Day,
): boolean {
	return (
		schedule.status === "active" &&
		date >= schedule.nextDate &&
		!isUpcomingOccurrence(schedule, date)
	);
}
