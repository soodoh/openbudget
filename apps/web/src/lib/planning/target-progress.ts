import type {
	CardPaymentPlan,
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
import {
	type DatedTargetCycle,
	isNativeDatedTarget,
} from "./dated-target-cycle";
import { weeklyTargetOccurrences } from "./weekly-target";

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

export function cardPaymentGap(debt: Minor, available: Minor): Minor {
	return debt > 0 ? Math.max(0, debt - available) : 0;
}

export function computeTargetProgress({
	target,
	month,
	assigned,
	available,
	activity,
	cardPayment,
	datedFunding,
}: {
	target: TargetDefinition;
	month: Month;
	assigned: Minor;
	available: Minor;
	activity: Minor;
	cardPayment?: Pick<CardPaymentPlan, "debt">;
	datedFunding?: DatedTargetFunding;
}): TargetProgress | null {
	if (target.rolloverBehavior === "cc_payoff_by_date") {
		if (!cardPayment || !target.targetDate) return null;
		const remaining = monthsRemaining(month, monthFromDay(target.targetDate));
		const beforeAssigned = cardPaymentGap(
			cardPayment.debt,
			available - assigned,
		);
		const gap = cardPaymentGap(cardPayment.debt, available);
		const progress = contributionProgress(
			Math.ceil(beforeAssigned / remaining),
			assigned,
			target.targetDate,
		);
		return { ...progress, shortfall: Math.min(progress.shortfall, gap) };
	}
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
		if (!datedFunding) return null;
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
	cardPayment?: CardPaymentPlan;
	targetSnoozed: boolean;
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
		cardPayment,
		targetSnoozed,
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
				cardPayment,
				datedFunding,
			})
		: null;
	if (cardPayment) {
		const payoffProgress =
			target?.rolloverBehavior === "cc_payoff_by_date" ? progress : null;
		const uncoveredCreditOverspending = Math.max(
			0,
			cardPayment.creditOverspent - Math.max(0, assigned),
		);
		const needed = Math.min(
			cardPaymentGap(cardPayment.debt, available),
			Math.max(payoffProgress?.shortfall ?? 0, uncoveredCreditOverspending),
		);
		return {
			target,
			cardPayment,
			targetProgress: progress,
			targetSnoozed: false,
			scheduledOutflow,
			scheduledCount,
			funded: progress?.funded ?? 0,
			needed,
			status:
				needed > 0
					? "underfunded"
					: available < 0
						? "overspent"
						: payoffProgress
							? "funded"
							: "none",
		};
	}
	const hasUpcomingShortfall = available < scheduledOutflow;
	const needed = Math.max(
		targetSnoozed ? 0 : (progress?.shortfall ?? 0),
		scheduledOutflow - Math.max(0, available),
	);

	let status: CategoryPlan["status"] = "none";
	if (available < 0) status = "overspent";
	else if (hasUpcomingShortfall) status = "upcoming_shortfall";
	else if (needed > 0) status = "underfunded";
	else if ((!targetSnoozed && progress) || scheduledOutflow > 0)
		status = "funded";

	return {
		target:
			target && isNativeDatedTarget(target)
				? {
						...target,
						nextResetDate: datedFunding?.cycle.nextResetDate ?? null,
					}
				: target,
		targetProgress: progress,
		targetSnoozed,
		scheduledOutflow,
		scheduledCount,
		funded: progress?.funded ?? 0,
		needed,
		status,
	};
}
