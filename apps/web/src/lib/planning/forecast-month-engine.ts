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
		const groupKind = group.kind;
		const children = categories.filter((cat) => cat.groupId === group.id);
		if (groupKind === "expense" && group.budgetingScope === "by_group") {
			categoryRows.push({
				target: { kind: "category_group", groupId: group.id },
				name: group.name,
				groupId: group.id,
				groupName: group.name,
				groupKind,
				flexBucket: group.flexBucket,
				isHidden: group.isHidden,
				actualCategoryIds: children.map((cat) => cat.id),
				children,
			});
			continue;
		}
		for (const cat of children) {
			categoryRows.push({
				target: { kind: "category", categoryId: cat.id },
				name: cat.name,
				groupId: group.id,
				groupName: group.name,
				groupKind,
				flexBucket: groupKind === "expense" ? cat.flexBucket : null,
				isHidden: group.isHidden || cat.isHidden,
				actualCategoryIds: [cat.id],
			});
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
export function computeForecastMonths(
	input: ForecastMonthsInput,
): ForecastMonthSummary[] {
	const rowTargets = buildForecastRows(
		input.layout,
		input.groups,
		input.categories,
	);
	const actualsByMonth = new Map(
		input.actuals.months.map((m) => [
			m.month,
			{
				summary: m,
				byCategory: new Map(m.categories.map((c) => [c.categoryId, c.actual])),
			},
		]),
	);
	const categoryActual = (categoryId: string, month: Month): Minor =>
		actualsByMonth.get(month)?.byCategory.get(categoryId) ?? 0;
	const actualOf = (rowTarget: ForecastRowTarget, month: Month): Minor =>
		rowTarget.actualCategoryIds.reduce(
			(sum, id) => sum + categoryActual(id, month),
			0,
		);
	const rolloverSettings =
		input.rollover?.settings ?? new Map<string, RolloverSettings>();
	const adjustmentsByTarget = rolloverAdjustmentsByTarget(
		input.rollover?.adjustments ?? { moves: [], resets: new Map() },
		rolloverAppliesIn(
			new Set(rowTargets.map((row) => forecastPlanTargetKey(row.target))),
			rolloverSettings,
		),
	);
	const rolloverByTarget = new Map<string, Map<Month, RolloverMonth>>();
	for (const rowTarget of rowTargets) {
		const key = forecastPlanTargetKey(rowTarget.target);
		const settings = rolloverSettings.get(key);
		if (!settings) continue;
		rolloverByTarget.set(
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

	return input.months.map((month) => {
		const monthActuals = actualsByMonth.get(month)?.summary ?? {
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

		const plannedGoals: Minor = 0;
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
				leftToBudget: expectedIncome - plannedExpenses - plannedGoals,
				actualIncome,
				actualExpenses,
				actualCashFlow: actualIncome - actualExpenses,
			},
		};
	});
}
