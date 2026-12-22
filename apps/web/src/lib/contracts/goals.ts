import { z } from "zod";
import {
	type Day,
	type GoalKind,
	type GoalStatus,
	isValidDay,
	type Minor,
	type Month,
} from "./common";

/** Maximum allowed expected annual growth rate in basis points (100.00%). */
export const MAX_GOAL_GROWTH_BPS = 10_000;

const goalName = z
	.string()
	.trim()
	.min(1, "Goal name is required")
	.max(120, "Goal name must be 120 characters or fewer");

const goalTargetDate = z
	.string()
	.refine(isValidDay, "Expected YYYY-MM-DD")
	.nullable();

const goalGrowthBps = z
	.int("Expected annual growth must be an integer in basis points")
	.min(0, "Expected annual growth must be nonnegative")
	.max(MAX_GOAL_GROWTH_BPS, "Expected annual growth cannot exceed 100%")
	.nullable();

/** Query for listing **Goals**; archived Goals are included unless `false`. */
export const listGoalsQuery = z.object({
	includeArchived: z.enum(["true", "false"]).optional(),
});

export const createSaveUpGoalInput = z.object({
	kind: z.literal("save_up").default("save_up"),
	name: goalName,
	targetAmount: z
		.int("Target amount must be an integer minor unit")
		.positive("Target amount must be greater than zero"),
	targetDate: goalTargetDate.optional(),
	monthlyPlanned: z
		.int("Monthly Planned must be an integer minor unit")
		.nonnegative("Monthly Planned must be nonnegative")
		.default(0),
	expectedAnnualGrowthBps: goalGrowthBps.optional(),
});
export type CreateSaveUpGoalInput = z.input<typeof createSaveUpGoalInput>;

export const updateGoalInput = z
	.object({
		name: goalName.optional(),
		targetAmount: z
			.int("Target amount must be an integer minor unit")
			.positive("Target amount must be greater than zero")
			.optional(),
		targetDate: goalTargetDate.optional(),
		monthlyPlanned: z
			.int("Monthly Planned must be an integer minor unit")
			.nonnegative("Monthly Planned must be nonnegative")
			.optional(),
		expectedAnnualGrowthBps: goalGrowthBps.optional(),
		isCompleted: z.boolean().optional(),
		isArchived: z.boolean().optional(),
	})
	.refine((data) => Object.values(data).some((value) => value !== undefined), {
		message: "Provide at least one field to update",
	});
export type UpdateGoalInput = z.infer<typeof updateGoalInput>;

export const reorderGoalsInput = z.object({
	goalIds: z.array(z.string().min(1)),
});
export type ReorderGoalsInput = z.infer<typeof reorderGoalsInput>;

/** One point on a 7-point compounding projection curve. */
export interface GoalProjectionPoint {
	monthOffset: number;
	month: Month;
	balance: Minor;
}

/** Compounding projection and status summary for a **Save Up** **Goal**. */
export interface SaveUpGoalProjection {
	/** Net funded balance in minor units (`0` until Fund Allocations & linked entries land). */
	netFunded: Minor;
	/** Outflows linked as **Spend from Goal** in minor units. */
	spendFromGoal: Minor;
	/** Inflows linked as contributions in minor units. */
	contributionsLinked: Minor;
	remainingToTarget: Minor;
	progressPct: number;
	/**
	 * Monthly contributions left until `targetDate`: `1` when it falls in the
	 * current budget month, `0` when it is past, or `null` when undated.
	 */
	monthsRemaining: number | null;
	/** Projected balance at target date (or end of projection horizon when undated). */
	projectedAtTarget: Minor;
	/** Projected month when balance reaches `targetAmount`, or `null` if unreachable. */
	projectedCompletionMonth: Month | null;
	/** Monthly contributions needed to reach `targetAmount`, or `null` if unreachable. */
	projectedCompletionMonths: number | null;
	/** Required monthly contribution to hit `targetAmount` by `targetDate`, or `null` when undated. */
	requiredMonthlyToHitTarget: Minor | null;
	status: GoalStatus;
	/** Always 7 points spanning month 0 through the projection horizon. */
	projectionCurve: GoalProjectionPoint[];
}

export interface GoalDto {
	id: string;
	budgetId: string;
	kind: GoalKind;
	name: string;
	targetAmount: Minor;
	targetDate: Day | null;
	monthlyPlanned: Minor;
	expectedAnnualGrowthBps: number | null;
	sortOrder: number;
	isCompleted: boolean;
	isArchived: boolean;
	projection: SaveUpGoalProjection;
	createdAt: string;
	updatedAt: string;
}

export interface GoalListResponse {
	goals: GoalDto[];
	/** Sum of `monthlyPlanned` across active (non-archived, non-completed) **Goals**. */
	totalPlannedGoals: Minor;
}
