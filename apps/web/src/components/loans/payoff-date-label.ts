import { formatGoalMonth } from "@/components/goals/goal-projection-chart";
import type { PayoffTotals } from "@/lib/planning/loan-planner";

/** When a loan that still owes something is paid off, in words. */
export function payoffDateLabel({
	payoffMonth,
	negativeAmortization,
}: PayoffTotals): string {
	if (payoffMonth) return formatGoalMonth(payoffMonth);
	return negativeAmortization ? "No payoff date" : "More than 50 years";
}
