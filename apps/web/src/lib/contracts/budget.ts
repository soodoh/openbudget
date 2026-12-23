import { z } from "zod";
import {
	AVATAR_MODES,
	type AvatarMode,
	type BudgetMode,
	type BudgetRole,
	type CategoryGroupKind,
	type CategoryPlanStatus,
	type Day,
	type FlexBucket,
	type ForecastLayout,
	type LegacyDatedTargetType,
	type Minor,
	type Month,
	type TargetCadence,
	type TargetIntervalUnit,
	type TargetRolloverBehavior,
	type TargetType,
} from "./common";

/**
 * Why a `mode` Budget can't hold a **Reference Monthly Income**, or null when
 * it can. Only Zero-Based Budgets have one. The one rule behind both
 * `BudgetService.update`'s 422 and Migration Import's blocking preview error.
 */
export function referenceMonthlyIncomeModeRefusal(
	mode: BudgetMode,
): string | null {
	return mode === "zero_based"
		? null
		: "Reference Monthly Income is only available in Zero-Based Mode";
}

export interface TargetDefinition {
	cadence: TargetCadence;
	rolloverBehavior: TargetRolloverBehavior;
	amount: Minor;
	dayOfWeek: number | null;
	dayOfMonth: number | null;
	intervalCount: number | null;
	intervalUnit: TargetIntervalUnit | null;
	targetDate: Day | null;
	startMonth: Month | null;
	/** First reset on a saved definition, or the viewed cycle’s reset on a grid projection. */
	nextResetDate: Day | null;
	legacyType: LegacyDatedTargetType | null;
	monthlyContribution: Minor | null;
}

export interface TargetSpec extends TargetDefinition {
	/** Compatibility projection for v0.2.0 Target consumers. */
	type: TargetType | null;
}

export interface TargetProgress {
	/** Requirement before this month’s funding, independent of Scheduled Transactions. */
	baseline: Minor;
	funded: Minor;
	/** Amount still needed for the Target alone. */
	shortfall: Minor;
	/** For Weekly Targets, the first unfunded occurrence in the viewed month. */
	dueDate: Day | null;
}

export interface CardPaymentPlan {
	/** Unpaid card balance in the viewed month; a positive card balance is not debt. */
	debt: Minor;
	/** Unfunded credit charges on this card, net of refunds, in the viewed month. */
	creditOverspent: Minor;
}

export interface CategoryPlan {
	target: TargetSpec | null;
	cardPayment?: CardPaymentPlan;
	/** Progress before applying this month's Target Snooze. */
	targetProgress: TargetProgress | null;
	targetSnoozed: boolean;
	scheduledOutflow: Minor;
	scheduledCount: number;
	funded: Minor;
	/** Funding need after applying Target Snooze; negative Available is tracked separately. */
	needed: Minor;
	status: CategoryPlanStatus;
}

export interface GridCategory {
	id: string;
	name: string;
	sortOrder: number;
	isHidden: boolean;
	assigned: Minor;
	activity: Minor;
	available: Minor;
	/** Category balance carried into the viewed month. */
	rollover: Minor;
	notes: string | null;
	linkedAccountId: string | null;
	cashOverspent: Minor;
	creditOverspent: Minor;
	plan: CategoryPlan;
}

export interface GridGroup {
	id: string;
	name: string;
	kind: CategoryGroupKind;
	sortOrder: number;
	isHidden: boolean;
	assigned: Minor;
	activity: Minor;
	available: Minor;
	categories: GridCategory[];
}

export interface ReadyToAssignBreakdown {
	inflows: Minor;
	leftoverFromPriorMonth: Minor;
	assignedThisMonth: Minor;
	assignedInFuture: Minor;
	priorCashOverspent: Minor;
	stealingFromFuture: Minor;
}

export interface MonthSummary {
	leftoverFromLastMonth: Minor;
	totalAssigned: Minor;
	totalActivity: Minor;
	totalAvailable: Minor;
	totalUnderfunded: Minor;
}

export interface TargetsSummary {
	currentMonthTotal: Minor;
	snoozedCount: number;
	snoozedSubtotal: Minor;
	nextMonthTotal: Minor | null;
	referenceMonthlyIncome: Minor | null;
	incomeDelta: Minor | null;
}

export interface GridData {
	readyToAssign: Minor;
	readyToAssignBreakdown: ReadyToAssignBreakdown;
	summary: MonthSummary;
	targetsSummary: TargetsSummary | null;
	currency: string;
	month: Month;
	groups: GridGroup[];
}

export interface AssignmentChange {
	categoryId: string;
	before: Minor;
	after: Minor;
}

export interface AssignmentBatchInput {
	month: Month;
	changes: AssignmentChange[];
}

// A null endpoint represents Ready to Assign.
export interface MoveMoneyInput {
	month: Month;
	amount: Minor;
	fromCategoryId: string | null;
	toCategoryId: string | null;
}

export type BudgetTemplateId = "blank" | "standard";

/** What a Member Avatar needs to draw: no email, just the member's look. */
export interface MemberAvatarDto {
	userId: string;
	name: string;
	avatarMode: AvatarMode;
	avatarEmoji: string | null;
	hasAvatarImage: boolean;
}

/** The longest avatar emoji (a family or flag sequence), in code points. */
export const AVATAR_EMOJI_MAX_CODE_POINTS = 16;

export const avatarAppearanceInput = z.object({
	mode: z.enum(AVATAR_MODES, {
		error: "Choose initials, an emoji, or an image",
	}),
	/** Required when `mode` is `emoji`. */
	emoji: z
		.string()
		.refine((value) => [...value].length <= AVATAR_EMOJI_MAX_CODE_POINTS, {
			error: "Choose a single emoji",
		})
		.nullable()
		.optional(),
});
export type AvatarAppearanceInput = z.infer<typeof avatarAppearanceInput>;

export interface BudgetSummary extends Partial<BudgetCollaborationSettings> {
	id: string;
	name: string;
	currency: string;
	mode: BudgetMode;
	timezone: string;
	role: BudgetRole;
	/** Every member, for the switcher's avatar stack (always sent by the list API). */
	members?: MemberAvatarDto[];
}

/** Per-Budget Review Queue auto-flag preferences and attribution chrome. */
export interface BudgetCollaborationSettings {
	/** Show Member Attribution chrome even on a single-member Budget. */
	showAttributionOnSolo: boolean;
	autoFlagImported: boolean;
	autoFlagScheduled: boolean;
	autoFlagUncategorized: boolean;
	autoAssignReviewerFromAttribution: boolean;
}

export interface BudgetDetails
	extends Omit<BudgetSummary, "role">,
		Partial<BudgetCollaborationSettings> {
	referenceMonthlyIncome: Minor | null;
	/** Meaningful only in Forecast Mode. */
	forecastLayout: ForecastLayout;
}

export interface UpdateBudgetInput
	extends Partial<BudgetCollaborationSettings> {
	name?: string;
	currency?: string;
	timezone?: string;
	referenceMonthlyIncome?: Minor | null;
}

/** A Fresh Start review step shown after its details, before confirming. */
export type FreshStartReviewStepId =
	"flex-buckets" | "rollover-balances" | "investment-accounts";

export interface FreshStartInput {
	name: string;
	month: Month;
	mode?: BudgetMode;
	/**
	 * Fresh Start carries over the source Budget's members, their roles and the
	 * open accounts' **Member Attribution**. Set this to start every account as
	 * Shared instead; Transaction Rules that named a member's attribution are
	 * then turned off with a warning.
	 */
	resetMemberAttribution?: boolean;
	/**
	 * Zero-Based → Forecast only: the chosen **Flex Bucket** per source expense
	 * Category id. Categories left out get their suggested bucket.
	 */
	flexBuckets?: Partial<Record<string, FlexBucket>>;
	/**
	 * Forecast → Forecast only: the signed starting **Rollover** balance per
	 * source target, keyed by `forecastPlanTargetKey`. Targets left out start
	 * at 0.
	 */
	rolloverStartingBalances?: Partial<Record<string, Minor>>;
	/**
	 * Move each **Bank Connection** and its account links to the copied
	 * accounts, so only the new Budget syncs. Off by default: the copies start
	 * unlinked and the source Budget keeps syncing.
	 */
	moveBankConnections?: boolean;
}

/** What the Review Queue header, tabs and navigation badge show. */
export interface ReviewQueueSummary {
	/** Every row that needs review. */
	total: number;
	/** Assigned to the asking member. */
	assignedToMe: number;
	/** Anyone: no Reviewer assigned. */
	anyone: number;
	/** Rows assigned to each other member, most first. */
	byReviewer: { userId: string; count: number }[];
	/** The YNAB-style batch groupings; a row can sit in more than one. */
	groups: {
		uncategorized: number;
		matchedImports: number;
		transfers: number;
	};
}
