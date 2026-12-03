import type { CategoryPlan, TargetSpec } from "../contracts/budget";
import { type Minor, type Month, monthFromDay } from "../contracts/common";

function contributionProgress(goal: Minor, contribution: Minor) {
	return {
		funded: Math.max(0, contribution),
		needed: Math.max(0, goal - contribution),
	};
}

function monthsRemaining(month: Month, targetMonth: Month): number {
	const years = Number(targetMonth.slice(0, 4)) - Number(month.slice(0, 4));
	const months = Number(targetMonth.slice(5)) - Number(month.slice(5));
	return Math.max(1, years * 12 + months + 1);
}

function targetProgress(
	target: TargetSpec,
	month: Month,
	assigned: Minor,
	available: Minor,
	activity: Minor,
) {
	switch (target.type) {
		case "monthly_funding":
			return contributionProgress(target.amount, assigned);
		case "refill_up_to":
			return contributionProgress(
				target.amount,
				available + Math.max(0, -activity),
			);
		case "balance":
			return contributionProgress(target.amount, available);
		case "balance_by_date":
		case "debt_payoff": {
			if (target.targetDate !== null) {
				const priorAvailable = Math.max(0, available - assigned - activity);
				const remaining = monthsRemaining(
					month,
					monthFromDay(target.targetDate),
				);
				const monthlyTarget =
					priorAvailable >= target.amount
						? target.amount - priorAvailable
						: Math.ceil((target.amount - priorAvailable) / remaining);
				return contributionProgress(monthlyTarget, assigned);
			}
			return target.monthlyContribution !== null
				? contributionProgress(target.monthlyContribution, assigned)
				: contributionProgress(target.amount, available);
		}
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
		? targetProgress(target, month, assigned, available, activity)
		: { funded: 0, needed: 0 };
	const hasUpcomingShortfall = available < scheduledOutflow;
	const needed = hasUpcomingShortfall
		? Math.max(progress.needed, scheduledOutflow - Math.max(0, available))
		: progress.needed;

	let status: CategoryPlan["status"] = "none";
	if (available < 0) status = "overspent";
	else if (hasUpcomingShortfall) status = "upcoming_shortfall";
	else if (needed > 0) status = "underfunded";
	else if (target || scheduledOutflow > 0) status = "funded";

	return {
		target,
		scheduledOutflow,
		scheduledCount,
		funded: progress.funded,
		needed,
		status,
	};
}
