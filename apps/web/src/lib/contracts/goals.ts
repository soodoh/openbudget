import { z } from "zod";
import {
	type AccountType,
	type Day,
	GOAL_LINK_KIND_LABELS,
	type GoalAllocationMode,
	type GoalKind,
	type GoalLinkKind,
	type GoalStatus,
	isInvestmentAccountType,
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

/** The **Budget Account** types that hold money a **Save Up** **Goal** can claim. */
const FUNDING_BUDGET_ACCOUNT_TYPES: readonly AccountType[] = [
	"checking",
	"savings",
	"cash",
];

/**
 * Why an account can't hold a **Fund Allocation**, or null when it can: only
 * open checking, savings, cash and **Investment Accounts** fund Goals.
 */
export function fundingAccountRefusal(account: {
	type: AccountType;
	closed: boolean;
}): string | null {
	if (account.closed) return "Closed accounts can't fund Goals";
	return FUNDING_BUDGET_ACCOUNT_TYPES.includes(account.type) ||
		isInvestmentAccountType(account.type)
		? null
		: "Only checking, savings, cash and investment accounts can fund Goals";
}

/** Why a Goal can't draw from accounts, or null when it can (**Save Up** only). */
export function fundedGoalRefusal(kind: GoalKind): string | null {
	return kind === "save_up"
		? null
		: "Only Save Up Goals can have Fund Allocations";
}

/** A transaction or split line's link to a **Goal**. */
export interface GoalLink {
	goalId: string;
	goalLinkKind: GoalLinkKind;
}

/** Goal link fields as stored, sent or requested: both set, or neither. */
export interface GoalLinkFields {
	goalId?: string | null;
	goalLinkKind?: GoalLinkKind | null;
}

/** What showing or choosing a Goal link needs to know about a Goal. */
export type LinkableGoal = Pick<GoalDto, "id" | "name" | "kind" | "isArchived">;

/** "Spend from Goal: Japan Trip", or just the kind while the Goal is unknown. */
export function goalLinkLabel(
	link: GoalLink,
	goals: readonly LinkableGoal[],
): string {
	const kind = GOAL_LINK_KIND_LABELS[link.goalLinkKind];
	const name = goals.find(({ id }) => id === link.goalId)?.name;
	return name ? `${kind}: ${name}` : kind;
}

/** The link in `fields`, or null when they don't name a Goal. */
export function goalLinkOf(fields: GoalLinkFields): GoalLink | null {
	const { goalId, goalLinkKind } = fields;
	return goalId && goalLinkKind ? { goalId, goalLinkKind } : null;
}

/** Why a line of `amount` can't have a link of this kind, or null when it can. */
export function goalLinkAmountRefusal(
	kind: GoalLinkKind,
	amount: Minor,
): string | null {
	return kind === "spend_from_goal" && amount >= 0
		? "Only outflows can be linked as Spend from Goal"
		: null;
}

/** Why a Goal can't take a link of this kind, or null when it can. */
export function goalLinkGoalRefusal(
	kind: GoalLinkKind,
	goalKind: GoalKind,
): string | null {
	return kind === "spend_from_goal" && goalKind !== "save_up"
		? "Only Save Up Goals can be linked as Spend from Goal"
		: null;
}

/**
 * Whether a line is a **Spend from Goal** purchase, which Forecast **Actual**
 * leaves out. A link whose Goal was deleted no longer counts.
 */
export function isSpendFromGoal(
	line: GoalLinkFields & { amount: Minor },
): boolean {
	return (
		line.amount < 0 &&
		line.goalLinkKind === "spend_from_goal" &&
		line.goalId != null
	);
}

/**
 * Sets one Goal's **Fund Allocation** on one account. A `fixed_amount` of 0
 * removes the allocation; `full_balance` follows the live working balance.
 */
export const setFundAllocationInput = z.discriminatedUnion("allocationMode", [
	z.object({
		allocationMode: z.literal("fixed_amount"),
		allocatedAmount: z
			.int("Allocated amount must be an integer minor unit")
			.nonnegative("Allocated amount must be nonnegative"),
	}),
	z.object({ allocationMode: z.literal("full_balance") }),
]);
export type SetFundAllocationInput = z.infer<typeof setFundAllocationInput>;

/** One Goal's claim on one eligible account. */
export interface GoalFundAllocationDto {
	accountId: string;
	allocationMode: GoalAllocationMode;
	/** What the allocation claims now: the live balance for `full_balance`. */
	amount: Minor;
}

/** One Goal's share of an account in the **Account Allocation Guard**. */
export interface GoalAllocationSlice {
	goalId: string;
	goalName: string;
	allocationMode: GoalAllocationMode;
	amount: Minor;
}

/**
 * How non-archived **Save Up** **Goals** claim one eligible account. An
 * overdrawn account has nothing to allocate, so capacity is never below 0.
 */
export interface AccountAllocationSummary {
	accountId: string;
	accountName: string;
	accountType: AccountType;
	/** Live working balance, which can be negative. */
	accountBalance: Minor;
	allocatedTotal: Minor;
	/** Capacity no Goal claims yet; 0 when over-allocated. */
	unallocated: Minor;
	/** Overflow of `allocatedTotal` past capacity; 0 when it fits. */
	overAllocated: Minor;
	/** Claims in Goal sort order. */
	slices: GoalAllocationSlice[];
}

/** One point on a 7-point compounding projection curve. */
export interface GoalProjectionPoint {
	monthOffset: number;
	month: Month;
	balance: Minor;
}

/** Compounding projection and status summary for a **Save Up** **Goal**. */
export interface SaveUpGoalProjection {
	/** Total of the Goal's **Fund Allocations** in minor units. */
	allocated: Minor;
	/** Total linked as **Spend from Goal** in minor units. */
	spendFromGoal: Minor;
	/** Total linked as **Contribution** in minor units, whichever way it moved. */
	contributionsLinked: Minor;
	/** `allocated + contributionsLinked - spendFromGoal`, never below 0. */
	netFunded: Minor;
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
	/** Claims on currently eligible accounts, in account order. */
	allocations: GoalFundAllocationDto[];
	/** Whether the Goal draws from any over-allocated account. */
	hasOverAllocatedAccount: boolean;
	projection: SaveUpGoalProjection;
	createdAt: string;
	updatedAt: string;
}

export interface GoalListResponse {
	goals: GoalDto[];
	/** Sum of `monthlyPlanned` across active (non-archived, non-completed) **Goals**. */
	totalPlannedGoals: Minor;
	/** Every eligible funding account, in account order. */
	accountAllocations: AccountAllocationSummary[];
}
