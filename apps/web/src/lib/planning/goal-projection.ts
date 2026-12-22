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
/** Exact month-by-month compounding loop cap (100 years); beyond this uses bounded closed-form math. */
const MAX_LOOP_MONTHS = 1_200;
const MAX_SAFE_BALANCE = Number.MAX_SAFE_INTEGER;

/**
 * Monthly compounding future value in integer minor units (validated prototype
 * formula from `d10fea9`): each month applies `annualRateBps / 10_000 / 12`
 * rounded to the nearest minor unit, then adds `monthlyMinor`. Clamps at
 * `Number.MAX_SAFE_INTEGER` and bounds loop iterations so far-future target
 * dates remain finite and fast.
 */
export function projectFutureValueMinor(
	startingMinor: Minor,
	monthlyMinor: Minor,
	months: number,
	annualRateBps: number,
): Minor {
	let balance = Math.min(MAX_SAFE_BALANCE, Math.max(0, startingMinor));
	if (months <= 0) return balance;
	const contribution = Math.max(0, monthlyMinor);
	const r = Math.max(0, annualRateBps) / 10_000 / 12;

	if (r === 0) {
		const linear = balance + contribution * months;
		return !Number.isFinite(linear) || linear >= MAX_SAFE_BALANCE
			? MAX_SAFE_BALANCE
			: Math.round(linear);
	}

	if (balance === 0 && contribution === 0) return 0;

	const loopMonths = Math.min(months, MAX_LOOP_MONTHS);
	for (let m = 0; m < loopMonths; m++) {
		const next = Math.round(balance * (1 + r)) + contribution;
		if (!Number.isFinite(next) || next >= MAX_SAFE_BALANCE) {
			return MAX_SAFE_BALANCE;
		}
		balance = next;
	}

	const remainingMonths = months - loopMonths;
	if (remainingMonths > 0) {
		const factor = (1 + r) ** remainingMonths;
		if (!Number.isFinite(factor)) return MAX_SAFE_BALANCE;
		const future = balance * factor + contribution * ((factor - 1) / r);
		if (!Number.isFinite(future) || future >= MAX_SAFE_BALANCE) {
			return MAX_SAFE_BALANCE;
		}
		return Math.round(future);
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
		if (!Number.isFinite(next) || next >= targetMinor) return m;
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
	// Exact integer comparisons: projected/target >= 105% and < 97%.
	if (projectedMinor * 100 >= targetMinor * 105) return "ahead";
	if (projectedMinor * 100 < targetMinor * 97) return "at_risk";
	return "on_track";
}

export interface ComputeSaveUpProjectionInput {
	targetAmount: Minor;
	targetDate: Day | null;
	monthlyPlanned: Minor;
	expectedAnnualGrowthBps: number | null;
	currentMonth: Month;
	/** Total of the Goal's Fund Allocations; defaults to `0`. */
	allocated?: Minor;
	spendFromGoal?: Minor;
	contributionsLinked?: Minor;
}

export function computeSaveUpProjection(
	input: ComputeSaveUpProjectionInput,
): SaveUpGoalProjection {
	const allocated = Math.max(0, input.allocated ?? 0);
	const spendFromGoal = Math.max(0, input.spendFromGoal ?? 0);
	const contributionsLinked = Math.max(0, input.contributionsLinked ?? 0);
	const netFunded = Math.max(
		0,
		allocated + contributionsLinked - spendFromGoal,
	);
	const growthBps = Math.max(0, input.expectedAnnualGrowthBps ?? 0);
	const targetAmount = Math.max(0, input.targetAmount);
	const monthlyPlanned = Math.max(0, input.monthlyPlanned);

	const remainingToTarget = Math.max(0, targetAmount - netFunded);
	const progressPct =
		targetAmount > 0
			? Math.min(100, Math.round((netFunded / targetAmount) * 100))
			: 100;

	const targetMonthOffset =
		input.targetDate === null
			? null
			: monthDifference(input.currentMonth, monthFromDay(input.targetDate));
	const targetsCurrentMonth = targetMonthOffset === 0;
	// A target in the current month still has this month's contribution to come
	// (the prototype's one-month minimum horizon); past targets have none left.
	const monthsRemaining =
		targetMonthOffset === null
			? null
			: targetsCurrentMonth
				? 1
				: Math.max(0, targetMonthOffset);

	/** Labels a contribution count; a current-month target's first one lands this month. */
	function monthAfterContributions(count: number): Month {
		return addMonths(
			input.currentMonth,
			targetsCurrentMonth ? Math.max(0, count - 1) : count,
		);
	}

	const projectedCompletionMonths = solveMonthsToTarget(
		netFunded,
		monthlyPlanned,
		targetAmount,
		growthBps,
	);
	const projectedCompletionMonth =
		projectedCompletionMonths === null
			? null
			: monthAfterContributions(projectedCompletionMonths);

	const requiredMonthlyToHitTarget =
		monthsRemaining === null
			? null
			: solveMonthlyForTargetMinor(
					netFunded,
					targetAmount,
					monthsRemaining,
					growthBps,
				);

	// Dated goals use the full horizon so the last curve point is exactly
	// `projectedAtTarget` in the real target month (the future-value math
	// bounds its own loop for far-future dates).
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
			month: monthAfterContributions(monthOffset),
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
		// With no deadline, a reachable Goal meets its target; judging the
		// completion-month balance would reward overshoot from the last contribution.
		status = classifyGoalStatus(
			Math.max(netFunded, targetAmount),
			targetAmount,
		);
	}

	return {
		allocated,
		spendFromGoal,
		contributionsLinked,
		netFunded,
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
