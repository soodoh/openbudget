import type {
	CategoryPlan,
	TargetDefinition,
	TargetProgress,
	TargetSpec,
} from "../contracts/budget";
import {
	clampDayToMonth,
	type Day,
	type Minor,
	type Month,
	monthFromDay,
} from "../contracts/common";
import {
	type DatedTargetCycle,
	isNativeDatedTarget,
} from "./dated-target-cycle";

export interface DatedTargetFunding {
	cycle: DatedTargetCycle;
	assignedBeforeMonth: Minor;
	availableAtCycleStart: Minor;
	availableAtMonthStart: Minor;
}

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
	datedFunding,
}: {
	target: TargetDefinition;
	month: Month;
	assigned: Minor;
	available: Minor;
	activity: Minor;
	datedFunding?: DatedTargetFunding;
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
	if (isNativeDatedTarget(target)) {
		if (!datedFunding || target.rolloverBehavior === "cc_payoff_by_date")
			return null;
		const {
			cycle,
			assignedBeforeMonth,
			availableAtCycleStart,
			availableAtMonthStart,
		} = datedFunding;
		const existingFunding =
			target.rolloverBehavior === "have_balance"
				? availableAtMonthStart
				: assignedBeforeMonth +
					(target.rolloverBehavior === "refill_up_to"
						? availableAtCycleStart
						: 0);
		const outstanding = target.amount - existingFunding;
		return contributionProgress(
			outstanding > 0
				? Math.ceil(outstanding / cycle.monthsRemaining)
				: outstanding,
			target.rolloverBehavior === "have_balance"
				? available - availableAtMonthStart
				: assigned,
			cycle.dueDate,
		);
	}
	if (target.cadence !== "monthly") return null;
	const dueDate =
		target.dayOfMonth === null
			? null
			: clampDayToMonth(month, target.dayOfMonth);
	switch (target.rolloverBehavior) {
		case "set_aside":
			return contributionProgress(target.amount, assigned, dueDate);
		case "refill_up_to":
			return contributionProgress(
				target.amount,
				available + Math.max(0, -activity),
				dueDate,
			);
		case "have_balance":
			return contributionProgress(target.amount, available, dueDate);
		case "cc_payoff_by_date":
			return null;
	}
}

export function computeCategoryPlan(params: {
	target: TargetSpec | null;
	month: Month;
	assigned: Minor;
	available: Minor;
	activity: Minor;
	scheduledOutflow: Minor;
	scheduledCount: number;
	datedFunding?: DatedTargetFunding;
}): CategoryPlan {
	const {
		target,
		month,
		assigned,
		available,
		activity,
		scheduledOutflow,
		scheduledCount,
		datedFunding,
	} = params;
	const progress = target
		? computeTargetProgress({
				target,
				month,
				assigned,
				available,
				activity,
				datedFunding,
			})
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
		target:
			target && isNativeDatedTarget(target)
				? {
						...target,
						nextResetDate: datedFunding?.cycle.nextResetDate ?? null,
					}
				: target,
		targetProgress: progress,
		scheduledOutflow,
		scheduledCount,
		funded: progress?.funded ?? 0,
		needed,
		status,
	};
}
