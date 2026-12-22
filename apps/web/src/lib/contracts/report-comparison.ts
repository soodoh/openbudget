import {
	addDays,
	addMonths,
	clampDayToMonth,
	type Day,
	dayDistance,
	lastDayOfMonth,
	type Minor,
	monthFromDay,
	monthSpan,
} from "./common";
import type { ReportDateRange } from "./report-period";

export const REPORT_COMPARISON_KINDS = [
	"prior_period",
	"last_year",
	"trailing_average",
] as const;
export type ReportComparisonKind = (typeof REPORT_COMPARISON_KINDS)[number];
export const DEFAULT_REPORT_COMPARISON: ReportComparisonKind = "prior_period";
export const REPORT_COMPARISON_LABELS: Record<ReportComparisonKind, string> = {
	prior_period: "Prior period",
	last_year: "Same period last year",
	trailing_average: "Trailing average",
};

/** How many prior periods the trailing average takes the mean of. */
const TRAILING_PERIODS = 3;

/** The days each side of a comparison covers. */
export type ReportComparisonWindows =
	| {
			status: "compared";
			/** The elapsed part of the report's range. */
			range: ReportDateRange;
			/** The periods it is compared with, latest first. */
			earlierRanges: ReportDateRange[];
	  }
	| { status: "no_earlier_data" }
	/** The range starts after today. */
	| { status: "not_started" };

/** A report's headline amounts over each side of a comparison. */
export type ReportComparison<Figure extends string = string> =
	| (Extract<ReportComparisonWindows, { status: "compared" }> & {
			current: Record<Figure, Minor>;
			/** The mean over `earlierRanges`. */
			earlier: Record<Figure, Minor>;
	  })
	| Exclude<ReportComparisonWindows, { status: "compared" }>;

/** The day `months` months before `day`, or that month's last day if shorter. */
function monthsBefore(day: Day, months: number): Day {
	return clampDayToMonth(
		addMonths(monthFromDay(day), -months),
		Number(day.slice(8)),
	);
}

/**
 * The period `count` periods before `range`: whole calendar months step back by
 * as many months, and any other range by as many days. `elapsedEnd`, for a
 * range that has not ended, cuts it to the part that matches the elapsed one.
 */
function priorPeriod(
	{ startDate, endDate }: ReportDateRange,
	elapsedEnd: Day | null,
	count: number,
): ReportDateRange {
	const endMonth = monthFromDay(endDate);
	if (startDate.endsWith("-01") && endDate === lastDayOfMonth(endMonth)) {
		const startMonth = monthFromDay(startDate);
		const months = count * monthSpan(startMonth, endMonth);
		return {
			startDate: monthsBefore(startDate, months),
			endDate:
				elapsedEnd === null
					? lastDayOfMonth(addMonths(endMonth, -months))
					: monthsBefore(elapsedEnd, months),
		};
	}
	const days = count * (dayDistance(startDate, endDate) + 1);
	return {
		startDate: addDays(startDate, -days),
		endDate: addDays(elapsedEnd ?? endDate, -days),
	};
}

/**
 * What a report over `range` compares with. `earliestDay` is the day of the
 * Budget's first ledger entry or Account Balance Snapshot; an earlier period
 * that ends before it is left out. A range that includes `today` has not ended.
 */
export function reportComparisonWindows(
	kind: ReportComparisonKind,
	range: ReportDateRange,
	{ today, earliestDay }: { today: Day; earliestDay: Day | null },
): ReportComparisonWindows {
	if (range.startDate > today) return { status: "not_started" };
	// Nothing earlier than such a range can hold data either.
	if (earliestDay === null || range.endDate < earliestDay) {
		return { status: "no_earlier_data" };
	}
	const elapsedEnd = range.endDate >= today ? today : null;
	const earlier =
		kind === "last_year"
			? [
					{
						startDate: monthsBefore(range.startDate, 12),
						endDate: monthsBefore(elapsedEnd ?? range.endDate, 12),
					},
				]
			: Array.from(
					{ length: kind === "trailing_average" ? TRAILING_PERIODS : 1 },
					(_, index) => priorPeriod(range, elapsedEnd, index + 1),
				);
	const earlierRanges = earlier.filter(({ endDate }) => endDate >= earliestDay);
	if (earlierRanges.length === 0) return { status: "no_earlier_data" };
	return {
		status: "compared",
		range: {
			startDate: range.startDate,
			endDate: elapsedEnd ?? range.endDate,
		},
		earlierRanges,
	};
}

/** The mean of each amount, to the nearest Minor unit. `periods` isn't empty. */
export function averageReportFigures<Figure extends string>(
	periods: Record<Figure, Minor>[],
): Record<Figure, Minor> {
	return Object.fromEntries(
		(Object.keys(periods[0]) as Figure[]).map((figure) => {
			const sum = periods.reduce((total, period) => total + period[figure], 0);
			// Adding 0 turns a rounded -0 into 0.
			return [figure, Math.round(sum / periods.length) + 0];
		}),
	) as Record<Figure, Minor>;
}

/** Puts `figuresFor` each side of `windows`. */
export function compareReportFigures<Figure extends string>(
	windows: ReportComparisonWindows,
	figuresFor: (range: ReportDateRange) => Record<Figure, Minor>,
): ReportComparison<Figure> {
	if (windows.status !== "compared") return windows;
	return {
		...windows,
		current: figuresFor(windows.range),
		earlier: averageReportFigures(windows.earlierRanges.map(figuresFor)),
	};
}

/**
 * The signed change from `earlier`, and its share of `earlier`'s size, which is
 * `null` when `earlier` is zero.
 */
export function reportChange(current: Minor, earlier: Minor) {
	const amount = current - earlier;
	return {
		amount,
		ratio: earlier === 0 ? null : amount / Math.abs(earlier),
	};
}

/** The share of income kept, or `null` without income. */
export function reportSavingsRate({
	income,
	net,
}: {
	income: Minor;
	net: Minor;
}): number | null {
	return income > 0 ? net / income : null;
}
