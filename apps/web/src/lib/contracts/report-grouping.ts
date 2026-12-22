import { z } from "zod";

/**
 * How a report groups its rows. Saved Reports store this value. Income vs.
 * Expense groups Forecast Mode income by it; Zero-Based Mode always groups by
 * Payee.
 */
export const REPORT_GROUPING_MODES = ["category", "payee"] as const;
export type ReportGroupingMode = (typeof REPORT_GROUPING_MODES)[number];
export const DEFAULT_REPORT_GROUPING: ReportGroupingMode = "category";
export const REPORT_GROUPING_LABELS: Record<ReportGroupingMode, string> = {
	category: "Category",
	payee: "Payee",
};

const groupingInput = z.enum(REPORT_GROUPING_MODES);

/** Adds `grouping` to a request's parameters; the default is left out. */
export function setReportGroupingParam(
	params: URLSearchParams,
	grouping: ReportGroupingMode,
): void {
	if (grouping !== DEFAULT_REPORT_GROUPING) params.set("grouping", grouping);
}

/** Reads `setReportGroupingParam` back, or `null` when the value is unknown. */
export function parseReportGroupingParam(
	params: URLSearchParams,
): ReportGroupingMode | null {
	const parsed = groupingInput.safeParse(
		params.get("grouping") ?? DEFAULT_REPORT_GROUPING,
	);
	return parsed.success ? parsed.data : null;
}
