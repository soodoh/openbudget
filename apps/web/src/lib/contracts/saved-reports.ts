import { z } from "zod";
import { BUDGET_MODE_LABELS, type BudgetMode } from "./common";
import {
	listReportFilters,
	type ReportFilterIdField,
	type ReportFilters,
	reportFiltersInput,
} from "./report-filters";
import {
	REPORT_GROUPING_LABELS,
	REPORT_GROUPING_MODES,
} from "./report-grouping";
import { reportPeriodInput, reportPeriodParams } from "./report-period";
import {
	REPORT_TYPE_FILTER_DIMENSIONS,
	REPORT_TYPE_LABELS,
	REPORT_TYPES,
	reportGroupingModes,
} from "./report-types";

export const SAVED_REPORT_NAME_MAX_LENGTH = 100;

/** Which report to show, and how. A Saved Report is one of these with a name. */
const reportSetupInput = z.strictObject({
	reportType: z.enum(REPORT_TYPES),
	/** `null` for a report that has no grouping; see `reportGroupingModes`. */
	groupingMode: z.enum(REPORT_GROUPING_MODES).nullable(),
	period: reportPeriodInput,
	filters: reportFiltersInput,
});
export type ReportSetup = z.output<typeof reportSetupInput>;

/**
 * Checks the shape only. The service checks the dates, that the grouping and
 * filters suit the report and the Budget Mode, and that every ID belongs to the
 * Budget.
 */
export const saveReportInput = reportSetupInput.extend({
	name: z.string().trim().min(1).max(SAVED_REPORT_NAME_MAX_LENGTH),
});
export type SaveReportInput = z.output<typeof saveReportInput>;

/** Either a new name, or a new setup saved over the old one. */
export const updateSavedReportInput = z.union([
	saveReportInput.pick({ name: true }),
	reportSetupInput,
]);
export type UpdateSavedReportInput = z.output<typeof updateSavedReportInput>;

/** Every Saved Report of the Budget, once each, in their new order. */
export const reorderSavedReportsInput = z.strictObject({
	reportIds: z.array(z.string()),
});

/** A Saved Report as it loads now. */
export interface SavedReport extends SaveReportInput {
	id: string;
	/**
	 * The filter fields that lost a value because the saved copy names records no
	 * longer in the Budget. `filters` leaves them out; saving stores it that way.
	 */
	removedFilters: ReportFilterIdField[];
}

/**
 * Why a report can't have this grouping or these filters, or null when it can.
 * Flex Buckets outside Forecast Mode are the shared filter check's to refuse.
 */
export function reportSetupRefusal(
	{ reportType, groupingMode, filters }: Omit<ReportSetup, "period">,
	mode: BudgetMode,
): string | null {
	const label = REPORT_TYPE_LABELS[reportType];
	const groupings = reportGroupingModes(reportType, mode);
	if (groupingMode === null) {
		if (groupings.length > 0) return `${label} needs a grouping`;
	} else if (groupings.length === 0) {
		return `${label} has no grouping`;
	} else if (!groupings.includes(groupingMode)) {
		return `${label} can't group by ${REPORT_GROUPING_LABELS[groupingMode]} in ${BUDGET_MODE_LABELS[mode]}`;
	}
	const dimensions = REPORT_TYPE_FILTER_DIMENSIONS[reportType];
	const supported =
		listReportFilters(filters).every(({ dimension }) =>
			dimensions.includes(dimension),
		) &&
		(dimensions.includes("goal") || !filters.includeSpendFromGoal);
	return supported ? null : `${label} doesn't support all of these filters`;
}

/** Whether two setups show the same report. The order of filter values is ignored. */
export function isSameReportSetup(a: ReportSetup, b: ReportSetup): boolean {
	return setupKey(a) === setupKey(b);
}

function setupKey({ reportType, groupingMode, period, filters }: ReportSetup) {
	return JSON.stringify([
		reportType,
		groupingMode,
		reportPeriodParams(period).toString(),
		filterKeys(filters),
		filters.tagMatch,
		filters.includeSpendFromGoal === true,
	]);
}

function filterKeys(filters: ReportFilters): string[] {
	return listReportFilters(filters)
		.map(({ rule, field, value }) => JSON.stringify([rule, field, value]))
		.sort();
}
