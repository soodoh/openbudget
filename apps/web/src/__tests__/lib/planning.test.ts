import { describe, expect, it } from "vitest";
import type { ScheduleFrequency, TargetSpec } from "@/lib/contracts";
import {
	advanceScheduledDate,
	expandOccurrencesInMonth,
} from "@/lib/planning/occurrences";
import { computeCategoryPlan } from "@/lib/planning/target-progress";

const advanceCases = [
	["2026-03-08", "daily", null, "2026-03-09"],
	["2026-12-29", "weekly", null, "2027-01-05"],
	["2024-02-18", "biweekly", null, "2024-03-03"],
	["2026-04-29", "custom_days", 3, "2026-05-02"],
	["2026-01-31", "monthly", null, "2026-02-28"],
	["2024-01-31", "monthly", null, "2024-02-29"],
	["2026-03-31", "monthly", null, "2026-04-30"],
	["2026-12-31", "monthly", null, "2027-01-31"],
	["2024-02-29", "yearly", null, "2025-02-28"],
	["2026-10-31", "yearly", null, "2027-10-31"],
	["2026-03-01", "once", null, null],
] satisfies [string, ScheduleFrequency, number | null, string | null][];

describe("advanceScheduledDate", () => {
	it.each(advanceCases)(
		"advances %s with %s (interval %s) to %s",
		(date, frequency, interval, next) => {
			expect(advanceScheduledDate(date, frequency, interval)).toBe(next);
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
		for (const frequency of ["daily", "monthly", "yearly"] as const) {
			expect(advanceScheduledDate("9999-12-31", frequency)).toBeNull();
		}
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

	it("handles monthly and yearly schedules with the same clamping as advanceScheduledDate", () => {
		const monthly = { frequency: "monthly", nextDate: "2026-01-31" } as const;
		const yearly = { frequency: "yearly", nextDate: "2024-02-29" } as const;
		expect(expandOccurrencesInMonth(monthly, "2026-02")).toEqual([
			"2026-02-28",
		]);
		expect(expandOccurrencesInMonth(monthly, "2026-03")).toEqual([
			"2026-03-28",
		]);
		expect(expandOccurrencesInMonth(yearly, "2028-02")).toEqual(["2028-02-28"]);
		expect(expandOccurrencesInMonth(yearly, "2028-03")).toEqual([]);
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

function target(
	type: TargetSpec["type"],
	options?: Partial<Omit<TargetSpec, "type">>,
): TargetSpec {
	return {
		type,
		amount: 1000,
		targetDate: null,
		monthlyContribution: null,
		...options,
	};
}

function plan(params: Partial<Parameters<typeof computeCategoryPlan>[0]> = {}) {
	return computeCategoryPlan({
		target: null,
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
