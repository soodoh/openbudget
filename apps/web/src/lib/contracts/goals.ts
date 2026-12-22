import { z } from "zod";
import {
	type AccountType,
	type Day,
	GOAL_LIABILITY_TRACKING_PATHS,
	GOAL_LINK_KIND_LABELS,
	type GoalAllocationMode,
	type GoalKind,
	type GoalLiabilityTrackingPath,
	type GoalLinkKind,
	type GoalStatus,
	isInvestmentAccountType,
	isValidDay,
	type Minor,
	type Month,
} from "./common";

/** Maximum allowed expected annual growth rate in basis points (100.00%). */
export const MAX_GOAL_GROWTH_BPS = 10_000;

/** Maximum allowed liability APR in basis points (100.00%). */
export const MAX_LIABILITY_APR_BPS = 10_000;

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

const PROVIDE_A_FIELD = {
	message: "Provide at least one field to update",
};

export const updateSaveUpGoalInput = z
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
	.refine(hasAnyField, PROVIDE_A_FIELD);
export type UpdateSaveUpGoalInput = z.infer<typeof updateSaveUpGoalInput>;

function hasAnyField(data: object): boolean {
	return Object.values(data).some((value) => value !== undefined);
}

const paymentAmount = z
	.int("Payments must be integer minor units")
	.nonnegative("Payments must be nonnegative");

/**
 * One liability a **Pay Down** **Goal** links to. The terms are used only while
 * the account has no **Loan Account** profile. Leaving a field out keeps what
 * an existing link has.
 */
const liabilityLinkInput = z.object({
	accountId: z.string().min(1),
	/** The expense **Category** that also pays this liability, if any. */
	expenseCategoryId: z.string().min(1).nullable().optional(),
	aprBasisPoints: z
		.int("APR must be an integer in basis points")
		.min(0, "APR must be nonnegative")
		.max(MAX_LIABILITY_APR_BPS, "APR cannot exceed 100%")
		.nullable()
		.optional(),
	minimumPayment: paymentAmount.nullable().optional(),
	/** Escrow and fees included in `minimumPayment`. */
	monthlyEscrowFees: paymentAmount.nullable().optional(),
});
export type LiabilityLinkInput = z.infer<typeof liabilityLinkInput>;

const liabilityLinks = z
	.array(liabilityLinkInput)
	.min(1, "Link at least one liability account")
	.refine(
		(links) =>
			new Set(links.map(({ accountId }) => accountId)).size === links.length,
		{ message: "Each liability account can be linked once" },
	);

const payDownMonthlyPlanned = z
	.int("Monthly Planned must be an integer minor unit")
	.nonnegative("Monthly Planned must be nonnegative");

export const createPayDownGoalInput = z.strictObject({
	kind: z.literal("pay_down"),
	name: goalName,
	/** Defaults to the linked liabilities' combined minimum payments. */
	monthlyPlanned: payDownMonthlyPlanned.optional(),
	liabilities: liabilityLinks,
});
export type CreatePayDownGoalInput = z.input<typeof createPayDownGoalInput>;

/** `liabilities`, when given, replaces the Goal's linked accounts. */
export const updatePayDownGoalInput = z
	.strictObject({
		name: goalName.optional(),
		monthlyPlanned: payDownMonthlyPlanned.optional(),
		liabilities: liabilityLinks.optional(),
		isCompleted: z.boolean().optional(),
		isArchived: z.boolean().optional(),
	})
	.refine(hasAnyField, PROVIDE_A_FIELD);
export type UpdatePayDownGoalInput = z.infer<typeof updatePayDownGoalInput>;

export type CreateGoalInput = CreateSaveUpGoalInput | CreatePayDownGoalInput;
export type UpdateGoalInput = UpdateSaveUpGoalInput | UpdatePayDownGoalInput;

/** Moves one liability between the three ways its payments can be planned. */
export const setLiabilityTrackingInput = z.object({
	trackingPath: z.enum(GOAL_LIABILITY_TRACKING_PATHS),
	/** Left out, the link keeps the expense **Category** it has. */
	expenseCategoryId: z.string().min(1).nullable().optional(),
});
export type SetLiabilityTrackingInput = z.infer<
	typeof setLiabilityTrackingInput
>;

/** The two **Double-Count Guard** resolutions (ADR-0005). */
export const DOUBLE_COUNT_RESOLUTIONS = [
	"use_pay_down_goal",
	"keep_expense_category",
] as const;
export const resolveDoubleCountInput = z.object({
	resolution: z.enum(DOUBLE_COUNT_RESOLUTIONS),
});
export type ResolveDoubleCountInput = z.infer<typeof resolveDoubleCountInput>;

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

/**
 * Whether `type` is a **Loan Account** subtype. Takes any string, because the
 * `loan_*` types only join `ACCOUNT_TYPES` with Loan Accounts (#51).
 */
function isLoanAccountType(type: string): boolean {
	return type.startsWith("loan_");
}

/**
 * Why a **Pay Down** **Goal** can't track an account, or null when it can: only
 * open credit card **Budget Accounts**, `other_liability` **Tracking Accounts**
 * and **Loan Accounts** are liabilities it pays down.
 */
export function liabilityAccountRefusal(account: {
	type: string;
	onBudget: boolean;
	closed: boolean;
}): string | null {
	if (account.closed) return "Closed accounts can't be paid down";
	return (account.type === "credit_card" && account.onBudget) ||
		account.type === "other_liability" ||
		isLoanAccountType(account.type)
		? null
		: "Only credit cards, other liabilities and Loan Accounts can be paid down";
}

/** Why a Goal can't track liabilities, or null when it can (**Pay Down** only). */
export function liabilityGoalRefusal(kind: GoalKind): string | null {
	return kind === "pay_down" ? null : "Only Pay Down Goals track liabilities";
}

/** Why these terms can't describe a liability, or null when they can. */
export function liabilityTermsRefusal(terms: LiabilityTerms): string | null {
	return terms.monthlyEscrowFees > terms.minimumPayment
		? "Escrow and fees are part of the minimum payment, so they can't exceed it"
		: null;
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
	goals: readonly Pick<LinkableGoal, "id" | "name">[],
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

/** What a liability costs each month, however those terms are stored. */
export interface LiabilityTerms {
	aprBasisPoints: number;
	/** Everything due each month, `monthlyEscrowFees` included. */
	minimumPayment: Minor;
	/** The part of the payment that never reduces the debt. */
	monthlyEscrowFees: Minor;
}

/** Payoff estimate for the liabilities a **Pay Down** **Goal** tracks. */
export interface PayDownProjection {
	combinedDebtBalance: Minor;
	/** The least `monthlyPlanned` can be while the Goal is active. */
	combinedMinimumPayment: Minor;
	/** 0 when nothing is owed, or null when the debt isn't paid off in 50 years. */
	payoffMonths: number | null;
	/** Null when nothing is owed, or the debt isn't paid off in 50 years. */
	payoffMonth: Month | null;
	/** Null when the debt isn't paid off in 50 years. */
	totalInterest: Minor | null;
	/** Whether the payment never gets the debt below what is owed today. */
	negativeAmortization: boolean;
}

/** One liability account linked to a **Pay Down** **Goal**. */
export interface GoalLiabilityDto extends LiabilityTerms {
	accountId: string;
	accountName: string;
	accountType: AccountType;
	/** What is owed now; 0 when the account is in credit. */
	debtBalance: Minor;
	trackingPath: GoalLiabilityTrackingPath;
	expenseCategoryId: string | null;
	expenseCategoryName: string | null;
	/** Whether the terms come from a **Loan Account** profile, not this Goal. */
	hasLoanProfile: boolean;
	/** Why the account stopped counting (such as being closed), or null. */
	ineligibleReason: string | null;
}

/** Whether a liability's payments count in its **Pay Down** **Goal**. */
export function isTrackedByGoal(
	liability: Pick<GoalLiabilityDto, "trackingPath" | "ineligibleReason">,
): boolean {
	return (
		liability.trackingPath === "pay_down_goal" &&
		liability.ineligibleReason === null
	);
}

/** An open account a **Pay Down** **Goal** can link to. */
export interface LiabilityAccountDto {
	accountId: string;
	accountName: string;
	accountType: AccountType;
	debtBalance: Minor;
	/** The **Loan Account** profile's terms, or null when the Goal supplies them. */
	loanTerms: LiabilityTerms | null;
}

/**
 * A liability counted twice in **Left to Budget** this month: through an active
 * **Pay Down** **Goal**, and through expense **Categories** that pay it too.
 */
export interface DoubleCountConflict {
	goalId: string;
	goalName: string;
	accountId: string;
	accountName: string;
	/** The current budget month, which the **Planned** amounts are for. */
	month: Month;
	/** The linked expense **Category** first, then by **Planned**, largest first. */
	categories: {
		categoryId: string;
		categoryName: string;
		planned: Minor;
	}[];
}

interface GoalDtoBase {
	id: string;
	budgetId: string;
	name: string;
	monthlyPlanned: Minor;
	sortOrder: number;
	isCompleted: boolean;
	isArchived: boolean;
	createdAt: string;
	updatedAt: string;
}

export interface SaveUpGoalDto extends GoalDtoBase {
	kind: "save_up";
	targetAmount: Minor;
	targetDate: Day | null;
	expectedAnnualGrowthBps: number | null;
	/** Claims on currently eligible accounts, in account order. */
	allocations: GoalFundAllocationDto[];
	/** Whether the Goal draws from any over-allocated account. */
	hasOverAllocatedAccount: boolean;
	projection: SaveUpGoalProjection;
}

export interface PayDownGoalDto extends GoalDtoBase {
	kind: "pay_down";
	/** Every linked account, in account order, whichever way it is tracked. */
	liabilities: GoalLiabilityDto[];
	/** Whether the **Double-Count Guard** flags any of its liabilities. */
	hasDoubleCountConflict: boolean;
	projection: PayDownProjection;
}

export type GoalDto = SaveUpGoalDto | PayDownGoalDto;

export interface GoalListResponse {
	goals: GoalDto[];
	/** Sum of `monthlyPlanned` across active (non-archived, non-completed) **Goals**. */
	totalPlannedGoals: Minor;
	/** Every eligible funding account, in account order. */
	accountAllocations: AccountAllocationSummary[];
	/** Every account a **Pay Down** **Goal** can link to, in account order. */
	liabilityAccounts: LiabilityAccountDto[];
	/** What the **Double-Count Guard** flags, in Goal then account order. */
	doubleCountConflicts: DoubleCountConflict[];
}
