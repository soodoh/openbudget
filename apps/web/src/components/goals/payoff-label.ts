import type { PayDownGoalDto, PayDownProjection } from "@/lib/contracts/goals";
import { isTrackedByGoal } from "@/lib/contracts/goals";
import { formatGoalMonth } from "./goal-projection-chart";

/** When a **Pay Down** **Goal** gets its liabilities paid off, in a few words. */
export function payoffLabel(
	goal: Pick<PayDownGoalDto, "liabilities">,
	projection: PayDownProjection,
): string {
	if (!goal.liabilities.some(isTrackedByGoal)) return "Nothing to pay down";
	if (projection.payoffMonths === 0) return "Paid off";
	if (projection.payoffMonth) {
		return `Payoff ${formatGoalMonth(projection.payoffMonth)}`;
	}
	return projection.negativeAmortization
		? "No payoff date"
		: "Payoff 50+ years";
}
