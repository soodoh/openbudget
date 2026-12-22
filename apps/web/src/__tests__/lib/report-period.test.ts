import { describe, expect, it } from "vitest";
import {
	monthsReportPeriod,
	parseReportPeriodParams,
	type ReportDatePreset,
	type ReportPeriod,
	reportDateRangeError,
	reportPeriodParams,
	resolveReportPeriod,
} from "@/lib/contracts/report-period";

function resolve(
	preset: ReportDatePreset,
	today: string,
	earliestDay: string | null = null,
) {
	const { startDate, endDate } = resolveReportPeriod(
		{ kind: "relative", preset },
		{ today, earliestDay },
	);
	return [startDate, endDate];
}

describe("resolveReportPeriod", () => {
	it.each<[ReportDatePreset, string, string, string]>([
		// The day before a leap day's month ends, mid-quarter.
		["this_month", "2024-02-28", "2024-02-01", "2024-02-29"],
		["last_month", "2024-02-28", "2024-01-01", "2024-01-31"],
		["last_3_months", "2024-02-28", "2023-12-01", "2024-02-29"],
		["last_6_months", "2024-02-28", "2023-09-01", "2024-02-29"],
		["last_12_months", "2024-02-28", "2023-03-01", "2024-02-29"],
		["this_quarter", "2024-02-28", "2024-01-01", "2024-03-31"],
		["last_2_quarters", "2024-02-28", "2023-10-01", "2024-03-31"],
		["ytd", "2024-02-28", "2024-01-01", "2024-02-28"],
		["last_year", "2024-02-28", "2023-01-01", "2023-12-31"],
		["last_7_days", "2024-02-28", "2024-02-22", "2024-02-28"],
		["last_30_days", "2024-02-28", "2024-01-30", "2024-02-28"],
		["last_90_days", "2024-02-28", "2023-12-01", "2024-02-28"],
		// The leap day itself.
		["last_month", "2024-03-31", "2024-02-01", "2024-02-29"],
		["last_month", "2025-03-31", "2025-02-01", "2025-02-28"],
		["ytd", "2024-02-29", "2024-01-01", "2024-02-29"],
		["last_year", "2024-02-29", "2023-01-01", "2023-12-31"],
		["last_7_days", "2024-03-01", "2024-02-24", "2024-03-01"],
		["last_7_days", "2025-03-01", "2025-02-23", "2025-03-01"],
		// First day of the year.
		["this_month", "2026-01-01", "2026-01-01", "2026-01-31"],
		["last_month", "2026-01-01", "2025-12-01", "2025-12-31"],
		["last_3_months", "2026-01-01", "2025-11-01", "2026-01-31"],
		["last_12_months", "2026-01-01", "2025-02-01", "2026-01-31"],
		["this_quarter", "2026-01-01", "2026-01-01", "2026-03-31"],
		["last_2_quarters", "2026-01-01", "2025-10-01", "2026-03-31"],
		["ytd", "2026-01-01", "2026-01-01", "2026-01-01"],
		["last_year", "2026-01-01", "2025-01-01", "2025-12-31"],
		["last_7_days", "2026-01-01", "2025-12-26", "2026-01-01"],
		["last_30_days", "2026-01-01", "2025-12-03", "2026-01-01"],
		["last_90_days", "2026-01-01", "2025-10-04", "2026-01-01"],
		// Last day of the year.
		["this_month", "2026-12-31", "2026-12-01", "2026-12-31"],
		["last_12_months", "2026-12-31", "2026-01-01", "2026-12-31"],
		["this_quarter", "2026-12-31", "2026-10-01", "2026-12-31"],
		["last_2_quarters", "2026-12-31", "2026-07-01", "2026-12-31"],
		["ytd", "2026-12-31", "2026-01-01", "2026-12-31"],
		// Both sides of a quarter boundary.
		["this_quarter", "2026-06-30", "2026-04-01", "2026-06-30"],
		["this_quarter", "2026-07-01", "2026-07-01", "2026-09-30"],
		["last_2_quarters", "2026-06-30", "2026-01-01", "2026-06-30"],
		["last_2_quarters", "2026-07-01", "2026-04-01", "2026-09-30"],
	])("%s on %s is %s to %s", (preset, today, startDate, endDate) => {
		expect(resolve(preset, today)).toEqual([startDate, endDate]);
	});

	it("runs All Time from the earliest day to today", () => {
		expect(resolve("all_time", "2026-05-31", "2015-03-09")).toEqual([
			"2015-03-09",
			"2026-05-31",
		]);
	});

	it("resolves All Time to today when there is no history, or only future entries", () => {
		expect(resolve("all_time", "2026-05-31")).toEqual([
			"2026-05-31",
			"2026-05-31",
		]);
		expect(resolve("all_time", "2026-05-31", "2026-06-15")).toEqual([
			"2026-05-31",
			"2026-05-31",
		]);
	});

	it("returns a fixed period's own dates", () => {
		expect(
			resolveReportPeriod(
				{ kind: "fixed", startDate: "2026-05-10", endDate: "2026-05-20" },
				{ today: "2030-01-01", earliestDay: null },
			),
		).toEqual({ startDate: "2026-05-10", endDate: "2026-05-20" });
	});
});

describe("reportDateRangeError", () => {
	it("accepts one day, and up to 60 calendar months", () => {
		expect(reportDateRangeError("2026-05-10", "2026-05-10")).toBeUndefined();
		expect(reportDateRangeError("2020-01-31", "2024-12-01")).toBeUndefined();
	});

	it("explains invalid, reversed and over-cap dates", () => {
		for (const [start, end] of [
			["", "2026-05-10"],
			["2026-05-10", ""],
			["2025-02-29", "2025-03-01"],
			["2026-05", "2026-06"],
		]) {
			expect(reportDateRangeError(start, end)).toMatch(/valid start and end/);
		}
		expect(reportDateRangeError("2026-05-11", "2026-05-10")).toMatch(
			/on or before the end date/,
		);
		expect(reportDateRangeError("2020-01-31", "2025-01-01")).toMatch(
			/60 months/,
		);
	});
});

it("round-trips both kinds of period through query parameters", () => {
	const periods: [ReportPeriod, string][] = [
		[{ kind: "relative", preset: "last_7_days" }, "preset=last_7_days"],
		[
			{ kind: "fixed", startDate: "2026-05-10", endDate: "2026-05-20" },
			"startDate=2026-05-10&endDate=2026-05-20",
		],
	];
	for (const [period, query] of periods) {
		expect(reportPeriodParams(period).toString()).toBe(query);
		expect(parseReportPeriodParams(new URLSearchParams(query)).data).toEqual(
			period,
		);
	}
	expect(
		parseReportPeriodParams(new URLSearchParams("preset=next_month")).success,
	).toBe(false);
});

it("covers whole months, from the first day to the last", () => {
	expect(monthsReportPeriod("2023-12", "2024-02")).toEqual({
		kind: "fixed",
		startDate: "2023-12-01",
		endDate: "2024-02-29",
	});
});
