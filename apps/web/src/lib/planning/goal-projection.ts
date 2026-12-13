import {
	addMonths,
	type Day,
	type GoalStatus,
	type Minor,
	type Month,
	monthFromDay,
} from "@/lib/contracts/common";
import type {
	GoalProjectionPoint,
	SaveUpGoalProjection,
} from "@/lib/contracts/goals";

const PROJECTION_CURVE_POINTS = 7;
const DEFAULT_UNDATED_HORIZON_MONTHS = 12;
const MAX_COMPLETION_MONTHS = 600;

/**
 * Monthly compounding future value in integer minor units (validated prototype
 * formula from `d10fea9`): each month applies `annualRateBps / 10_000 / 12`
 * rounded to the nearest minor unit, then adds `monthlyMinor`.
 */
export function projectFutureValueMinor(
	startingMinor: Minor,
	monthlyMinor: Minor,
	months: number,
	annualRateBps: number,
): Minor {
	const r = Math.max(0, annualRateBps) / 10_000 / 12;
	let balance = Math.max(0, startingMinor);
	for (let m = 0; m < months; m++) {
		balance = Math.round(balance * (1 + r)) + monthlyMinor;
	}
	return balance;
}

/**
 * Smallest nonnegative integer monthly contribution (minor units) that reaches
 * at least `targetMinor` in `months` months under monthly compounding.
 */
export function solveMonthlyForTargetMinor(
	startingMinor: Minor,
	targetMinor: Minor,
	months: number,
	annualRateBps: number,
): Minor {
	const start = Math.max(0, startingMinor);
	if (months <= 0) return Math.max(0, targetMinor - start);
	if (projectFutureValueMinor(start, 0, months, annualRateBps) >= targetMinor) {
		return 0;
	}
	let lo = 0;
	let hi = Math.max(targetMinor - start, 1);
	while (lo < hi) {
		const mid = Math.floor((lo + hi) / 2);
		if (
			projectFutureValueMinor(start, mid, months, annualRateBps) >= targetMinor
		) {
			hi = mid;
		} else {
			lo = mid + 1;
		}
	}
	return hi;
}

/**
 * Number of months needed for `startingMinor` plus `monthlyMinor` compounding
 * at `annualRateBps` to reach `targetMinor`, or `null` if unreachable within
 * `MAX_COMPLETION_MONTHS`.
 */
export function solveMonthsToTarget(
	startingMinor: Minor,
	monthlyMinor: Minor,
	targetMinor: Minor,
	annualRateBps: number,
): number | null {
	let balance = Math.max(0, startingMinor);
	if (balance >= targetMinor) return 0;
	const rate = Math.max(0, annualRateBps) / 10_000 / 12;
	if (monthlyMinor <= 0 && (balance <= 0 || rate <= 0)) return null;
	for (let m = 1; m <= MAX_COMPLETION_MONTHS; m++) {
		const next = Math.round(balance * (1 + rate)) + monthlyMinor;
		if (next >= targetMinor) return m;
		if (next <= balance) return null;
		balance = next;
	}
	return null;
}

function monthDifference(fromMonth: Month, toMonth: Month): number {
	return (
		(Number(toMonth.slice(0, 4)) - Number(fromMonth.slice(0, 4))) * 12 +
		(Number(toMonth.slice(5)) - Number(fromMonth.slice(5)))
	);
}

/**
 * Classifies a Save Up Goal projection using the validated prototype thresholds:
 * Ahead (`projected >= 105%`), At risk (`projected < 97%`), otherwise On track.
 */
export function classifyGoalStatus(
	projectedMinor: Minor,
	targetMinor: Minor,
): GoalStatus {
	if (targetMinor <= 0) return "on_track";
	if (projectedMinor >= Math.round(targetMinor * 1.05)) return "ahead";
	if (projectedMinor < Math.round(targetMinor * 0.97)) return "at_risk";
	return "on_track";
}

export interface ComputeSaveUpProjectionInput {
	targetAmount: Minor;
	targetDate: Day | null;
	monthlyPlanned: Minor;
	expectedAnnualGrowthBps: number | null;
	currentMonth: Month;
	/** Funded balance in minor units; defaults to `0` before Fund Allocations land. */
	netFunded?: Minor;
	spendFromGoal?: Minor;
	contributionsLinked?: Minor;
}

export function computeSaveUpProjection(
	input: ComputeSaveUpProjectionInput,
): SaveUpGoalProjection {
	const netFunded = Math.max(0, input.netFunded ?? 0);
	const spendFromGoal = Math.max(0, input.spendFromGoal ?? 0);
	const contributionsLinked = Math.max(0, input.contributionsLinked ?? 0);
	const growthBps = Math.max(0, input.expectedAnnualGrowthBps ?? 0);
	const targetAmount = Math.max(0, input.targetAmount);
	const monthlyPlanned = Math.max(0, input.monthlyPlanned);

	const remainingToTarget = Math.max(0, targetAmount - netFunded);
	const progressPct =
		targetAmount > 0
			? Math.min(100, Math.round((netFunded / targetAmount) * 100))
			: 100;

	const projectedCompletionMonths = solveMonthsToTarget(
		netFunded,
		monthlyPlanned,
		targetAmount,
		growthBps,
	);
	const projectedCompletionMonth =
		projectedCompletionMonths === null
			? null
			: addMonths(input.currentMonth, projectedCompletionMonths);

	const monthsRemaining =
		input.targetDate === null
			? null
			: Math.max(
					0,
					monthDifference(input.currentMonth, monthFromDay(input.targetDate)),
				);

	const requiredMonthlyToHitTarget =
		monthsRemaining === null
			? null
			: solveMonthlyForTargetMinor(
					netFunded,
					targetAmount,
					monthsRemaining,
					growthBps,
				);

	const curveHorizon =
		monthsRemaining !== null
			? monthsRemaining
			: projectedCompletionMonths !== null && projectedCompletionMonths > 0
				? projectedCompletionMonths
				: DEFAULT_UNDATED_HORIZON_MONTHS;

	const projectionCurve: GoalProjectionPoint[] = [];
	for (let i = 0; i < PROJECTION_CURVE_POINTS; i++) {
		const monthOffset = Math.round(
			(curveHorizon * i) / (PROJECTION_CURVE_POINTS - 1),
		);
		projectionCurve.push({
			monthOffset,
			month: addMonths(input.currentMonth, monthOffset),
			balance: projectFutureValueMinor(
				netFunded,
				monthlyPlanned,
				monthOffset,
				growthBps,
			),
		});
	}

	const projectedAtTarget =
		monthsRemaining !== null
			? projectFutureValueMinor(
					netFunded,
					monthlyPlanned,
					monthsRemaining,
					growthBps,
				)
			: (projectionCurve.at(-1)?.balance ?? netFunded);

	let status: GoalStatus;
	if (monthsRemaining !== null) {
		status = classifyGoalStatus(projectedAtTarget, targetAmount);
	} else if (projectedCompletionMonths === null) {
		status = "at_risk";
	} else {
		status = classifyGoalStatus(
			Math.max(netFunded, projectedAtTarget),
			targetAmount,
		);
	}

	return {
		netFunded,
		spendFromGoal,
		contributionsLinked,
		remainingToTarget,
		progressPct,
		monthsRemaining,
		projectedAtTarget,
		projectedCompletionMonth,
		projectedCompletionMonths,
		requiredMonthlyToHitTarget,
		status,
		projectionCurve,
	};
}
