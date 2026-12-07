import type { CategoryGroupKind, Minor, Month } from "@/lib/contracts/common";
import type {
	ForecastMonthRow,
	ForecastMonthSummary,
	ForecastPlanTarget,
} from "@/lib/contracts/forecast";
import type {
	ForecastActualsQueryResult,
	ForecastMonthActuals,
} from "@/lib/contracts/planning";
import type { PlannedResolver } from "./forecast-plan-series";

/** Category Groups in display order. */
export interface ForecastEngineGroup {
	id: string;
	name: string;
	kind: CategoryGroupKind;
	isHidden: boolean;
}

/** Categories in display order within their group. */
export interface ForecastEngineCategory {
	id: string;
	groupId: string;
	name: string;
	isHidden: boolean;
}

/** A target that is a planned row in the active Forecast Layout. */
export interface ForecastRowTarget {
	target: ForecastPlanTarget;
	name: string;
	groupId: string;
	groupName: string;
	groupKind: "income" | "expense";
	/** A Category is hidden when it or its Category Group is hidden. */
	isHidden: boolean;
	/** Categories whose Actual rolls up into this row. */
	actualCategoryIds: string[];
}

/**
 * The planned rows of the active layout. Category Layout: every income and
 * expense Category, in display order. Credit card payment groups never plan.
 */
export function buildForecastRows(
	groups: readonly ForecastEngineGroup[],
	categories: readonly ForecastEngineCategory[],
): ForecastRowTarget[] {
	const rows: ForecastRowTarget[] = [];
	for (const group of groups) {
		if (group.kind === "cc_payment") continue;
		const groupKind = group.kind;
		for (const cat of categories) {
			if (cat.groupId !== group.id) continue;
			rows.push({
				target: { kind: "category", categoryId: cat.id },
				name: cat.name,
				groupId: group.id,
				groupName: group.name,
				groupKind,
				isHidden: group.isHidden || cat.isHidden,
				actualCategoryIds: [cat.id],
			});
		}
	}
	return rows;
}

export interface ForecastMonthsInput {
	/** Contiguous months to compute, oldest first. */
	months: readonly Month[];
	groups: readonly ForecastEngineGroup[];
	categories: readonly ForecastEngineCategory[];
	planned: PlannedResolver;
	/** Forecast Actual covering at least `months`. */
	actuals: ForecastActualsQueryResult;
}

const EMPTY_MONTH_ACTUALS: Omit<ForecastMonthActuals, "month"> = {
	categories: [],
	uncategorizedIncome: 0,
	uncategorizedExpenses: 0,
	totalIncomeActual: 0,
	totalExpenseActual: 0,
};

/**
 * Per-month Forecast calculation over a month range: rows with Planned,
 * Actual and Remaining, hidden Categories with Actual, uncategorized activity,
 * and header totals. Every Forecast read (month, yearly, carries, Fresh Start
 * balances) goes through this so they agree month for month.
 */
export function computeForecastMonths(
	input: ForecastMonthsInput,
): ForecastMonthSummary[] {
	const rowTargets = buildForecastRows(input.groups, input.categories);
	const actualsByMonth = new Map(input.actuals.months.map((m) => [m.month, m]));

	return input.months.map((month) => {
		const monthActuals = actualsByMonth.get(month) ?? {
			month,
			...EMPTY_MONTH_ACTUALS,
		};
		const actualByCategory = new Map(
			monthActuals.categories.map((c) => [c.categoryId, c.actual]),
		);

		const rows: ForecastMonthRow[] = [];
		const hiddenActiveCategories: ForecastMonthRow[] = [];
		let expectedIncome: Minor = 0;
		let plannedExpenses: Minor = 0;

		for (const rowTarget of rowTargets) {
			const planned = input.planned(rowTarget.target, month);
			const actual = rowTarget.actualCategoryIds.reduce(
				(sum, id) => sum + (actualByCategory.get(id) ?? 0),
				0,
			);
			if (rowTarget.isHidden && actual === 0) continue;

			const row: ForecastMonthRow = {
				target: rowTarget.target,
				name: rowTarget.name,
				groupId: rowTarget.groupId,
				groupName: rowTarget.groupName,
				groupKind: rowTarget.groupKind,
				planned,
				actual,
				remaining: planned - actual,
			};
			(rowTarget.isHidden ? hiddenActiveCategories : rows).push(row);
			if (rowTarget.groupKind === "income") expectedIncome += planned;
			else plannedExpenses += planned;
		}

		const plannedGoals: Minor = 0;
		const actualIncome = monthActuals.totalIncomeActual;
		const actualExpenses = monthActuals.totalExpenseActual;
		return {
			month,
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
