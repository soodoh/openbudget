import { z } from "zod";
import {
	BUDGETING_SCOPES,
	type BudgetingScope,
	type BudgetMode,
	type CategoryGroupKind,
	type Day,
	FLEX_BUCKETS,
	type FlexBucket,
	FORECAST_LAYOUTS,
	FORECAST_QUICK_FILL_SOURCES,
	type ForecastLayout,
	type ForecastQuickFillSource,
	isValidMonth,
	type Minor,
	type Month,
} from "./common";

/** The Category Group kinds that plan: credit card payment groups never do. */
export type PlanningGroupKind = Exclude<CategoryGroupKind, "cc_payment">;
export const PLANNING_GROUP_KINDS = [
	"income",
	"expense",
] as const satisfies readonly PlanningGroupKind[];

/** A target that can hold a Forecast Mode **Planned** amount. */
export type ForecastPlanTarget =
	| { kind: "category"; categoryId: string }
	| { kind: "category_group"; groupId: string }
	| { kind: "flex_budget" };

const categoryTargetSchema = z.object({
	kind: z.literal("category"),
	categoryId: z.string().min(1),
});
const categoryGroupTargetSchema = z.object({
	kind: z.literal("category_group"),
	groupId: z.string().min(1),
});

export const forecastPlanTargetSchema = z.discriminatedUnion("kind", [
	categoryTargetSchema,
	categoryGroupTargetSchema,
	z.object({ kind: z.literal("flex_budget") }),
]);

/**
 * Stable string identity of a plan target, used as the stored `target_key`
 * and as the map key wherever Planned, Rollover, or Quick-Fill values are
 * looked up per target.
 */
export function forecastPlanTargetKey(target: ForecastPlanTarget): string {
	switch (target.kind) {
		case "category":
			return `category:${target.categoryId}`;
		case "category_group":
			return `category_group:${target.groupId}`;
		case "flex_budget":
			return "flex_budget";
	}
}

/** Whether two plan targets are the same row; a Move Rollover needs two different ones. */
export function isSameForecastPlanTarget(
	a: ForecastPlanTarget,
	b: ForecastPlanTarget,
): boolean {
	return forecastPlanTargetKey(a) === forecastPlanTargetKey(b);
}

/**
 * Whether a Category Group of `kind` can be a plan target (Planned, Rollover,
 * Move and Reset Rollover, Group-Level Budgeting): only expense groups. Also
 * the Category rule for Flex Bucket and Rollover in `requireForecastCategory`.
 */
export function isForecastExpenseGroup(kind: CategoryGroupKind): boolean {
	return kind === "expense";
}

/** Whether a Category in a Category Group of `kind` has a Flex Bucket. */
export function takesFlexBucket(
	mode: BudgetMode,
	kind: CategoryGroupKind,
): boolean {
	return mode === "forecast" && isForecastExpenseGroup(kind);
}

/**
 * Whether a Category in a Category Group of `kind` can hold a Planned amount:
 * income and expense Categories can, Credit Card Payment Categories never do.
 */
export function canHoldForecastPlanned(
	kind: CategoryGroupKind,
): kind is PlanningGroupKind {
	return kind !== "cc_payment";
}

const forecastMonth = z.string().refine(isValidMonth, "Expected YYYY-MM");

export const forecastMonthParams = z.object({ month: forecastMonth });

/**
 * A Planned edit for any plan target. Without `applyToFuture` only `month`
 * changes; with it, `amount` becomes the effective value from `month` onward
 * and replaces every later custom value. The preview endpoint takes the same
 * body.
 */
export const setForecastPlannedInput = z.object({
	target: forecastPlanTargetSchema,
	month: forecastMonth,
	amount: z.int().nonnegative(),
	applyToFuture: z.boolean().optional(),
});
export type SetForecastPlannedInput = z.infer<typeof setForecastPlannedInput>;

/**
 * A later custom value an "Apply to future months" edit replaces: a single
 * month override (`onward: false`), or a later effective-from value listed
 * once by its start month (`onward: true`, for example `2026-09` onward).
 */
export interface ForecastOverwrittenMonth {
	month: Month;
	onward: boolean;
}

export interface ForecastOverwrittenMonths {
	count: number;
	months: ForecastOverwrittenMonth[];
}

export interface ForecastPlannedPreview {
	overwrittenMonths: ForecastOverwrittenMonths;
}

export interface ForecastPlannedResult extends ForecastPlannedPreview {
	target: ForecastPlanTarget;
	month: Month;
	planned: Minor;
	applyToFuture: boolean;
}

/**
 * Quick-Fill: proposes each row's Planned for `month` from `source` and, on
 * apply, saves them together. With `target`, fills that one planned row;
 * without it, every planned row of the active Forecast Layout. The preview
 * endpoint takes the same body.
 */
export const forecastQuickFillInput = z.object({
	month: forecastMonth,
	source: z.enum(FORECAST_QUICK_FILL_SOURCES),
	target: forecastPlanTargetSchema.optional(),
	applyToFuture: z.boolean().optional(),
});
export type ForecastQuickFillInput = z.infer<typeof forecastQuickFillInput>;

/** One row of a Quick-Fill: its Planned before and after the fill. */
export interface ForecastQuickFillRow {
	target: ForecastPlanTarget;
	name: string;
	currentPlanned: Minor;
	planned: Minor;
	/** What "Apply to future months" replaces for this row (empty without it). */
	overwrittenMonths: ForecastOverwrittenMonths;
}

/** The proposed values (preview) or the saved values (apply) of a Quick-Fill. */
export interface ForecastQuickFillResult {
	month: Month;
	source: ForecastQuickFillSource;
	applyToFuture: boolean;
	rows: ForecastQuickFillRow[];
}

/** Switches the **Forecast Layout** in place; no data changes. */
export const setForecastLayoutInput = z.object({
	layout: z.enum(FORECAST_LAYOUTS),
});
export type SetForecastLayoutInput = z.infer<typeof setForecastLayoutInput>;

export interface ForecastLayoutResult {
	layout: ForecastLayout;
	/**
	 * Set when this switch was the budget's first entry into Flex Layout and
	 * Flex-bucket Categories had Planned amounts: the Flex Budget was seeded
	 * with their total from `month` onward.
	 */
	seededFlexBudget: { month: Month; amount: Minor } | null;
}

/**
 * What can hold a **Flex Bucket**: an expense Category, or an expense Category
 * Group whose own bucket applies while it is `By Group`.
 */
export type FlexBucketTarget = Exclude<
	ForecastPlanTarget,
	{ kind: "flex_budget" }
>;

/** `forecastPlanTargetSchema` without the Flex Budget. */
export const flexBucketTargetSchema = z.discriminatedUnion("kind", [
	categoryTargetSchema,
	categoryGroupTargetSchema,
]);

/** Moves an expense Category or Category Group into a **Flex Bucket**. */
export const setFlexBucketInput = z.object({
	target: flexBucketTargetSchema,
	bucket: z.enum(FLEX_BUCKETS),
});
export type SetFlexBucketInput = z.infer<typeof setFlexBucketInput>;

export interface FlexBucketResult {
	target: FlexBucketTarget;
	bucket: FlexBucket;
}

/**
 * An earlier, closed period of a target's **Rollover**: from `startMonth`
 * (carrying in the signed `startBalance`) until `endMonth`, exclusive.
 */
export interface RolloverPeriod {
	startMonth: Month;
	startBalance: Minor;
	endMonth: Month;
}

/**
 * A target's **Rollover** settings. The current period applies from
 * `startMonth` (carrying in the signed `startBalance`) until
 * `disabledFromMonth`, exclusive; `enabled` is whether it is on now.
 * Disabling keeps `startMonth` so earlier months keep their Remaining.
 * `earlierPeriods` (oldest first, all before `startMonth`) are the periods a
 * re-enable kept, so their months keep their Remaining too; months between
 * periods carry nothing.
 */
export interface RolloverSettings {
	enabled: boolean;
	startMonth: Month | null;
	startBalance: Minor;
	disabledFromMonth: Month | null;
	earlierPeriods: RolloverPeriod[];
}

/** A stored **Rollover**, keyed like the schema's columns. */
export interface RolloverColumns {
	rolloverEnabled: boolean;
	rolloverConfigured: boolean;
	rolloverStartMonth: Month | null;
	rolloverStartBalance: Minor;
	rolloverDisabledFromMonth: Month | null;
	rolloverEarlierPeriods: RolloverPeriod[];
}

/**
 * What a row stores when opt-in **Rollover** was never configured: the
 * schema's column defaults (`rolloverColumns()` in `db/schema.ts`; keep the two
 * in sync), and all a Zero-Based Budget ever holds.
 */
export const ROLLOVER_NOT_CONFIGURED: Readonly<RolloverColumns> = {
	rolloverEnabled: false,
	rolloverConfigured: false,
	rolloverStartMonth: null,
	rolloverStartBalance: 0,
	rolloverDisabledFromMonth: null,
	rolloverEarlierPeriods: [],
};

/** The **Flex Bucket** and **Budgeting Scope** a row stores when neither was set. */
export const FLEX_BUCKET_NOT_CONFIGURED: FlexBucket = "flex";
export const BUDGETING_SCOPE_NOT_CONFIGURED: BudgetingScope = "by_category";

function isRolloverNotConfigured(rollover: RolloverColumns): boolean {
	return (
		rollover.rolloverEnabled === ROLLOVER_NOT_CONFIGURED.rolloverEnabled &&
		rollover.rolloverConfigured ===
			ROLLOVER_NOT_CONFIGURED.rolloverConfigured &&
		rollover.rolloverStartMonth ===
			ROLLOVER_NOT_CONFIGURED.rolloverStartMonth &&
		rollover.rolloverStartBalance ===
			ROLLOVER_NOT_CONFIGURED.rolloverStartBalance &&
		rollover.rolloverDisabledFromMonth ===
			ROLLOVER_NOT_CONFIGURED.rolloverDisabledFromMonth &&
		rollover.rolloverEarlierPeriods.length === 0
	);
}

/**
 * Why a row can't hold a **Flex Bucket** other than the default in a `mode`
 * Budget, or null when it can. Only Forecast Budgets use Flex Buckets; a
 * Zero-Based row always stores the default.
 */
export function flexBucketModeRefusal(
	mode: BudgetMode,
	bucket: FlexBucket,
): string | null {
	return mode === "zero_based" && bucket !== FLEX_BUCKET_NOT_CONFIGURED
		? "Flex Buckets are only allowed in Forecast Mode"
		: null;
}

/**
 * Why a `mode` Budget can't hold this **Forecast Layout**, or null. Only
 * Forecast Budgets can set one (`ForecastSettingsService.setLayout` is gated
 * to Forecast Mode); a Zero-Based Budget always stores the default, `flex`.
 * Migration Import's blocking preview error; no service writes it in Zero-Based.
 */
export function forecastLayoutModeRefusal(
	mode: BudgetMode,
	layout: ForecastLayout,
): string | null {
	return mode === "zero_based" && layout !== "flex"
		? "Category Layout is only allowed in Forecast Mode"
		: null;
}

/**
 * Why a `mode` Budget can't have its Flex Layout initialized, or null. A
 * Zero-Based Budget always stores `false`; only `setLayout`, which is gated to
 * Forecast Mode, sets it. Migration Import's blocking preview error.
 */
export function flexLayoutInitializedModeRefusal(
	mode: BudgetMode,
	flexLayoutInitialized: boolean,
): string | null {
	return mode === "zero_based" && flexLayoutInitialized
		? "An initialized Flex Layout is only allowed in Forecast Mode"
		: null;
}

/** Why a group can't use `scope` in a `mode` Budget (`By Group` is Forecast only), or null. */
export function budgetingScopeModeRefusal(
	mode: BudgetMode,
	scope: BudgetingScope,
): string | null {
	return mode === "zero_based" && scope !== BUDGETING_SCOPE_NOT_CONFIGURED
		? "Group-Level Budgeting (By Group) is only allowed in Forecast Mode"
		: null;
}

/**
 * Why a row can't hold this opt-in, signed **Rollover** in a `mode` Budget
 * (Forecast only; Zero-Based has its own mandatory envelope Rollover), or null.
 */
export function rolloverModeRefusal(
	mode: BudgetMode,
	rollover: RolloverColumns,
): string | null {
	return mode === "zero_based" && !isRolloverNotConfigured(rollover)
		? "Opt-in Rollover is only allowed in Forecast Mode"
		: null;
}

/**
 * Turns **Rollover** on from `startMonth` with an optional signed starting
 * balance (default 0), or off from `disabledFromMonth` (default: the current
 * month in the budget's timezone). Neither changes earlier months:
 * re-enabling starts a new period at `startMonth`, and months between a
 * disable and the re-enable carry nothing.
 */
export const setRolloverInput = z.discriminatedUnion("enabled", [
	z.object({
		target: forecastPlanTargetSchema,
		enabled: z.literal(true),
		startMonth: forecastMonth,
		startBalance: z.int().optional(),
	}),
	z.object({
		target: forecastPlanTargetSchema,
		enabled: z.literal(false),
		disabledFromMonth: forecastMonth.optional(),
	}),
]);
export type SetRolloverInput = z.infer<typeof setRolloverInput>;

export interface RolloverResult {
	target: ForecastPlanTarget;
	settings: RolloverSettings;
}

/**
 * Move Rollover: moves a signed `amount` in `month` from one **Rollover**
 * target's Remaining to another's. Both targets need Rollover active in that
 * month. Moves in the same month accumulate. A stored Move applies only while
 * both targets are rows of the active Forecast Layout with Rollover active in
 * `month`; otherwise neither side does, so it never creates or loses money.
 */
export const moveRolloverInput = z.object({
	from: forecastPlanTargetSchema,
	to: forecastPlanTargetSchema,
	month: forecastMonth,
	amount: z
		.int()
		.refine((amount) => amount !== 0, "Expected a non-zero amount"),
});
export type MoveRolloverInput = z.infer<typeof moveRolloverInput>;
export type MoveRolloverResult = MoveRolloverInput;

/**
 * Reset Rollover: from `month`, the target's prior **Rollover** is the signed
 * `balance` (0 to clear it) whatever the previous month left. Rollover must
 * be active in that month. A new Reset in the same month replaces the old one.
 */
export const resetRolloverInput = z.object({
	target: forecastPlanTargetSchema,
	month: forecastMonth,
	balance: z.int(),
});
export type ResetRolloverInput = z.infer<typeof resetRolloverInput>;
export type ResetRolloverResult = ResetRolloverInput;

/**
 * Switches an expense Category Group between `By Category` and `By Group`
 * (**Group-Level Budgeting**). Never changes the group's or its Categories'
 * Planned amounts or Flex Buckets.
 */
export const setBudgetingScopeInput = z.object({
	groupId: z.string().min(1),
	scope: z.enum(BUDGETING_SCOPES),
});
export type SetBudgetingScopeInput = z.infer<typeof setBudgetingScopeInput>;
export type BudgetingScopeResult = SetBudgetingScopeInput;

/**
 * A Zero-Based expense Category's suggested **Flex Bucket** for a Fresh Start
 * into Forecast Mode, keyed by the source Category.
 */
export interface FlexBucketSuggestion {
	categoryId: string;
	name: string;
	groupName: string;
	suggestedBucket: FlexBucket;
}

/**
 * The member's Flex Bucket choices for a Zero-Based → Forecast Fresh Start,
 * keyed by source Category id. Categories left out get their suggestion.
 */
export const freshStartFlexBucketsSchema = z.record(
	z.string().min(1),
	z.enum(FLEX_BUCKETS),
);

/**
 * A source target whose **Rollover** a Forecast → Forecast Fresh Start
 * carries over, with its current balance: its Remaining in the month before
 * the Fresh Start month, in the source budget's active Forecast Layout.
 */
export interface FreshStartRolloverBalance {
	target: ForecastPlanTarget;
	name: string;
	/** The target's Category Group; the Flex Budget has none. */
	groupName: string | null;
	currentBalance: Minor;
}

/**
 * The member's signed starting Rollover balances for a Forecast → Forecast
 * Fresh Start, keyed by the source target's `forecastPlanTargetKey`. Targets
 * left out start at 0.
 */
export const freshStartRolloverBalancesSchema = z.record(
	z.string().min(1),
	z.int(),
);

/**
 * Which planned row of the active Forecast Layout a month row, a calendar row,
 * or an engine row target is.
 */
export interface ForecastRowIdentity {
	target: ForecastPlanTarget;
	name: string;
	/** The row's Category Group; the Flex Budget row has none. */
	groupId: string | null;
	groupName: string | null;
	groupKind: PlanningGroupKind;
	/**
	 * The expense row's **Flex Bucket** (`flex` for the Flex Budget row); null
	 * for income rows.
	 */
	flexBucket: FlexBucket | null;
}

/**
 * A Category under a `By Group` row. Its own Planned and Flex Bucket are
 * suspended while the group is `By Group`: shown for information, never
 * counted in totals.
 */
export interface ForecastGroupChild {
	categoryId: string;
	name: string;
	flexBucket: FlexBucket;
	planned: Minor;
	actual: Minor;
}

/** One planned row of the Forecast month grid. */
export interface ForecastMonthRow extends ForecastRowIdentity {
	planned: Minor;
	actual: Minor;
	/** The row's **Rollover** applies this month. */
	rolloverActive: boolean;
	/** Signed balance carried in from last month; 0 without Rollover. */
	rolloverCarry: Minor;
	/** `rolloverCarry + Planned − Actual`. */
	remaining: Minor;
	/**
	 * Only on `By Group` rows: the group's Categories in display order, so
	 * the row can expand to show them.
	 */
	children?: ForecastGroupChild[];
}

export interface ForecastMonthTotals {
	expectedIncome: Minor;
	plannedExpenses: Minor;
	/** Reserved for Goals; always 0 until Goals exist. */
	plannedGoals: Minor;
	/** `Expected Income − Planned Expenses − Planned Goals`. */
	leftToBudget: Minor;
	actualIncome: Minor;
	actualExpenses: Minor;
	/** `Actual Income − Actual Expenses`. */
	actualCashFlow: Minor;
}

export interface ForecastMonthSummary {
	month: Month;
	layout: ForecastLayout;
	/**
	 * Category Layout: income and expense Category rows, with one
	 * `category_group` row in place of a `By Group` group's Categories. Flex
	 * Layout: income rows, Fixed then Non-Monthly expense rows, then one Flex
	 * Budget row whose Actual is the total of the Flex-bucket rows.
	 */
	rows: ForecastMonthRow[];
	/**
	 * Hidden rows (Categories, `By Group` groups) with non-zero Planned or
	 * Actual, or an active Rollover balance: counted in totals, kept out of
	 * `rows`.
	 */
	hiddenActiveCategories: ForecastMonthRow[];
	/** Uncategorized Budget Account activity; `outflow` is positive. */
	uncategorized: { inflow: Minor; outflow: Minor };
	totals: ForecastMonthTotals;
}

/** The year of a Yearly **Budget Calendar** query, as `YYYY`. */
export const forecastCalendarParams = z.object({
	year: z
		.string()
		.regex(/^(?!0000)\d{4}$/, "Expected YYYY")
		.transform(Number),
});

/**
 * One month of a Budget Calendar row: the values that row has in the month
 * query for that month.
 */
export interface ForecastCalendarCell {
	month: Month;
	planned: Minor;
	actual: Minor;
	/** The row's **Rollover** applies this month. */
	rolloverActive: boolean;
	/** Signed balance carried in from last month; 0 without Rollover. */
	rolloverCarry: Minor;
	/** `rolloverCarry + Planned − Actual`. */
	remaining: Minor;
	/** Only on `By Group` rows: the month query row's `children`. */
	children?: ForecastGroupChild[];
}

/** One planned row of the Yearly Budget Calendar across its 12 months. */
export interface ForecastCalendarRow extends ForecastRowIdentity {
	/**
	 * One cell per calendar month, January first. A hidden row's cell is null
	 * in a month whose month query leaves it out (no Planned, no Actual, and no
	 * Rollover balance); visible rows have every cell.
	 */
	months: (ForecastCalendarCell | null)[];
	/**
	 * Actual of the months before the current month plus Planned of the
	 * current and later months.
	 */
	annualProjectedActual: Minor;
	/** Planned summed over the 12 months. */
	annualFullYearPlanned: Minor;
}

/** One month's header summaries in the Yearly Budget Calendar. */
export interface ForecastCalendarMonth {
	month: Month;
	/** Uncategorized Budget Account activity; `outflow` is positive. */
	uncategorized: { inflow: Minor; outflow: Minor };
	totals: ForecastMonthTotals;
}

/**
 * The Yearly **Budget Calendar**: `YYYY-01` through `YYYY-12` of the Forecast
 * in the active **Forecast Layout**, each month computed exactly as the month
 * query computes it.
 */
export interface ForecastYearlyCalendar {
	year: number;
	layout: ForecastLayout;
	/**
	 * The current month in the budget's timezone. Earlier months count Actual
	 * in `annualProjectedActual`; it and later months count Planned.
	 */
	currentMonth: Month;
	months: ForecastCalendarMonth[];
	/** The planned rows of the active layout, in the month query's order. */
	rows: ForecastCalendarRow[];
	/**
	 * Hidden Categories the month query lists in `hiddenActiveCategories` for
	 * at least one month of the year.
	 */
	hiddenActiveCategories: ForecastCalendarRow[];
}

export const forecastStructureParams = z.object({
	month: forecastMonth.optional(),
});

export interface ForecastStructureCategory {
	id: string;
	groupId: string;
	name: string;
	isHidden: boolean;
	flexBucket: FlexBucket;
}

export interface ForecastStructureGroup {
	id: string;
	name: string;
	kind: PlanningGroupKind;
	isHidden: boolean;
	budgetingScope: BudgetingScope;
	flexBucket: FlexBucket;
	categories: ForecastStructureCategory[];
}

export interface ForecastStructure {
	currency: string;
	timezone: string;
	/** Current calendar day (`YYYY-MM-DD`) in the budget's timezone. */
	today: Day;
	groups: ForecastStructureGroup[];
	/**
	 * Saved Rollover settings keyed by `forecastPlanTargetKey(target)` for every
	 * target whose Rollover was configured or defaulted on.
	 */
	rolloverSettings: Record<string, RolloverSettings>;
	/**
	 * Present when `month` is queried: visible Flex-bucket expense rows
	 * (`category` or `By Group` `category_group`, with `children` on `By Group`
	 * rows) rolled into the lump-sum Flex Budget for `month`, in Category Layout
	 * display order.
	 */
	flexRows?: ForecastMonthRow[];
	/**
	 * Present when `month` is queried: hidden Flex-bucket expense rows with
	 * non-zero Actual in `month`, whose Actual rolls into Flex Budget.
	 */
	hiddenFlexRows?: ForecastMonthRow[];
}
