import {
	type Day,
	FLEX_BUCKETS,
	type FlexBucket,
	type ForecastBuiltInFocusedView,
	lastDayOfMonth,
	type Minor,
	type Month,
	monthFromDay,
} from "@/lib/contracts/common";
import {
	type ForecastCalendarRow,
	type ForecastMonthRow,
	type ForecastMonthTotals,
	type ForecastOverwrittenMonths,
	type ForecastPlanTarget,
	type ForecastRowIdentity,
	type ForecastStructureGroup,
	forecastPlanTargetKey,
} from "@/lib/contracts/forecast";
import { buildForecastRows } from "@/lib/planning/forecast-month-engine";

export type ForecastViewFilter =
	ForecastBuiltInFocusedView | ReadonlySet<string>;
export type FlexBucketFilter = FlexBucket | "all";

export function formatShortMonth(month: Month, includeYear = false): string {
	return new Intl.DateTimeFormat("en-US", {
		month: "short",
		year: includeYear ? "numeric" : undefined,
		timeZone: "UTC",
	}).format(new Date(`${month}-01T00:00:00Z`));
}

/**
 * Category IDs whose transactions roll up into `target` in the current budget
 * structure. Reuses `buildForecastRows` so `By Group` and `Flex Budget`
 * membership rules have a single source of truth.
 */
export function categoryIdsForTarget(
	target: ForecastPlanTarget,
	groups: readonly ForecastStructureGroup[],
): string[] {
	const categories = groups.flatMap((group) => group.categories);
	const layout = target.kind === "flex_budget" ? "flex" : "category";
	const targetKey = forecastPlanTargetKey(target);
	const match = buildForecastRows(layout, groups, categories).find(
		(row) => forecastPlanTargetKey(row.target) === targetKey,
	);
	if (match) return match.actualCategoryIds;
	return target.kind === "category" ? [target.categoryId] : [];
}

function matchesSearch(
	row: ForecastRowIdentity & { children?: { name: string }[] },
	query: string,
): boolean {
	if (!query) return true;
	if (row.name.toLowerCase().includes(query)) return true;
	if (row.groupName?.toLowerCase().includes(query)) return true;
	return Boolean(
		row.children?.some((child) => child.name.toLowerCase().includes(query)),
	);
}

function matchesCalendarRowSearch(
	row: ForecastCalendarRow,
	groups: readonly ForecastStructureGroup[],
	query: string,
): boolean {
	if (!query) return true;
	if (matchesSearch(row, query)) return true;
	for (const cell of row.months) {
		if (
			cell?.children?.some((child) => child.name.toLowerCase().includes(query))
		) {
			return true;
		}
	}
	if (row.target.kind === "flex_budget") {
		const categories = groups.flatMap((group) => group.categories);
		return buildForecastRows("category", groups, categories)
			.filter(
				(item) => item.groupKind === "expense" && item.flexBucket === "flex",
			)
			.some((item) => matchesSearch(item, query));
	}
	const targetCategoryIds = new Set(categoryIdsForTarget(row.target, groups));
	return groups.some((group) =>
		group.categories.some(
			(cat) =>
				targetCategoryIds.has(cat.id) && cat.name.toLowerCase().includes(query),
		),
	);
}

function matchesSavedView(
	target: ForecastPlanTarget,
	groups: readonly ForecastStructureGroup[],
	savedCategoryIds: ReadonlySet<string>,
	children?: { categoryId: string }[],
): boolean {
	if (target.kind === "category")
		return savedCategoryIds.has(target.categoryId);
	if (target.kind === "category_group" && children) {
		return children.some((child) => savedCategoryIds.has(child.categoryId));
	}
	return categoryIdsForTarget(target, groups).some((id) =>
		savedCategoryIds.has(id),
	);
}

function matchesBuiltInMonthView(
	row: Pick<ForecastMonthRow, "groupKind" | "remaining">,
	view: ForecastBuiltInFocusedView,
): boolean {
	switch (view) {
		case "all":
			return true;
		case "overspent":
			return row.groupKind === "expense" && row.remaining < 0;
		case "under_budget":
			return row.groupKind === "expense" && row.remaining > 0;
	}
}

export function filterForecastMonthRows({
	rows,
	flexRows,
	hiddenRows = [],
	hiddenFlexRows = [],
	groups,
	view,
	bucketFilter,
	search,
}: {
	rows: readonly ForecastMonthRow[];
	flexRows: readonly ForecastMonthRow[];
	hiddenRows?: readonly ForecastMonthRow[];
	hiddenFlexRows?: readonly ForecastMonthRow[];
	groups: readonly ForecastStructureGroup[];
	view: ForecastViewFilter;
	bucketFilter: FlexBucketFilter;
	search: string;
}): {
	rows: ForecastMonthRow[];
	flexRows: ForecastMonthRow[];
	hiddenRows: ForecastMonthRow[];
	filtered: boolean;
} {
	const query = search.trim().toLowerCase();
	const filtered = view !== "all" || bucketFilter !== "all" || query !== "";

	const matchesFlexSubRow = (subRow: ForecastMonthRow) => {
		if (!matchesSearch(subRow, query)) return false;
		if (typeof view !== "string") {
			return matchesSavedView(subRow.target, groups, view, subRow.children);
		}
		return true;
	};

	const matchingFlexSubRows = flexRows.filter(matchesFlexSubRow);
	const matchingHiddenFlexRows = hiddenFlexRows.filter(matchesFlexSubRow);

	const matchesPlannedRow = (row: ForecastMonthRow) => {
		if (
			bucketFilter !== "all" &&
			row.groupKind === "expense" &&
			row.flexBucket !== bucketFilter
		) {
			return false;
		}
		if (bucketFilter !== "all" && row.groupKind === "income") {
			return false;
		}
		const isFlexBudget = row.target.kind === "flex_budget";
		const rowMatchesQuery =
			matchesSearch(row, query) ||
			(isFlexBudget &&
				(matchingFlexSubRows.length > 0 || matchingHiddenFlexRows.length > 0));
		if (!rowMatchesQuery) return false;

		if (typeof view === "string") {
			return matchesBuiltInMonthView(row, view);
		}
		return matchesSavedView(row.target, groups, view, row.children);
	};

	const visibleRows = rows.filter(matchesPlannedRow);
	const visibleHiddenPlannedRows = hiddenRows.filter(matchesPlannedRow);

	const flexBudgetVisible = visibleRows.some(
		(row) => row.target.kind === "flex_budget",
	);

	return {
		rows: visibleRows,
		flexRows: flexBudgetVisible ? matchingFlexSubRows : [],
		hiddenRows: flexBudgetVisible
			? [...visibleHiddenPlannedRows, ...matchingHiddenFlexRows]
			: visibleHiddenPlannedRows,
		filtered,
	};
}

export function filterForecastCalendarRows({
	rows,
	groups,
	view,
	referenceMonth,
	search,
}: {
	rows: readonly ForecastCalendarRow[];
	groups: readonly ForecastStructureGroup[];
	view: ForecastViewFilter;
	referenceMonth: Month;
	search: string;
}): ForecastCalendarRow[] {
	const query = search.trim().toLowerCase();
	return rows.filter((row) => {
		if (!matchesCalendarRowSearch(row, groups, query)) return false;
		if (typeof view !== "string") {
			const anyChildren = row.months.find((cell) => cell?.children)?.children;
			return matchesSavedView(row.target, groups, view, anyChildren);
		}
		if (view === "all") return true;
		if (row.groupKind !== "expense") return false;
		const refCell =
			row.months.find((cell) => cell?.month === referenceMonth) ??
			row.months.find((cell) => cell !== null);
		if (!refCell) return false;
		return view === "overspent" ? refCell.remaining < 0 : refCell.remaining > 0;
	});
}

export interface FlexBucketSummary {
	planned: Minor;
	actual: Minor;
	remaining: Minor;
	/** Rounded share of Expected Income (0 when Expected Income <= 0). */
	percent: number;
	/** Clamped 0..100 visual width on the top proportional allocation bar. */
	barWidthPercent: number;
}

export interface FlexAllocationSummary {
	buckets: Record<FlexBucket, FlexBucketSummary>;
	goalsPercent: number;
	goalsBarWidthPercent: number;
	leftToBudgetPercent: number;
	leftToBudgetBarWidthPercent: number;
}

export function computeFlexAllocation(
	rows: readonly ForecastMonthRow[],
	totals: ForecastMonthTotals,
): FlexAllocationSummary {
	const raw: Record<
		FlexBucket,
		{ planned: Minor; actual: Minor; remaining: Minor }
	> = {
		fixed: { planned: 0, actual: 0, remaining: 0 },
		non_monthly: { planned: 0, actual: 0, remaining: 0 },
		flex: { planned: 0, actual: 0, remaining: 0 },
	};
	for (const row of rows) {
		if (row.groupKind !== "expense" || !row.flexBucket) continue;
		const entry = raw[row.flexBucket];
		entry.planned += row.planned;
		entry.actual += row.actual;
		entry.remaining += row.remaining;
	}

	const income = totals.expectedIncome;
	const pctOfIncome = (amount: Minor) =>
		income > 0 ? Math.max(0, Math.round((amount / income) * 100)) : 0;

	const barDenom = Math.max(
		income,
		raw.fixed.planned +
			raw.non_monthly.planned +
			raw.flex.planned +
			totals.plannedGoals,
		1,
	);
	const widthOf = (amount: Minor) =>
		Math.max(0, Math.min(100, Math.round((amount / barDenom) * 100)));

	const buckets = {} as Record<FlexBucket, FlexBucketSummary>;
	let usedBarWidth = 0;
	for (const bucket of FLEX_BUCKETS) {
		const barWidthPercent = Math.min(
			100 - usedBarWidth,
			widthOf(raw[bucket].planned),
		);
		usedBarWidth += barWidthPercent;
		buckets[bucket] = {
			...raw[bucket],
			percent: pctOfIncome(raw[bucket].planned),
			barWidthPercent,
		};
	}
	const goalsPercent = pctOfIncome(totals.plannedGoals);
	const goalsBarWidthPercent = Math.min(
		100 - usedBarWidth,
		widthOf(totals.plannedGoals),
	);
	usedBarWidth += goalsBarWidthPercent;

	const leftToBudgetPercent =
		income > 0 && totals.leftToBudget > 0
			? Math.max(
					0,
					100 -
						buckets.fixed.percent -
						buckets.non_monthly.percent -
						buckets.flex.percent -
						goalsPercent,
				)
			: 0;
	const leftToBudgetBarWidthPercent =
		totals.leftToBudget > 0 ? Math.max(0, 100 - usedBarWidth) : 0;

	return {
		buckets,
		goalsPercent,
		goalsBarWidthPercent,
		leftToBudgetPercent,
		leftToBudgetBarWidthPercent,
	};
}

export interface MonthPacing {
	isCurrentMonth: boolean;
	currentDay: number;
	daysInMonth: number;
	ratio: number;
}

export function computeMonthPacing(
	viewedMonth: Month,
	today: Day,
): MonthPacing {
	const currentMonth = monthFromDay(today);
	const daysInMonth = Number(lastDayOfMonth(viewedMonth).slice(8, 10));
	if (viewedMonth !== currentMonth) {
		return {
			isCurrentMonth: false,
			currentDay: 1,
			daysInMonth,
			ratio: 0,
		};
	}
	const currentDay = Number(today.slice(8, 10));
	return {
		isCurrentMonth: true,
		currentDay,
		daysInMonth,
		ratio: Math.min(1, Math.max(0, currentDay / daysInMonth)),
	};
}

export function formatOverwrittenMonthsLabel(
	overwritten: ForecastOverwrittenMonths | undefined,
	editedMonth: Month,
): string {
	if (!overwritten || overwritten.count === 0) {
		return `Applies from ${formatShortMonth(editedMonth, true)} onward`;
	}
	const editedYear = editedMonth.slice(0, 4);
	const previewList = overwritten.months
		.slice(0, 3)
		.map(({ month, onward }) => {
			const sameYear = month.slice(0, 4) === editedYear;
			const base = formatShortMonth(month, !sameYear);
			return onward ? `${base} onward` : base;
		});
	const remainder = overwritten.months.length - previewList.length;
	const suffix =
		remainder > 0
			? `${previewList.join(", ")}, +${remainder}`
			: previewList.join(", ");
	return `Overwrites ${overwritten.count} custom ${overwritten.count === 1 ? "month" : "months"} (${suffix})`;
}

export function sumForecastCalendarTotals(
	months: readonly { totals: ForecastMonthTotals }[],
): ForecastMonthTotals {
	const sum: ForecastMonthTotals = {
		expectedIncome: 0,
		plannedExpenses: 0,
		plannedGoals: 0,
		leftToBudget: 0,
		actualIncome: 0,
		actualExpenses: 0,
		actualCashFlow: 0,
	};
	for (const { totals } of months) {
		sum.expectedIncome += totals.expectedIncome;
		sum.plannedExpenses += totals.plannedExpenses;
		sum.plannedGoals += totals.plannedGoals;
		sum.leftToBudget += totals.leftToBudget;
		sum.actualIncome += totals.actualIncome;
		sum.actualExpenses += totals.actualExpenses;
		sum.actualCashFlow += totals.actualCashFlow;
	}
	return sum;
}
