import { describe, expect, it } from "vitest";
import { listGoalsQuery } from "@/lib/contracts/goals";
import {
	classifyGoalStatus,
	computeSaveUpProjection,
	projectFutureValueMinor,
	solveMonthlyForTargetMinor,
} from "@/lib/planning/goal-projection";

describe("Save Up Goal compounding projection math", () => {
	it("computes linear future value and required monthly contribution at 0% growth", () => {
		expect(projectFutureValueMinor(450_000, 35_000, 11, 0)).toBe(835_000);
		expect(projectFutureValueMinor(0, 50_000, 10, 0)).toBe(500_000);
		expect(solveMonthlyForTargetMinor(0, 100_000, 3, 0)).toBe(33_334);
		expect(solveMonthlyForTargetMinor(500_000, 500_000, 6, 0)).toBe(0);
	});

	it("compounds monthly using basis points matching the validated prototype formula", () => {
		// $14,400 starting + $650/mo for 7 months at 4.20% APR (420 bps):
		// r = 0.0035/mo -> step-by-step rounded integer minor units:
		// m1: round(1440000*1.0035)+65000 = 1445040+65000 = 1510040
		// m2: round(1510040*1.0035)+65000 = 1515325+65000 = 1580325
		// m3: round(1580325*1.0035)+65000 = 1585856+65000 = 1650856
		// m4: round(1650856*1.0035)+65000 = 1656634+65000 = 1721634
		// m5: round(1721634*1.0035)+65000 = 1727660+65000 = 1792660
		// m6: round(1792660*1.0035)+65000 = 1798934+65000 = 1863934
		// m7: round(1863934*1.0035)+65000 = 1870458+65000 = 1935458
		expect(projectFutureValueMinor(1_440_000, 65_000, 7, 420)).toBe(1_935_458);

		const required = solveMonthlyForTargetMinor(1_440_000, 2_000_000, 7, 420);
		expect(
			projectFutureValueMinor(1_440_000, required, 7, 420),
		).toBeGreaterThanOrEqual(2_000_000);
		expect(
			projectFutureValueMinor(1_440_000, required - 1, 7, 420),
		).toBeLessThan(2_000_000);
	});

	it("classifies status as Ahead (>= 105%), On track (97%..105%), and At risk (< 97%)", () => {
		// Target $10,000 in 10 months, starting at $0, 0% growth:
		const ahead = computeSaveUpProjection({
			targetAmount: 1_000_000,
			targetDate: "2027-03-31",
			monthlyPlanned: 105_000, // projects $10,500 = exactly 105%
			expectedAnnualGrowthBps: 0,
			currentMonth: "2026-05",
		});
		expect(ahead.status).toBe("ahead");
		expect(ahead.projectedAtTarget).toBe(1_050_000);
		expect(ahead.monthsRemaining).toBe(10);
		expect(ahead.requiredMonthlyToHitTarget).toBe(100_000);

		const onTrackHigh = computeSaveUpProjection({
			targetAmount: 1_000_000,
			targetDate: "2027-03-31",
			monthlyPlanned: 104_900, // projects $10,490 = 104.9%
			expectedAnnualGrowthBps: 0,
			currentMonth: "2026-05",
		});
		expect(onTrackHigh.status).toBe("on_track");

		const onTrackLow = computeSaveUpProjection({
			targetAmount: 1_000_000,
			targetDate: "2027-03-31",
			monthlyPlanned: 97_000, // projects $9,700 = exactly 97%
			expectedAnnualGrowthBps: 0,
			currentMonth: "2026-05",
		});
		expect(onTrackLow.status).toBe("on_track");

		const atRisk = computeSaveUpProjection({
			targetAmount: 1_000_000,
			targetDate: "2027-03-31",
			monthlyPlanned: 96_900, // projects $9,690 < 97%
			expectedAnnualGrowthBps: 0,
			currentMonth: "2026-05",
		});
		expect(atRisk.status).toBe("at_risk");
	});

	it("produces a 7-point projection curve spanning month 0 through the target month", () => {
		const projection = computeSaveUpProjection({
			targetAmount: 1_200_000,
			targetDate: "2027-05-15",
			monthlyPlanned: 100_000,
			expectedAnnualGrowthBps: null,
			currentMonth: "2026-05",
			allocated: 0,
		});
		expect(projection.projectionCurve).toHaveLength(7);
		expect(projection.projectionCurve[0]).toEqual({
			monthOffset: 0,
			month: "2026-05",
			balance: 0,
		});
		expect(projection.projectionCurve[6]).toEqual({
			monthOffset: 12,
			month: "2027-05",
			balance: 1_200_000,
		});
		expect(projection.projectedCompletionMonth).toBe("2027-05");
		expect(projection.projectedCompletionMonths).toBe(12);
	});

	it("handles null targetDate by computing projected completion month and a 7-point curve", () => {
		const funded = computeSaveUpProjection({
			targetAmount: 500_000,
			targetDate: null,
			monthlyPlanned: 50_000,
			expectedAnnualGrowthBps: 0,
			currentMonth: "2026-05",
			allocated: 0,
		});
		expect(funded.monthsRemaining).toBeNull();
		expect(funded.requiredMonthlyToHitTarget).toBeNull();
		expect(funded.projectedCompletionMonths).toBe(10);
		expect(funded.projectedCompletionMonth).toBe("2027-03");
		expect(funded.projectedAtTarget).toBe(500_000);
		expect(funded.status).toBe("on_track");
		expect(funded.projectionCurve).toHaveLength(7);
		expect(funded.projectionCurve[0].month).toBe("2026-05");
		expect(funded.projectionCurve[6].month).toBe("2027-03");
		expect(funded.projectionCurve[6].balance).toBe(500_000);

		const stalled = computeSaveUpProjection({
			targetAmount: 500_000,
			targetDate: null,
			monthlyPlanned: 0,
			expectedAnnualGrowthBps: 0,
			currentMonth: "2026-05",
			allocated: 0,
		});
		expect(stalled.projectedCompletionMonth).toBeNull();
		expect(stalled.projectedCompletionMonths).toBeNull();
		expect(stalled.status).toBe("at_risk");
		expect(stalled.projectionCurve).toHaveLength(7);
		expect(stalled.projectionCurve[6].monthOffset).toBe(12);
		expect(stalled.projectionCurve[6].balance).toBe(0);
	});

	it("counts this month's contribution when targetDate falls in the current month", () => {
		const input = {
			targetAmount: 50_000,
			targetDate: "2026-12-31",
			monthlyPlanned: 50_000,
			expectedAnnualGrowthBps: 0,
			currentMonth: "2026-12",
			allocated: 0,
		};
		const funded = computeSaveUpProjection(input);
		expect(funded.monthsRemaining).toBe(1);
		expect(funded.projectedAtTarget).toBe(50_000);
		expect(funded.requiredMonthlyToHitTarget).toBe(50_000);
		expect(funded.status).toBe("on_track");
		expect(funded.projectedCompletionMonth).toBe("2026-12");
		expect(funded.projectionCurve).toHaveLength(7);
		expect(funded.projectionCurve[0].balance).toBe(0);
		expect(funded.projectionCurve[6].balance).toBe(50_000);
		// Every point stays labelled with the real target month, never January.
		expect(new Set(funded.projectionCurve.map((pt) => pt.month))).toEqual(
			new Set(["2026-12"]),
		);

		// Half the needed contribution misses the date and completes next month.
		const short = computeSaveUpProjection({ ...input, monthlyPlanned: 25_000 });
		expect(short.projectedAtTarget).toBe(25_000);
		expect(short.status).toBe("at_risk");
		expect(short.projectedCompletionMonth).toBe("2027-01");
	});

	it("keeps undated status independent of how far the last contribution overshoots", () => {
		// $1,000 target: $300/mo ends at $1,200, $500/mo ends at exactly $1,000.
		for (const monthlyPlanned of [30_000, 50_000]) {
			const projection = computeSaveUpProjection({
				targetAmount: 100_000,
				targetDate: null,
				monthlyPlanned,
				expectedAnnualGrowthBps: 0,
				currentMonth: "2026-12",
			});
			expect(projection.status).toBe("on_track");
		}
	});

	it("handles past targetDate gracefully without division by zero", () => {
		const past = computeSaveUpProjection({
			targetAmount: 500_000,
			targetDate: "2026-03-01",
			monthlyPlanned: 50_000,
			expectedAnnualGrowthBps: 400,
			currentMonth: "2026-05",
			allocated: 200_000,
		});
		expect(past.monthsRemaining).toBe(0);
		expect(past.projectedAtTarget).toBe(200_000);
		expect(past.requiredMonthlyToHitTarget).toBe(300_000);
		expect(past.status).toBe("at_risk");
		expect(past.projectionCurve).toHaveLength(7);
		expect(past.remainingToTarget).toBe(300_000);
		expect(past.progressPct).toBe(40);
	});

	it("clamps far-future dates and extreme growth rates to finite safe integers quickly", () => {
		const startedAt = performance.now();
		const extreme = computeSaveUpProjection({
			targetAmount: 10_000_000,
			targetDate: "9999-12-31",
			monthlyPlanned: 50_000,
			expectedAnnualGrowthBps: 10_000, // 100% APR
			currentMonth: "2026-05",
			allocated: 100_000,
		});
		const elapsedMs = performance.now() - startedAt;

		expect(elapsedMs).toBeLessThan(100);
		expect(Number.isSafeInteger(extreme.projectedAtTarget)).toBe(true);
		expect(extreme.projectedAtTarget).toBe(Number.MAX_SAFE_INTEGER);
		expect(Number.isSafeInteger(extreme.requiredMonthlyToHitTarget)).toBe(true);
		expect(extreme.status).toBe("ahead");
		expect(extreme.projectionCurve).toHaveLength(7);
		for (const pt of extreme.projectionCurve) {
			expect(Number.isSafeInteger(pt.balance)).toBe(true);
		}
	});

	it("applies exact 105% and 97% status boundaries for targets that are not multiples of 100", () => {
		// 1051 / 1001 = 104.995% -> not yet Ahead; 1052 / 1001 = 105.09%.
		expect(classifyGoalStatus(1_051, 1_001)).toBe("on_track");
		expect(classifyGoalStatus(1_052, 1_001)).toBe("ahead");
		// Exactly 105% and exactly 97% sit on the inclusive/exclusive edges.
		expect(classifyGoalStatus(105, 100)).toBe("ahead");
		expect(classifyGoalStatus(97, 100)).toBe("on_track");
		expect(classifyGoalStatus(96, 100)).toBe("at_risk");
		// 29 / 30 = 96.67% < 97%.
		expect(classifyGoalStatus(29, 30)).toBe("at_risk");
		expect(classifyGoalStatus(30, 30)).toBe("on_track");
	});

	it("ends the curve at Projected at Target in the real target month for far-future dates", () => {
		const projection = computeSaveUpProjection({
			targetAmount: 1_000_000,
			targetDate: "9999-12-31",
			monthlyPlanned: 1_000,
			expectedAnnualGrowthBps: 400,
			currentMonth: "2026-12",
			allocated: 0,
		});
		const last = projection.projectionCurve.at(-1);
		expect(last?.month).toBe("9999-12");
		expect(last?.monthOffset).toBe(projection.monthsRemaining);
		expect(last?.balance).toBe(projection.projectedAtTarget);
	});

	it("validates the includeArchived list query strictly", () => {
		expect(listGoalsQuery.safeParse({}).success).toBe(true);
		expect(listGoalsQuery.safeParse({ includeArchived: "true" }).success).toBe(
			true,
		);
		expect(listGoalsQuery.safeParse({ includeArchived: "false" }).success).toBe(
			true,
		);
		for (const bad of ["0", "no", ""]) {
			expect(listGoalsQuery.safeParse({ includeArchived: bad }).success).toBe(
				false,
			);
		}
	});
});
