import { z } from "zod";
import {
	addDays,
	addMonths,
	type Day,
	exceedsReportRangeCap,
	isValidDay,
	lastDayOfMonth,
	MAX_REPORT_MONTHS,
	type Month,
	monthFromDay,
} from "./common";

export const REPORT_CALENDAR_PRESETS = [
	"this_month",
	"last_month",
	"last_3_months",
	"last_6_months",
	"last_12_months",
	"this_quarter",
	"last_2_quarters",
	"ytd",
	"last_year",
	"all_time",
] as const;
export const REPORT_ROLLING_PRESETS = [
	"last_7_days",
	"last_30_days",
	"last_90_days",
] as const;
export const REPORT_DATE_PRESETS = [
	...REPORT_CALENDAR_PRESETS,
	...REPORT_ROLLING_PRESETS,
] as const;
export type ReportDatePreset = (typeof REPORT_DATE_PRESETS)[number];
export const REPORT_DATE_PRESET_LABELS: Record<ReportDatePreset, string> = {
	this_month: "This Month",
	last_month: "Last Month",
	last_3_months: "Last 3 Months",
	last_6_months: "Last 6 Months",
	last_12_months: "Last 12 Months",
	this_quarter: "This Quarter",
	last_2_quarters: "Last 2 Quarters",
	ytd: "YTD",
	last_year: "Last Year",
	all_time: "All Time",
	last_7_days: "Last 7 Days",
	last_30_days: "Last 30 Days",
	last_90_days: "Last 90 Days",
};

export const REPORT_PERIOD_KINDS = ["relative", "fixed"] as const;

/**
 * The dates a report covers: a named preset that moves with today, or two fixed
 * days, both included. Saved Reports store this shape. It checks the shape only;
 * `reportDateRangeError` holds the rules for the fixed days.
 */
export const reportPeriodInput = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("relative"),
		preset: z.enum(REPORT_DATE_PRESETS, "Unknown date preset"),
	}),
	z.object({
		kind: z.literal("fixed"),
		startDate: z.string(),
		endDate: z.string(),
	}),
]);
export type ReportPeriod = z.infer<typeof reportPeriodInput>;

/** The days a report covers, both included. */
export interface ReportDateRange {
	startDate: Day;
	endDate: Day;
}

/** Why a report can't cover `startDate` to `endDate`, or undefined when it can. */
export function reportDateRangeError(
	startDate: string,
	endDate: string,
): string | undefined {
	if (!isValidDay(startDate) || !isValidDay(endDate)) {
		return "Choose a valid start and end date.";
	}
	if (startDate > endDate) {
		return "The start date must be on or before the end date.";
	}
	if (exceedsReportRangeCap(monthFromDay(startDate), monthFromDay(endDate))) {
		return `Choose a range of ${MAX_REPORT_MONTHS} months or fewer, counting partial months.`;
	}
}

/** The fixed period from the first day of `startMonth` to the last of `endMonth`. */
export function monthsReportPeriod(
	startMonth: Month,
	endMonth: Month,
): ReportPeriod {
	return {
		kind: "fixed",
		startDate: `${startMonth}-01`,
		endDate: lastDayOfMonth(endMonth),
	};
}

/**
 * The dates `period` covers. `today` is the current day in the Budget's
 * timezone. `earliestDay` is where All Time starts: the Budget's first ledger
 * entry or Account Balance Snapshot, or null when it has neither.
 */
export function resolveReportPeriod(
	period: ReportPeriod,
	{ today, earliestDay }: { today: Day; earliestDay: Day | null },
): ReportDateRange {
	if (period.kind === "fixed") {
		return { startDate: period.startDate, endDate: period.endDate };
	}
	const month = monthFromDay(today);
	const months = (first: number, last: number): ReportDateRange => ({
		startDate: `${addMonths(month, first)}-01`,
		endDate: lastDayOfMonth(addMonths(month, last)),
	});
	const daysToToday = (count: number): ReportDateRange => ({
		startDate: addDays(today, 1 - count),
		endDate: today,
	});
	// Months since the quarter began, and since January.
	const quarterMonth = (Number(month.slice(5)) - 1) % 3;
	const yearMonth = Number(month.slice(5)) - 1;

	switch (period.preset) {
		case "this_month":
			return months(0, 0);
		case "last_month":
			return months(-1, -1);
		case "last_3_months":
			return months(-2, 0);
		case "last_6_months":
			return months(-5, 0);
		case "last_12_months":
			return months(-11, 0);
		case "this_quarter":
			return months(-quarterMonth, 2 - quarterMonth);
		case "last_2_quarters":
			return months(-quarterMonth - 3, 2 - quarterMonth);
		case "ytd":
			return { startDate: months(-yearMonth, 0).startDate, endDate: today };
		case "last_year":
			return months(-yearMonth - 12, -yearMonth - 1);
		case "all_time":
			return {
				startDate:
					earliestDay !== null && earliestDay < today ? earliestDay : today,
				endDate: today,
			};
		case "last_7_days":
			return daysToToday(7);
		case "last_30_days":
			return daysToToday(30);
		case "last_90_days":
			return daysToToday(90);
	}
}

/** `period` as the query parameters the in-app report endpoints read. */
export function reportPeriodParams(period: ReportPeriod): URLSearchParams {
	return new URLSearchParams(
		period.kind === "relative"
			? { preset: period.preset }
			: { startDate: period.startDate, endDate: period.endDate },
	);
}

/** Reads `reportPeriodParams` back. A `preset` wins over dates. */
export function parseReportPeriodParams(params: URLSearchParams) {
	const preset = params.get("preset");
	return reportPeriodInput.safeParse(
		preset === null
			? {
					kind: "fixed",
					startDate: params.get("startDate") ?? "",
					endDate: params.get("endDate") ?? "",
				}
			: { kind: "relative", preset },
	);
}
