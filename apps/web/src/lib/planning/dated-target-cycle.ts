import type { TargetDefinition } from "../contracts/budget";
import {
	addMonths,
	clampDayToMonth,
	type Day,
	type Month,
	monthFromDay,
} from "../contracts/common";

export interface DatedTargetCycle {
	startMonth: Month;
	dueDate: Day;
	nextResetDate: Day | null;
	monthsRemaining: number;
}

function monthDifference(from: Month, to: Month): number {
	return (
		(Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
		Number(to.slice(5)) -
		Number(from.slice(5))
	);
}

export function resetAfterDueMonth(dueMonth: Month): Day | null {
	return dueMonth === "9999-12" ? null : `${addMonths(dueMonth, 1)}-01`;
}

export function isNativeDatedTarget(target: TargetDefinition): boolean {
	return (
		target.legacyType === null &&
		target.rolloverBehavior !== "cc_payoff_by_date" &&
		(target.cadence === "yearly" || target.cadence === "custom")
	);
}

export function resolveDatedTargetCycle(
	target: TargetDefinition,
	month: Month,
): DatedTargetCycle | null {
	const { cadence, startMonth, targetDate, intervalUnit, intervalCount } =
		target;
	if (
		!isNativeDatedTarget(target) ||
		!targetDate ||
		!startMonth ||
		month < startMonth
	)
		return null;

	const firstDueMonth = monthFromDay(targetDate);
	const interval =
		cadence === "yearly"
			? 12
			: (intervalCount ?? 0) * (intervalUnit === "years" ? 12 : 1);
	const offset = monthDifference(firstDueMonth, month);
	if (offset <= 0) {
		return {
			startMonth,
			dueDate: targetDate,
			nextResetDate: interval > 0 ? resetAfterDueMonth(firstDueMonth) : null,
			monthsRemaining: 1 - offset,
		};
	}
	if (interval === 0) return null;
	const monthsToDue = Math.ceil(offset / interval) * interval;
	if (monthsToDue > monthDifference(firstDueMonth, "9999-12")) return null;

	const dueMonth = addMonths(firstDueMonth, monthsToDue);
	return {
		startMonth: addMonths(dueMonth, 1 - interval),
		dueDate: clampDayToMonth(dueMonth, Number(targetDate.slice(8))),
		nextResetDate: resetAfterDueMonth(dueMonth),
		monthsRemaining: monthDifference(month, dueMonth) + 1,
	};
}
