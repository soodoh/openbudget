import {
	CASH_FLOW_GROUPING_LABELS,
	CASH_FLOW_GROUPINGS,
	type CashFlowGrouping,
	cashFlowGroupings,
} from "./cash-flow";
import type { BudgetMode } from "./common";
import {
	NO_REPORT_FILTERS,
	REPORT_FILTER_DIMENSION_FIELDS,
	REPORT_FILTER_DIMENSIONS,
	type ReportFilterDimension,
	type ReportFilters,
	withSpendFromGoal,
} from "./report-filters";
import {
	REPORT_GROUPING_LABELS,
	REPORT_GROUPING_MODES,
	type ReportGroupingMode,
} from "./report-grouping";

/** Every report, each with its own tab on the Reports page. */
export const REPORT_TYPES = [
	"cash_flow",
	"spending_breakdown",
	"spending_trends",
	"income_expense",
	"net_worth",
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
export const REPORT_TYPE_LABELS: Record<ReportType, string> = {
	cash_flow: "Cash Flow",
	spending_breakdown: "Spending Breakdown",
	spending_trends: "Spending Trends",
	income_expense: "Income vs. Expense",
	net_worth: "Net Worth",
};

/** The filter dimensions that apply to each report. */
export const REPORT_TYPE_FILTER_DIMENSIONS: Record<
	ReportType,
	readonly ReportFilterDimension[]
> = {
	cash_flow: REPORT_FILTER_DIMENSIONS,
	spending_breakdown: REPORT_FILTER_DIMENSIONS,
	spending_trends: REPORT_FILTER_DIMENSIONS,
	income_expense: REPORT_FILTER_DIMENSIONS,
	net_worth: ["account", "member"],
};

/**
 * `filters` without the dimensions the report ignores, and without Include
 * Spend from Goal where the report ignores Goals.
 */
export function applicableReportFilters(
	filters: ReportFilters,
	reportType: ReportType,
): ReportFilters {
	const dimensions = REPORT_TYPE_FILTER_DIMENSIONS[reportType];
	const fields = dimensions.flatMap(
		(dimension) => REPORT_FILTER_DIMENSION_FIELDS[dimension],
	);
	const side = (rule: "include" | "exclude") => ({
		...NO_REPORT_FILTERS[rule],
		...Object.fromEntries(fields.map((field) => [field, filters[rule][field]])),
	});
	return {
		...withSpendFromGoal(
			filters,
			dimensions.includes("goal") && filters.includeSpendFromGoal === true,
		),
		include: side("include"),
		exclude: side("exclude"),
		tagMatch: dimensions.includes("tag")
			? filters.tagMatch
			: NO_REPORT_FILTERS.tagMatch,
	};
}

/** Every report's groupings. `reportGroupingModes` says which are whose. */
export const SAVED_GROUPING_MODES = [
	...REPORT_GROUPING_MODES,
	...CASH_FLOW_GROUPINGS,
] as const;
export type SavedGroupingMode = ReportGroupingMode | CashFlowGrouping;
export const SAVED_GROUPING_LABELS: Record<SavedGroupingMode, string> = {
	...REPORT_GROUPING_LABELS,
	...CASH_FLOW_GROUPING_LABELS,
};

/**
 * The groupings a report has in a Budget Mode, its default first, or none when
 * its rows have only one arrangement.
 */
export function reportGroupingModes(
	reportType: ReportType,
	mode: BudgetMode,
): readonly SavedGroupingMode[] {
	if (reportType === "cash_flow") return cashFlowGroupings(mode);
	if (reportType !== "income_expense") return [];
	return mode === "forecast" ? REPORT_GROUPING_MODES : ["payee"];
}

/** How the report groups its rows when `chosen` is picked, or null for no grouping. */
export function effectiveReportGrouping(
	reportType: ReportType,
	mode: BudgetMode,
	chosen: SavedGroupingMode,
): SavedGroupingMode | null {
	const modes = reportGroupingModes(reportType, mode);
	return modes.includes(chosen) ? chosen : (modes[0] ?? null);
}
