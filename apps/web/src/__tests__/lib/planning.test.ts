import { describe, expect, it } from "vitest";
import type { ScheduleFrequency, TargetSpec } from "@/lib/contracts";
import {
	advanceScheduledDate,
	expandOccurrencesInMonth,
	getTodayInTimezone,
	isAnchoredDay,
	usesAnchorDay,
} from "@/lib/planning/occurrences";
import {
	targetDefinitionFromInput,
	toTargetSpec,
} from "@/lib/planning/target-definition";
import { computeCategoryPlan } from "@/lib/planning/target-progress";

const advanceCases = [
	["2026-03-08", "daily", null, undefined, "2026-03-09"],
	["2026-11-01", "daily", null, undefined, "2026-11-02"],
	["2026-12-29", "weekly", null, undefined, "2027-01-05"],
	["2024-02-18", "biweekly", null, undefined, "2024-03-03"],
	["2026-01-01", "every_4_weeks", null, undefined, "2026-01-29"],
	["2026-01-29", "every_4_weeks", null, undefined, "2026-02-26"],
	["2026-04-29", "custom_days", 3, undefined, "2026-05-02"],
	["2026-01-01", "twice_a_month", null, 1, "2026-01-15"],
	["2026-01-15", "twice_a_month", null, 1, "2026-02-01"],
	["2026-01-05", "twice_a_month", null, 5, "2026-01-20"],
	["2026-01-20", "twice_a_month", null, 5, "2026-02-05"],
	["2026-01-15", "twice_a_month", null, 15, "2026-01-30"],
	["2026-02-15", "twice_a_month", null, 15, "2026-02-28"],
	["2024-02-15", "twice_a_month", null, 15, "2024-02-29"],
	["2026-02-28", "twice_a_month", null, 15, "2026-03-15"],
	["2026-03-15", "twice_a_month", null, 15, "2026-03-30"],
	["2026-01-31", "twice_a_month", null, 31, "2026-02-16"],
	["2026-02-16", "twice_a_month", null, 31, "2026-02-28"],
	["2026-02-28", "twice_a_month", null, 31, "2026-03-16"],
	["2026-03-16", "twice_a_month", null, 31, "2026-03-31"],
	["2026-01-31", "monthly", null, 31, "2026-02-28"],
	["2026-02-28", "monthly", null, 31, "2026-03-31"],
	["2024-01-31", "monthly", null, 31, "2024-02-29"],
	["2024-02-29", "monthly", null, 31, "2024-03-31"],
	["2026-03-31", "monthly", null, 31, "2026-04-30"],
	["2026-04-30", "monthly", null, 31, "2026-05-31"],
	["2026-12-31", "monthly", null, 31, "2027-01-31"],
	["2026-01-31", "every_other_month", null, 31, "2026-03-31"],
	["2026-07-31", "every_other_month", null, 31, "2026-09-30"],
	["2026-09-30", "every_other_month", null, 31, "2026-11-30"],
	["2026-11-30", "every_other_month", null, 31, "2027-01-31"],
	["2026-01-31", "every_3_months", null, 31, "2026-04-30"],
	["2026-04-30", "every_3_months", null, 31, "2026-07-31"],
	["2025-10-31", "every_4_months", null, 31, "2026-02-28"],
	["2026-02-28", "every_4_months", null, 31, "2026-06-30"],
	["2026-06-30", "every_4_months", null, 31, "2026-10-31"],
	["2025-08-31", "twice_a_year", null, 31, "2026-02-28"],
	["2026-02-28", "twice_a_year", null, 31, "2026-08-31"],
	["2023-08-31", "twice_a_year", null, 31, "2024-02-29"],
	["2024-02-29", "yearly", null, 29, "2025-02-28"],
	["2027-02-28", "yearly", null, 29, "2028-02-29"],
	["2026-10-31", "yearly", null, 31, "2027-10-31"],
	["2024-02-29", "every_other_year", null, 29, "2026-02-28"],
	["2026-02-28", "every_other_year", null, 29, "2028-02-29"],
	["2026-03-01", "once", null, undefined, null],
] satisfies [
	string,
	ScheduleFrequency,
	number | null,
	number | undefined,
	string | null,
][];

describe("advanceScheduledDate", () => {
	it.each(advanceCases)(
		"advances %s with %s (interval %s, anchor %s) to %s",
		(date, frequency, interval, anchorDay, next) => {
			expect(advanceScheduledDate(date, frequency, interval, anchorDay)).toBe(
				next,
			);
		},
	);

	it.each([
		undefined,
		null,
		0,
		-1,
		1.5,
		Number.NaN,
		Number.POSITIVE_INFINITY,
		Number.MAX_SAFE_INTEGER,
	])("stops for an unusable custom interval (%s)", (interval) =>
		expect(
			advanceScheduledDate("2026-03-01", "custom_days", interval),
		).toBeNull(),
	);

	it("stops on invalid dates and on overflow at the end of the supported calendar", () => {
		expect(advanceScheduledDate("2026-02-30", "daily")).toBeNull();
		for (const frequency of [
			"daily",
			"every_4_weeks",
			"twice_a_month",
			"monthly",
			"every_other_month",
			"every_3_months",
			"every_4_months",
			"twice_a_year",
			"yearly",
			"every_other_year",
		] as const) {
			expect(advanceScheduledDate("9999-12-31", frequency)).toBeNull();
		}
		expect(advanceScheduledDate("9998-06-15", "every_other_year")).toBeNull();
	});
});

describe("expandOccurrencesInMonth", () => {
	it("includes nextDate and endDate but stops before the next month", () => {
		expect(
			expandOccurrencesInMonth(
				{ frequency: "daily", nextDate: "2026-03-04", endDate: "2026-03-06" },
				"2026-03",
			),
		).toEqual(["2026-03-04", "2026-03-05", "2026-03-06"]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "daily", nextDate: "2026-03-30", endDate: "2026-04-04" },
				"2026-03",
			),
		).toEqual(["2026-03-30", "2026-03-31"]);
	});

	it("preserves the recurrence phase when nextDate is before the month", () => {
		expect(
			expandOccurrencesInMonth(
				{ frequency: "weekly", nextDate: "2026-02-26", endDate: "2026-03-19" },
				"2026-03",
			),
		).toEqual(["2026-03-05", "2026-03-12", "2026-03-19"]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "custom_days", intervalDays: 10, nextDate: "2026-02-24" },
				"2026-03",
			),
		).toEqual(["2026-03-06", "2026-03-16", "2026-03-26"]);
	});

	it("preserves month-end anchor days across short months and leap years without drifting", () => {
		const monthly = {
			frequency: "monthly",
			nextDate: "2026-01-31",
			anchorDay: 31,
		} as const;
		const monthlyClamped = {
			frequency: "monthly",
			nextDate: "2026-02-28",
			anchorDay: 31,
		} as const;
		const yearly = {
			frequency: "yearly",
			nextDate: "2024-02-29",
			anchorDay: 29,
		} as const;
		expect(expandOccurrencesInMonth(monthly, "2026-02")).toEqual([
			"2026-02-28",
		]);
		expect(expandOccurrencesInMonth(monthly, "2026-03")).toEqual([
			"2026-03-31",
		]);
		expect(expandOccurrencesInMonth(monthly, "2026-04")).toEqual([
			"2026-04-30",
		]);
		expect(expandOccurrencesInMonth(monthlyClamped, "2026-03")).toEqual([
			"2026-03-31",
		]);
		expect(expandOccurrencesInMonth(yearly, "2025-02")).toEqual(["2025-02-28"]);
		expect(expandOccurrencesInMonth(yearly, "2028-02")).toEqual(["2028-02-29"]);
		expect(expandOccurrencesInMonth(yearly, "2028-03")).toEqual([]);
	});

	it("expands multi-month, multi-year, every_4_weeks, and twice_a_month frequencies accurately", () => {
		expect(
			expandOccurrencesInMonth(
				{ frequency: "every_4_weeks", nextDate: "2026-01-01" },
				"2026-01",
			),
		).toEqual(["2026-01-01", "2026-01-29"]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "every_4_weeks", nextDate: "2026-01-01" },
				"2026-02",
			),
		).toEqual(["2026-02-26"]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "every_other_month", nextDate: "2026-01-31" },
				"2026-02",
			),
		).toEqual([]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "every_other_month", nextDate: "2026-01-31" },
				"2026-09",
			),
		).toEqual(["2026-09-30"]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "every_3_months", nextDate: "2026-01-31" },
				"2026-04",
			),
		).toEqual(["2026-04-30"]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "every_3_months", nextDate: "2026-01-31" },
				"2026-07",
			),
		).toEqual(["2026-07-31"]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "every_4_months", nextDate: "2025-10-31" },
				"2026-02",
			),
		).toEqual(["2026-02-28"]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "twice_a_year", nextDate: "2025-08-31" },
				"2026-02",
			),
		).toEqual(["2026-02-28"]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "twice_a_year", nextDate: "2025-08-31" },
				"2026-08",
			),
		).toEqual(["2026-08-31"]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "every_other_year", nextDate: "2024-02-29" },
				"2025-02",
			),
		).toEqual([]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "every_other_year", nextDate: "2024-02-29" },
				"2026-02",
			),
		).toEqual(["2026-02-28"]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "every_other_year", nextDate: "2024-02-29" },
				"2028-02",
			),
		).toEqual(["2028-02-29"]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "twice_a_month", nextDate: "2026-01-01" },
				"2026-03",
			),
		).toEqual(["2026-03-01", "2026-03-15"]);
		expect(
			expandOccurrencesInMonth(
				{
					frequency: "twice_a_month",
					nextDate: "2026-01-15",
					anchorDay: 15,
					endDate: "2026-02-20",
				},
				"2026-02",
			),
		).toEqual(["2026-02-15"]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "twice_a_month", nextDate: "2026-01-15", anchorDay: 15 },
				"2026-02",
			),
		).toEqual(["2026-02-15", "2026-02-28"]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "twice_a_month", nextDate: "2024-01-15", anchorDay: 15 },
				"2024-02",
			),
		).toEqual(["2024-02-15", "2024-02-29"]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "twice_a_month", nextDate: "2026-01-15", anchorDay: 15 },
				"2026-03",
			),
		).toEqual(["2026-03-15", "2026-03-30"]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "twice_a_month", nextDate: "2026-03-15", anchorDay: 1 },
				"2026-03",
			),
		).toEqual(["2026-03-15"]);
	});

	it("uses the 16th and month end for a twice-a-month schedule anchored on the 16th", () => {
		const schedule = {
			frequency: "twice_a_month",
			nextDate: "2026-01-16",
			anchorDay: 16,
		} as const;
		expect(expandOccurrencesInMonth(schedule, "2026-02")).toEqual([
			"2026-02-16",
			"2026-02-28",
		]);
		expect(expandOccurrencesInMonth(schedule, "2026-03")).toEqual([
			"2026-03-16",
			"2026-03-31",
		]);
		expect(advanceScheduledDate("2026-02-28", "twice_a_month", null, 16)).toBe(
			"2026-03-16",
		);
	});

	it("generates zero occurrences for paused and ended schedules", () => {
		expect(
			expandOccurrencesInMonth(
				{ frequency: "weekly", nextDate: "2026-03-01", status: "paused" },
				"2026-03",
			),
		).toEqual([]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "weekly", nextDate: "2026-03-01", status: "ended" },
				"2026-03",
			),
		).toEqual([]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "weekly", nextDate: "2026-03-01", status: "active" },
				"2026-03",
			),
		).toHaveLength(5);
	});

	it("includes a one-time schedule only in its own month", () => {
		const schedule = { frequency: "once", nextDate: "2026-03-31" } as const;
		expect(expandOccurrencesInMonth(schedule, "2026-02")).toEqual([]);
		expect(expandOccurrencesInMonth(schedule, "2026-03")).toEqual([
			"2026-03-31",
		]);
		expect(expandOccurrencesInMonth(schedule, "2026-04")).toEqual([]);
	});

	it("returns no occurrences when the schedule ended or dates are invalid", () => {
		expect(
			expandOccurrencesInMonth(
				{ frequency: "daily", nextDate: "2026-01-01", endDate: "2026-02-28" },
				"2026-03",
			),
		).toEqual([]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "daily", nextDate: "2026-03-04", endDate: "2026-03-03" },
				"2026-03",
			),
		).toEqual([]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "daily", nextDate: "2026-02-30" },
				"2026-03",
			),
		).toEqual([]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "daily", nextDate: "2026-03-01", endDate: "2026-04-31" },
				"2026-03",
			),
		).toEqual([]);
		expect(
			expandOccurrencesInMonth(
				{ frequency: "daily", nextDate: "2026-03-01" },
				"2026-13",
			),
		).toEqual([]);
	});

	it("bounds long histories and stops after the first date with an invalid interval", () => {
		const occurrences = expandOccurrencesInMonth(
			{ frequency: "daily", nextDate: "0001-01-01" },
			"9999-12",
		);
		expect(occurrences).toHaveLength(31);
		expect(occurrences.at(0)).toBe("9999-12-01");
		expect(occurrences.at(-1)).toBe("9999-12-31");
		expect(
			expandOccurrencesInMonth(
				{ frequency: "custom_days", intervalDays: 0, nextDate: "2026-03-04" },
				"2026-03",
			),
		).toEqual(["2026-03-04"]);
	});
});

describe("usesAnchorDay and isAnchoredDay", () => {
	it("identifies anchored vs non-anchored cadences in usesAnchorDay", () => {
		for (const frequency of [
			"twice_a_month",
			"monthly",
			"every_other_month",
			"every_3_months",
			"every_4_months",
			"twice_a_year",
			"yearly",
			"every_other_year",
		] as const) {
			expect(usesAnchorDay(frequency)).toBe(true);
		}
		for (const frequency of [
			"once",
			"daily",
			"weekly",
			"biweekly",
			"every_4_weeks",
			"custom_days",
		] as const) {
			expect(usesAnchorDay(frequency)).toBe(false);
		}
	});

	it("matches month-based cadences on the anchor day or clamped month end", () => {
		for (const frequency of [
			"monthly",
			"every_other_month",
			"every_3_months",
			"every_4_months",
			"twice_a_year",
			"yearly",
			"every_other_year",
		] as const) {
			expect(isAnchoredDay("2026-02-15", frequency, 15)).toBe(true);
			expect(isAnchoredDay("2026-02-15", frequency, 1)).toBe(false);
			expect(isAnchoredDay("2026-02-28", frequency, 31)).toBe(true);
			expect(isAnchoredDay("2026-04-30", frequency, 31)).toBe(true);
			expect(isAnchoredDay("2024-02-28", frequency, 29)).toBe(false);
			expect(isAnchoredDay("2024-02-29", frequency, 31)).toBe(true);
			expect(isAnchoredDay("2025-02-28", frequency, 29)).toBe(true);
		}
	});

	it("matches twice_a_month on either paired day including short-month clamping", () => {
		expect(isAnchoredDay("2026-02-01", "twice_a_month", 1)).toBe(true);
		expect(isAnchoredDay("2026-02-15", "twice_a_month", 1)).toBe(true);
		expect(isAnchoredDay("2026-02-16", "twice_a_month", 1)).toBe(false);
		expect(isAnchoredDay("2026-02-28", "twice_a_month", 1)).toBe(false);

		expect(isAnchoredDay("2026-02-15", "twice_a_month", 15)).toBe(true);
		expect(isAnchoredDay("2026-02-28", "twice_a_month", 15)).toBe(true);
		expect(isAnchoredDay("2026-03-30", "twice_a_month", 15)).toBe(true);
		expect(isAnchoredDay("2026-03-31", "twice_a_month", 15)).toBe(false);

		expect(isAnchoredDay("2026-02-16", "twice_a_month", 31)).toBe(true);
		expect(isAnchoredDay("2026-02-28", "twice_a_month", 31)).toBe(true);
		expect(isAnchoredDay("2026-03-31", "twice_a_month", 16)).toBe(true);
	});

	it("returns false for non-anchored cadences and invalid inputs", () => {
		for (const frequency of [
			"once",
			"daily",
			"weekly",
			"biweekly",
			"every_4_weeks",
			"custom_days",
		] as const) {
			expect(isAnchoredDay("2026-02-15", frequency, 15)).toBe(false);
			expect(isAnchoredDay("2026-02-28", frequency, 31)).toBe(false);
		}

		expect(isAnchoredDay("2026-02-30", "monthly", 28)).toBe(false);
		for (const invalidAnchor of [0, 32, 1.5, Number.NaN]) {
			expect(isAnchoredDay("2026-02-15", "monthly", invalidAnchor)).toBe(false);
			expect(isAnchoredDay("2026-02-15", "twice_a_month", invalidAnchor)).toBe(
				false,
			);
		}
	});
});

describe("getTodayInTimezone", () => {
	it("computes the calendar day strictly in the target IANA timezone across offsets", () => {
		const instant = new Date("2026-03-15T03:30:00Z");
		expect(getTodayInTimezone("UTC", instant)).toBe("2026-03-15");
		expect(getTodayInTimezone("America/New_York", instant)).toBe("2026-03-14");
		expect(getTodayInTimezone("Pacific/Honolulu", instant)).toBe("2026-03-14");
		expect(getTodayInTimezone("Asia/Tokyo", instant)).toBe("2026-03-15");

		const lateUtc = new Date("2026-03-15T22:30:00Z");
		expect(getTodayInTimezone("UTC", lateUtc)).toBe("2026-03-15");
		expect(getTodayInTimezone("Pacific/Auckland", lateUtc)).toBe("2026-03-16");
		expect(getTodayInTimezone("America/Los_Angeles", lateUtc)).toBe(
			"2026-03-15",
		);
	});

	it("handles DST spring-forward and fall-back boundaries cleanly", () => {
		// America/New_York springs forward on 2026-03-08 (UTC-5 -> UTC-4 at 07:00Z)
		expect(
			getTodayInTimezone("America/New_York", new Date("2026-03-08T04:59:59Z")),
		).toBe("2026-03-07");
		expect(
			getTodayInTimezone("America/New_York", new Date("2026-03-08T05:00:00Z")),
		).toBe("2026-03-08");
		expect(
			getTodayInTimezone("America/New_York", new Date("2026-03-08T07:30:00Z")),
		).toBe("2026-03-08");
		expect(
			getTodayInTimezone("America/New_York", new Date("2026-03-09T03:59:59Z")),
		).toBe("2026-03-08");
		expect(
			getTodayInTimezone("America/New_York", new Date("2026-03-09T04:00:00Z")),
		).toBe("2026-03-09");

		// America/New_York falls back on 2026-11-01 (UTC-4 -> UTC-5 at 06:00Z)
		expect(
			getTodayInTimezone("America/New_York", new Date("2026-11-01T03:59:59Z")),
		).toBe("2026-10-31");
		expect(
			getTodayInTimezone("America/New_York", new Date("2026-11-01T04:00:00Z")),
		).toBe("2026-11-01");
		expect(
			getTodayInTimezone("America/New_York", new Date("2026-11-01T06:30:00Z")),
		).toBe("2026-11-01");
		expect(
			getTodayInTimezone("America/New_York", new Date("2026-11-02T04:59:59Z")),
		).toBe("2026-11-01");
		expect(
			getTodayInTimezone("America/New_York", new Date("2026-11-02T05:00:00Z")),
		).toBe("2026-11-02");
	});

	it("rejects invalid timezones", () => {
		expect(() => getTodayInTimezone("Not/A_Timezone")).toThrow(RangeError);
	});
});

function target(
	type: NonNullable<TargetSpec["type"]>,
	options?: Partial<
		Pick<TargetSpec, "amount" | "targetDate" | "monthlyContribution">
	>,
): TargetSpec {
	return toTargetSpec(
		targetDefinitionFromInput({ type, amount: 1000, ...options }),
	);
}

function plan(params: Partial<Parameters<typeof computeCategoryPlan>[0]> = {}) {
	return computeCategoryPlan({
		target: null,
		targetSnoozed: false,
		month: "2026-03",
		assigned: 0,
		available: 0,
		activity: 0,
		scheduledOutflow: 0,
		scheduledCount: 0,
		...params,
	});
}

describe("computeCategoryPlan", () => {
	it("returns a neutral plan when there is no target or planned spending", () => {
		expect(plan({ available: 200 })).toEqual({
			target: null,
			targetProgress: null,
			targetSnoozed: false,
			scheduledOutflow: 0,
			scheduledCount: 0,
			funded: 0,
			needed: 0,
			status: "none",
		});
	});

	it("uses this month's assignment rather than available balance for monthly funding", () => {
		const goal = target("monthly_funding");
		expect(
			plan({ target: goal, assigned: 400, available: 1500 }),
		).toMatchObject({
			target: goal,
			funded: 400,
			needed: 600,
			status: "underfunded",
		});
		expect(
			plan({ target: goal, assigned: -50, available: 1500 }),
		).toMatchObject({ funded: 0, needed: 1050 });
		expect(plan({ target: goal, assigned: 1200, available: 0 })).toMatchObject({
			funded: 1200,
			needed: 0,
			status: "funded",
		});
	});

	it("uses available before outflows for refill targets but does not undo inflows", () => {
		const goal = target("refill_up_to");
		expect(
			plan({ target: goal, assigned: 400, available: 300, activity: -700 }),
		).toMatchObject({ funded: 1000, needed: 0, status: "funded" });
		expect(
			plan({ target: goal, available: 300, activity: -400 }),
		).toMatchObject({ funded: 700, needed: 300, status: "underfunded" });
		expect(plan({ target: goal, available: 500, activity: 200 })).toMatchObject(
			{ funded: 500, needed: 500 },
		);
	});

	it("uses the current available balance for balance targets", () => {
		const goal = target("balance");
		expect(
			plan({ target: goal, assigned: 1100, available: 850, activity: -250 }),
		).toMatchObject({ funded: 850, needed: 150 });
		expect(plan({ target: goal, available: 1000 })).toMatchObject({
			funded: 1000,
			needed: 0,
			status: "funded",
		});
	});

	it.each(["balance_by_date", "debt_payoff"] as const)(
		"calculates %s using prior available and inclusive months across years",
		(type) => {
			const goal = target(type, {
				amount: 1001,
				targetDate: "2027-01-01",
				monthlyContribution: 5,
			});
			expect(
				plan({
					target: goal,
					month: "2026-11",
					assigned: 100,
					available: 275,
					activity: -25,
				}),
			).toMatchObject({
				funded: 100,
				needed: 167,
				status: "underfunded",
			});
		},
	);

	it("clamps the months remaining and prior available for due or overdue goals", () => {
		const dates = ["2026-03-01", "2026-02-28"];
		for (const targetDate of dates) {
			const goal = target("balance_by_date", { targetDate });
			expect(
				plan({ target: goal, assigned: 300, available: 250 }),
			).toMatchObject({ funded: 300, needed: 700 });
			expect(plan({ target: goal, available: 1200 })).toMatchObject({
				funded: 0,
				needed: 0,
				status: "funded",
			});
		}
	});

	it.each(["balance_by_date", "debt_payoff"] as const)(
		"handles surplus withdrawal without falsely flagging %s underfunded",
		(type) => {
			const goal = target(type, { amount: 1000, targetDate: "2026-06-01" });
			// priorAvailable = 1200, withdrawing 100 leaves 1100 >= 1000 -> still funded
			expect(
				plan({
					target: goal,
					month: "2026-03",
					assigned: -100,
					available: 1100,
				}),
			).toMatchObject({ funded: 0, needed: 0, status: "funded" });
			// priorAvailable = 1200, withdrawing 300 leaves 900 -> needs 100 back to reach 1000
			expect(
				plan({
					target: goal,
					month: "2026-03",
					assigned: -300,
					available: 900,
				}),
			).toMatchObject({ funded: 0, needed: 100, status: "underfunded" });
		},
	);

	it.each(["balance_by_date", "debt_payoff"] as const)(
		"uses the monthly contribution or balance for %s without a date",
		(type) => {
			expect(
				plan({
					target: target(type, { monthlyContribution: 250 }),
					assigned: 200,
					available: 1000,
				}),
			).toMatchObject({ funded: 200, needed: 50 });
			expect(
				plan({
					target: target(type, { monthlyContribution: 0 }),
					assigned: 80,
					available: 80,
				}),
			).toMatchObject({ funded: 80, needed: 0 });
			expect(
				plan({ target: target(type), assigned: 150, available: 900 }),
			).toMatchObject({ funded: 900, needed: 100 });
		},
	);

	it("reports the greater of target need and schedule need, with upcoming shortfall taking status precedence", () => {
		const goal = target("monthly_funding");
		expect(
			plan({
				target: goal,
				assigned: 800,
				available: 300,
				scheduledOutflow: 700,
				scheduledCount: 2,
			}),
		).toMatchObject({
			funded: 800,
			needed: 400,
			scheduledOutflow: 700,
			scheduledCount: 2,
			status: "upcoming_shortfall",
		});
		expect(
			plan({
				target: goal,
				assigned: 100,
				available: 300,
				scheduledOutflow: 700,
			}),
		).toMatchObject({ needed: 900, status: "upcoming_shortfall" });
	});

	it("handles scheduled spending without a target and treats exact coverage as funded", () => {
		expect(plan({ available: 25, scheduledOutflow: 50 })).toMatchObject({
			funded: 0,
			needed: 25,
			status: "upcoming_shortfall",
		});
		expect(plan({ available: 50, scheduledOutflow: 50 })).toMatchObject({
			needed: 0,
			status: "funded",
		});
	});

	it("prioritizes overspending and does not count negative available toward scheduled shortfall", () => {
		expect(plan({ available: -100, scheduledOutflow: 50 })).toMatchObject({
			needed: 50,
			status: "overspent",
		});
		expect(plan({ available: -100 })).toMatchObject({
			needed: 0,
			status: "overspent",
		});
	});
});
