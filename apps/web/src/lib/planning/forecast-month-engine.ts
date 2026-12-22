import type {
	BudgetingScope,
	CategoryGroupKind,
	FlexBucket,
	ForecastLayout,
	Minor,
	Month,
} from "@/lib/contracts/common";
import {
	type ForecastMonthRow,
	type ForecastMonthSummary,
	type ForecastRowIdentity,
	forecastPlanTargetKey,
	type PlanningGroupKind,
	type RolloverSettings,
} from "@/lib/contracts/forecast";
import type {
	ForecastActualsQueryResult,
	ForecastMonthActuals,
} from "@/lib/contracts/planning";
import type { PlannedResolver } from "./forecast-plan-series";
import {
	computeRolloverSeries,
	type RolloverAdjustments,
	type RolloverMonth,
	rolloverAdjustmentsByTarget,
	rolloverAppliesIn,
} from "./forecast-rollover";

/** Left to Budget: expected income minus planned expenses and planned Goals. */
export function leftToBudget(
	expectedIncome: Minor,
	plannedExpenses: Minor,
	plannedGoals: Minor,
): Minor {
	return expectedIncome - plannedExpenses - plannedGoals;
}

/** Category Groups in display order. */
export interface ForecastEngineGroup {
	id: string;
	name: string;
	kind: CategoryGroupKind;
	isHidden: boolean;
	/** Only meaningful on expense groups; income groups plan By Category. */
	budgetingScope: BudgetingScope;
	/** The group's own Flex Bucket, used while it is By Group. */
	flexBucket: FlexBucket;
}

/** Categories in display order within their group. */
export interface ForecastEngineCategory {
	id: string;
	groupId: string;
	name: string;
	isHidden: boolean;
	/** Stored for every Category; only meaningful on expense Categories. */
	flexBucket: FlexBucket;
}

/** A target that is a planned row in the active Forecast Layout. */
export interface ForecastRowTarget extends ForecastRowIdentity {
	/** A Category is hidden when it or its Category Group is hidden. */
	isHidden: boolean;
	/** Categories whose Actual rolls up into this row. */
	actualCategoryIds: string[];
	/** A `By Group` row's Categories, whose own settings are suspended. */
	children?: ForecastEngineCategory[];
}

export const FLEX_BUDGET_ROW_NAME = "Flex Budget";

/** Flex Layout shows these buckets as Category rows, in this order. */
const FLEX_LAYOUT_CATEGORY_BUCKETS: readonly FlexBucket[] = [
	"fixed",
	"non_monthly",
];

/**
 * The planned rows of the active layout. Category Layout: every income
 * Category, and each expense Category Group's Categories, or one group row
 * when the group is `By Group` (Group-Level Budgeting), in display order.
 * Flex Layout: income Categories, then Fixed and Non-Monthly expense rows,
 * then one Flex Budget row whose Actual is every Flex-bucket row's. A `By
 * Group` row's Actual is its Categories' total; their own Planned and Flex
 * Buckets are suspended. Credit card payment groups never plan.
 */
export function buildForecastRows(
	layout: ForecastLayout,
	groups: readonly ForecastEngineGroup[],
	categories: readonly ForecastEngineCategory[],
): ForecastRowTarget[] {
	const categoryRows: ForecastRowTarget[] = [];
	for (const group of groups) {
		if (group.kind === "cc_payment") continue;
		const children = categories.filter((cat) => cat.groupId === group.id);
		if (group.kind === "expense" && group.budgetingScope === "by_group") {
			categoryRows.push(groupRowTarget(group, children));
			continue;
		}
		for (const cat of children) {
			categoryRows.push(categoryRowTarget({ ...group, kind: group.kind }, cat));
		}
	}
	if (layout === "category") return categoryRows;

	const inBucket = (bucket: FlexBucket) =>
		categoryRows.filter((row) => row.flexBucket === bucket);
	return [
		...categoryRows.filter((row) => row.groupKind === "income"),
		...FLEX_LAYOUT_CATEGORY_BUCKETS.flatMap(inBucket),
		{
			target: { kind: "flex_budget" },
			name: FLEX_BUDGET_ROW_NAME,
			groupId: null,
			groupName: null,
			groupKind: "expense",
			flexBucket: "flex",
			isHidden: false,
			actualCategoryIds: inBucket("flex").flatMap(
				(row) => row.actualCategoryIds,
			),
		},
	];
}

/**
 * The **Flex Bucket** each expense Category's spending counts in, by Category ID:
 * the bucket of the row it plans in, so a `By Group` group's replaces its
 * Categories' own. Income and Credit Card Payment Categories have none.
 */
export function flexBucketsByCategory(
	groups: readonly ForecastEngineGroup[],
	categories: readonly ForecastEngineCategory[],
): Map<string, FlexBucket> {
	return new Map(
		buildForecastRows("category", groups, categories).flatMap((row) => {
			const { flexBucket } = row;
			if (flexBucket === null) return [];
			return row.actualCategoryIds.map((id) => [id, flexBucket] as const);
		}),
	);
}

/** An expense Category Group as a `By Group` row. */
function groupRowTarget(
	group: ForecastEngineGroup,
	children: ForecastEngineCategory[],
): ForecastRowTarget {
	return {
		target: { kind: "category_group", groupId: group.id },
		name: group.name,
		groupId: group.id,
		groupName: group.name,
		groupKind: "expense",
		flexBucket: group.flexBucket,
		isHidden: group.isHidden,
		actualCategoryIds: children.map((cat) => cat.id),
		children,
	};
}

/** A Category as its own row; income Categories have no Flex Bucket. */
function categoryRowTarget(
	group: ForecastEngineGroup & { kind: PlanningGroupKind },
	cat: ForecastEngineCategory,
): ForecastRowTarget {
	return {
		target: { kind: "category", categoryId: cat.id },
		name: cat.name,
		groupId: group.id,
		groupName: group.name,
		groupKind: group.kind,
		flexBucket: group.kind === "expense" ? cat.flexBucket : null,
		isHidden: group.isHidden || cat.isHidden,
		actualCategoryIds: [cat.id],
	};
}

/**
 * Every target that can hold Rollover, in display order: the rows of the
 * active layout first, then the expense Categories and Category Groups and
 * the Flex Budget that are not rows of it, whose Rollover is kept but
 * suspended (a By Category group, a By Group group's Categories, Flex-bucket
 * Categories and the Flex Budget's counterpart in the other layout).
 */
function rolloverTargets(
	rows: readonly ForecastRowTarget[],
	groups: readonly ForecastEngineGroup[],
	categories: readonly ForecastEngineCategory[],
): ForecastRowTarget[] {
	const rowKeys = new Set(rows.map((row) => forecastPlanTargetKey(row.target)));
	const candidates: ForecastRowTarget[] = [];
	for (const group of groups) {
		if (group.kind !== "expense") continue;
		const children = categories.filter((cat) => cat.groupId === group.id);
		candidates.push(groupRowTarget(group, children));
		for (const cat of children) {
			candidates.push(categoryRowTarget({ ...group, kind: "expense" }, cat));
		}
	}
	const flexBudget = buildForecastRows("flex", groups, categories).at(-1);
	if (flexBudget) candidates.push(flexBudget);
	return [
		...rows,
		...candidates.filter(
			(row) => !rowKeys.has(forecastPlanTargetKey(row.target)),
		),
	];
}

export interface ForecastMonthsInput {
	/** Contiguous months to compute, oldest first. */
	months: readonly Month[];
	layout: ForecastLayout;
	groups: readonly ForecastEngineGroup[];
	categories: readonly ForecastEngineCategory[];
	planned: PlannedResolver;
	/**
	 * Forecast Actual covering `months`, from `rolloverSeriesStart` of the
	 * Rollover settings when there are any.
	 */
	actuals: ForecastActualsQueryResult;
	/** Rollover settings by `forecastPlanTargetKey`, and Moves and Resets. */
	rollover?: {
		settings: ReadonlyMap<string, RolloverSettings>;
		adjustments?: RolloverAdjustments;
	};
	/** Total monthly Planned across active Forecast Mode Goals; defaults to `0`. */
	plannedGoals?: Minor;
}

const EMPTY_MONTH_ACTUALS: Omit<ForecastMonthActuals, "month"> = {
	categories: [],
	uncategorizedIncome: 0,
	uncategorizedExpenses: 0,
	totalIncomeActual: 0,
	totalExpenseActual: 0,
};

/**
 * Per-month Forecast calculation over a month range in one Forecast Layout:
 * rows with Planned, Actual, signed Rollover and Remaining, hidden rows with
 * Planned, Actual, or a Rollover balance, uncategorized activity, and header
 * totals. Left to Budget never reads Rollover. Every Forecast read (month,
 * yearly, carries, Fresh Start balances) goes through this so they agree month
 * for month.
 */
function forecastActualsLookup(actuals: ForecastActualsQueryResult) {
	const actualsByMonth = new Map(
		actuals.months.map((m) => [
			m.month,
			{
				summary: m,
				byCategory: new Map(m.categories.map((c) => [c.categoryId, c.actual])),
			},
		]),
	);
	const categoryActual = (categoryId: string, month: Month): Minor =>
		actualsByMonth.get(month)?.byCategory.get(categoryId) ?? 0;
	return {
		summaryOf: (month: Month) => actualsByMonth.get(month)?.summary,
		categoryActual,
		actualOf: (rowTarget: ForecastRowTarget, month: Month): Minor =>
			rowTarget.actualCategoryIds.reduce(
				(sum, id) => sum + categoryActual(id, month),
				0,
			),
	};
}

/**
 * The Rollover series of each of `targets` that has Rollover settings, keyed
 * by `forecastPlanTargetKey`. Moves apply only between rows of the active
 * layout (`rows`), so a target that is not a row gets its Resets only.
 */
function rolloverSeriesByTarget(
	input: ForecastMonthsInput,
	rows: readonly ForecastRowTarget[],
	targets: readonly ForecastRowTarget[],
	actualOf: (rowTarget: ForecastRowTarget, month: Month) => Minor,
): Map<string, Map<Month, RolloverMonth>> {
	const settingsByTarget =
		input.rollover?.settings ?? new Map<string, RolloverSettings>();
	const adjustmentsByTarget = rolloverAdjustmentsByTarget(
		input.rollover?.adjustments ?? { moves: [], resets: new Map() },
		rolloverAppliesIn(
			new Set(rows.map((row) => forecastPlanTargetKey(row.target))),
			settingsByTarget,
		),
	);
	const result = new Map<string, Map<Month, RolloverMonth>>();
	for (const rowTarget of targets) {
		const key = forecastPlanTargetKey(rowTarget.target);
		const settings = settingsByTarget.get(key);
		if (!settings) continue;
		result.set(
			key,
			computeRolloverSeries({
				months: input.months,
				settings,
				planned: (month) => input.planned(rowTarget.target, month),
				actual: (month) => actualOf(rowTarget, month),
				adjustments: adjustmentsByTarget.get(key),
			}),
		);
	}
	return result;
}

/** A Rollover target that is on, with its Remaining in a month. */
export interface ForecastRolloverBalance {
	target: ForecastRowTarget;
	remaining: Minor;
}

/**
 * Every target whose Rollover is on, with its Remaining in the last of
 * `input.months`, in display order: the active layout's rows (hidden ones
 * included, with or without activity) as the month query computes them, then
 * targets that are not rows of the layout, from their own Rollover series
 * (their Resets apply; Moves only apply between rows).
 */
export function computeRolloverBalances(
	input: ForecastMonthsInput,
): ForecastRolloverBalance[] {
	const month = input.months.at(-1);
	if (month === undefined) return [];
	const rows = buildForecastRows(input.layout, input.groups, input.categories);
	const targets = rolloverTargets(rows, input.groups, input.categories);
	const { actualOf } = forecastActualsLookup(input.actuals);
	const series = rolloverSeriesByTarget(input, rows, targets, actualOf);
	return targets
		.filter(
			(target) =>
				input.rollover?.settings.get(forecastPlanTargetKey(target.target))
					?.enabled,
		)
		.map((target) => ({
			target,
			remaining:
				series.get(forecastPlanTargetKey(target.target))?.get(month)
					?.remaining ??
				input.planned(target.target, month) - actualOf(target, month),
		}));
}

export function computeForecastMonths(
	input: ForecastMonthsInput,
): ForecastMonthSummary[] {
	const rowTargets = buildForecastRows(
		input.layout,
		input.groups,
		input.categories,
	);
	const { summaryOf, categoryActual, actualOf } = forecastActualsLookup(
		input.actuals,
	);
	const rolloverByTarget = rolloverSeriesByTarget(
		input,
		rowTargets,
		rowTargets,
		actualOf,
	);

	return input.months.map((month) => {
		const monthActuals = summaryOf(month) ?? {
			month,
			...EMPTY_MONTH_ACTUALS,
		};

		const rows: ForecastMonthRow[] = [];
		const hiddenActiveCategories: ForecastMonthRow[] = [];
		let expectedIncome: Minor = 0;
		let plannedExpenses: Minor = 0;

		for (const rowTarget of rowTargets) {
			const planned = input.planned(rowTarget.target, month);
			const actual = actualOf(rowTarget, month);
			const rollover = rolloverByTarget
				.get(forecastPlanTargetKey(rowTarget.target))
				?.get(month);
			const rolloverActive = rollover?.active ?? false;
			const hasRolloverBalance =
				rolloverActive &&
				(rollover?.rolloverCarry !== 0 || rollover?.remaining !== 0);
			const active = planned !== 0 || actual !== 0 || hasRolloverBalance;
			if (rowTarget.isHidden && !active) continue;

			const row: ForecastMonthRow = {
				target: rowTarget.target,
				name: rowTarget.name,
				groupId: rowTarget.groupId,
				groupName: rowTarget.groupName,
				groupKind: rowTarget.groupKind,
				flexBucket: rowTarget.flexBucket,
				planned,
				actual,
				rolloverActive,
				rolloverCarry: rollover?.rolloverCarry ?? 0,
				remaining: rollover?.remaining ?? planned - actual,
			};
			if (rowTarget.children) {
				row.children = rowTarget.children.map((cat) => ({
					categoryId: cat.id,
					name: cat.name,
					flexBucket: cat.flexBucket,
					planned: input.planned(
						{ kind: "category", categoryId: cat.id },
						month,
					),
					actual: categoryActual(cat.id, month),
				}));
			}
			(rowTarget.isHidden ? hiddenActiveCategories : rows).push(row);
			if (rowTarget.groupKind === "income") expectedIncome += planned;
			else plannedExpenses += planned;
		}

		const plannedGoals: Minor = input.plannedGoals ?? 0;
		const actualIncome = monthActuals.totalIncomeActual;
		const actualExpenses = monthActuals.totalExpenseActual;
		return {
			month,
			layout: input.layout,
			rows,
			hiddenActiveCategories,
			uncategorized: {
				inflow: monthActuals.uncategorizedIncome,
				outflow: monthActuals.uncategorizedExpenses,
			},
			totals: {
				expectedIncome,
				plannedExpenses,
				plannedGoals,
				leftToBudget: leftToBudget(
					expectedIncome,
					plannedExpenses,
					plannedGoals,
				),
				actualIncome,
				actualExpenses,
				actualCashFlow: actualIncome - actualExpenses,
			},
		};
	});
}
