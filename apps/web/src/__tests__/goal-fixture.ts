import type { GoalDto, SaveUpGoalDto } from "@/lib/contracts/goals";

/** `goal`, for tests that only made **Save Up** **Goals**. */
export function asSaveUp(goal: GoalDto): SaveUpGoalDto {
	if (goal.kind !== "save_up") throw new Error("Expected a Save Up Goal");
	return goal;
}
