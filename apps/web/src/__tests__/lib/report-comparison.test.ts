import { describe, expect, it } from "vitest";
import {
	averageReportFigures,
	type ReportComparisonKind,
	reportChange,
	reportComparisonWindows,
	reportSavingsRate,
} from "@/lib/contracts/report-comparison";

const range = (startDate: string, endDate: string) => ({ startDate, endDate });

/** The windows for `current`, with a ledger that started long ago. */
function windows(
	kind: ReportComparisonKind,
	startDate: string,
	endDate: string,
	{ today = "2030-01-01", earliestDay = "2000-01-01" } = {},
) {
	return reportComparisonWindows(kind, range(startDate, endDate), {
		today,
		earliestDay,
	});
}

describe("reportComparisonWindows", () => {
	it("compares whole months with the same number of months before", () => {
		expect(windows("prior_period", "2026-03-01", "2026-03-31")).toEqual({
			status: "compared",
			range: range("2026-03-01", "2026-03-31"),
			earlierRanges: [range("2026-02-01", "2026-02-28")],
		});
		expect(windows("prior_period", "2026-04-01", "2026-06-30")).toMatchObject({
			earlierRanges: [range("2026-01-01", "2026-03-31")],
		});
		expect(
			windows("trailing_average", "2026-04-01", "2026-05-31"),
		).toMatchObject({
			earlierRanges: [
				range("2026-02-01", "2026-03-31"),
				range("2025-12-01", "2026-01-31"),
				range("2025-10-01", "2025-11-30"),
			],
		});
	});

	it("compares any other range with the same number of days before", () => {
		expect(windows("prior_period", "2026-03-05", "2026-03-14")).toMatchObject({
			earlierRanges: [range("2026-02-23", "2026-03-04")],
		});
		// Starting on the 1st isn't enough to make whole months.
		expect(windows("prior_period", "2026-03-01", "2026-03-10")).toMatchObject({
			earlierRanges: [range("2026-02-19", "2026-02-28")],
		});
		expect(
			windows("trailing_average", "2026-03-05", "2026-03-14"),
		).toMatchObject({
			earlierRanges: [
				range("2026-02-23", "2026-03-04"),
				range("2026-02-13", "2026-02-22"),
				range("2026-02-03", "2026-02-12"),
			],
		});
	});

	it("uses only the elapsed part of a range that has not ended", () => {
		const today = "2026-03-10";
		expect(
			windows("prior_period", "2026-03-01", "2026-03-31", { today }),
		).toEqual({
			status: "compared",
			range: range("2026-03-01", "2026-03-10"),
			earlierRanges: [range("2026-02-01", "2026-02-10")],
		});
		expect(
			windows("last_year", "2026-03-01", "2026-03-31", { today }),
		).toMatchObject({
			range: range("2026-03-01", "2026-03-10"),
			earlierRanges: [range("2025-03-01", "2025-03-10")],
		});
		// A quarter shifts by whole months, not by a count of days.
		expect(
			windows("prior_period", "2026-01-01", "2026-03-31", { today }),
		).toMatchObject({
			range: range("2026-01-01", "2026-03-10"),
			earlierRanges: [range("2025-10-01", "2025-12-10")],
		});
		// Six of sixteen days have passed, so each side has its first six.
		expect(
			windows("prior_period", "2026-03-05", "2026-03-20", { today }),
		).toMatchObject({
			range: range("2026-03-05", "2026-03-10"),
			earlierRanges: [range("2026-02-17", "2026-02-22")],
		});
	});

	it("limits the elapsed part to the length of a shorter month", () => {
		expect(
			windows("trailing_average", "2026-03-01", "2026-03-31", {
				today: "2026-03-30",
			}),
		).toMatchObject({
			range: range("2026-03-01", "2026-03-30"),
			earlierRanges: [
				range("2026-02-01", "2026-02-28"),
				range("2026-01-01", "2026-01-30"),
				range("2025-12-01", "2025-12-30"),
			],
		});
	});

	it("falls back from February 29 to February 28", () => {
		expect(windows("last_year", "2028-02-01", "2028-02-29")).toMatchObject({
			earlierRanges: [range("2027-02-01", "2027-02-28")],
		});
		expect(windows("last_year", "2028-02-29", "2028-02-29")).toMatchObject({
			earlierRanges: [range("2027-02-28", "2027-02-28")],
		});
		// Whole months still compare with a whole leap February.
		expect(windows("prior_period", "2028-03-01", "2028-03-31")).toMatchObject({
			earlierRanges: [range("2028-02-01", "2028-02-29")],
		});
	});

	it("leaves out earlier periods that end before the Budget's first entry", () => {
		expect(
			windows("trailing_average", "2026-03-01", "2026-03-31", {
				earliestDay: "2026-01-31",
			}),
		).toMatchObject({
			earlierRanges: [
				range("2026-02-01", "2026-02-28"),
				range("2026-01-01", "2026-01-31"),
			],
		});
		for (const kind of [
			"prior_period",
			"last_year",
			"trailing_average",
		] as const) {
			expect(
				windows(kind, "2026-03-01", "2026-03-31", {
					earliestDay: "2026-03-01",
				}),
			).toEqual({ status: "no_earlier_data" });
			expect(
				reportComparisonWindows(kind, range("2026-03-01", "2026-03-31"), {
					today: "2030-01-01",
					earliestDay: null,
				}),
			).toEqual({ status: "no_earlier_data" });
		}
		// A range in year 1 has nothing before it to shift to.
		expect(windows("prior_period", "0001-01-01", "0001-01-31")).toEqual({
			status: "no_earlier_data",
		});
	});

	it("has nothing to compare before a range starts", () => {
		expect(
			windows("prior_period", "2026-04-01", "2026-04-30", {
				today: "2026-03-10",
			}),
		).toEqual({ status: "not_started" });
	});
});

describe("report change math", () => {
	it("gives the signed change and its share of the earlier amount's size", () => {
		expect(reportChange(500, 400)).toEqual({ amount: 100, ratio: 0.25 });
		expect(reportChange(300, 400)).toEqual({ amount: -100, ratio: -0.25 });
		// A smaller loss is a rise.
		expect(reportChange(-100, -400)).toEqual({ amount: 300, ratio: 0.75 });
	});

	it("has no percentage or savings rate over zero", () => {
		expect(reportChange(500, 0)).toEqual({ amount: 500, ratio: null });
		expect(reportChange(0, 0)).toEqual({ amount: 0, ratio: null });
		expect(reportSavingsRate({ income: 0, net: -500 })).toBeNull();
		expect(reportSavingsRate({ income: 1000, net: 250 })).toBe(0.25);
	});

	it("averages each figure in whole Minor units", () => {
		expect(
			averageReportFigures([
				{ total: 100, net: -1 },
				{ total: 100, net: 0 },
				{ total: 101, net: 0 },
			]),
		).toEqual({ total: 100, net: 0 });
	});
});
