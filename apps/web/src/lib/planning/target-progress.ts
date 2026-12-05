import type {
	CategoryPlan,
	TargetDefinition,
	TargetProgress,
	TargetSpec,
} from "../contracts/budget";
import {
	clampDayToMonth,
	type Day,
	isValidDayOfWeek,
	type Minor,
	type Month,
	monthFromDay,
} from "../contracts/common";
import { weeklyTargetOccurrences } from "./weekly-target";

function contributionProgress(
	baseline: Minor,
	contribution: Minor,
	dueDate: Day | null = null,
): TargetProgress {
	return {
		baseline: Math.max(0, baseline),
		funded: Math.max(0, contribution),
		shortfall: Math.max(0, baseline - contribution),
		dueDate,
	};
}

function monthsRemaining(month: Month, targetMonth: Month): number {
	const years = Number(targetMonth.slice(0, 4)) - Number(month.slice(0, 4));
	const months = Number(targetMonth.slice(5)) - Number(month.slice(5));
	return Math.max(1, years * 12 + months + 1);
}

export function computeTargetProgress({
	target,
	month,
	assigned,
	available,
	activity,
}: {
	target: TargetDefinition;
	month: Month;
	assigned: Minor;
	available: Minor;
	activity: Minor;
}): TargetProgress | null {
	if (target.legacyType !== null) {
		if (target.targetDate !== null) {
			const priorAvailable = Math.max(0, available - assigned - activity);
			const remaining = monthsRemaining(month, monthFromDay(target.targetDate));
			const outstanding = target.amount - priorAvailable;
			const monthlyTarget =
				outstanding <= 0 ? outstanding : Math.ceil(outstanding / remaining);
			return contributionProgress(monthlyTarget, assigned, target.targetDate);
		}
		return target.monthlyContribution !== null
			? contributionProgress(target.monthlyContribution, assigned)
			: contributionProgress(target.amount, available);
	}
	const contribution =
		target.rolloverBehavior === "set_aside"
			? assigned
			: target.rolloverBehavior === "refill_up_to"
				? available + Math.max(0, -activity)
				: target.rolloverBehavior === "have_balance"
					? available
					: null;
	if (contribution === null) return null;

	if (target.cadence === "weekly") {
		const { dayOfWeek, amount } = target;
		if (dayOfWeek === null || !isValidDayOfWeek(dayOfWeek)) return null;
		const occurrences = weeklyTargetOccurrences(month, dayOfWeek);
		const baseline = occurrences.length * amount;
		const covered =
			amount > 0
				? Math.floor(Math.max(0, contribution) / amount)
				: occurrences.length;
		return contributionProgress(
			baseline,
			contribution,
			occurrences[covered] ?? null,
		);
	}
	if (target.cadence !== "monthly") return null;
	const dueDate =
		target.dayOfMonth === null
			? null
			: clampDayToMonth(month, target.dayOfMonth);
	return contributionProgress(target.amount, contribution, dueDate);
}

export function computeCategoryPlan(params: {
	target: TargetSpec | null;
	month: Month;
	assigned: Minor;
	available: Minor;
	activity: Minor;
	scheduledOutflow: Minor;
	scheduledCount: number;
}): CategoryPlan {
	const {
		target,
		month,
		assigned,
		available,
		activity,
		scheduledOutflow,
		scheduledCount,
	} = params;
	const progress = target
		? computeTargetProgress({ target, month, assigned, available, activity })
		: null;
	const hasUpcomingShortfall = available < scheduledOutflow;
	const needed = Math.max(
		progress?.shortfall ?? 0,
		scheduledOutflow - Math.max(0, available),
	);

	let status: CategoryPlan["status"] = "none";
	if (available < 0) status = "overspent";
	else if (hasUpcomingShortfall) status = "upcoming_shortfall";
	else if (needed > 0) status = "underfunded";
	else if (progress || scheduledOutflow > 0) status = "funded";

	return {
		target,
		targetProgress: progress,
		scheduledOutflow,
		scheduledCount,
		funded: progress?.funded ?? 0,
		needed,
		status,
	};
}
