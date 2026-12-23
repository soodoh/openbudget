import { z } from "zod";
import { CASH_FLOW_GROUPINGS, DEFAULT_CASH_FLOW_GROUPING } from "./cash-flow";
import { REPORT_TYPES } from "./report-types";

export const REPORT_EXPORT_FORMATS = ["csv", "tsv"] as const;
export type ReportExportFormat = (typeof REPORT_EXPORT_FORMATS)[number];
export const REPORT_EXPORT_FORMAT_LABELS: Record<ReportExportFormat, string> = {
	csv: "CSV",
	tsv: "TSV",
};

const reportExportInput = z.object({
	report: z.enum(
		REPORT_TYPES,
		`report must be one of: ${REPORT_TYPES.join(", ")}`,
	),
	format: z.enum(
		REPORT_EXPORT_FORMATS,
		`format must be one of: ${REPORT_EXPORT_FORMATS.join(", ")}`,
	),
	/** Income vs. Expense only: whether `Average` covers unfinished months. */
	includeCurrentMonth: z.stringbool(),
	/** Cash Flow only: `grouping` is the other reports'. */
	cashFlowGrouping: z.enum(CASH_FLOW_GROUPINGS, "Invalid report grouping"),
});
export type ReportExportOptions = z.infer<typeof reportExportInput>;

/** Adds what an export asks for beside the report's own parameters. */
export function setReportExportParams(
	params: URLSearchParams,
	{
		report,
		format,
		includeCurrentMonth,
		cashFlowGrouping,
	}: ReportExportOptions,
): void {
	params.set("report", report);
	params.set("format", format);
	if (includeCurrentMonth) params.set("includeCurrentMonth", "true");
	if (
		report === "cash_flow" &&
		cashFlowGrouping !== DEFAULT_CASH_FLOW_GROUPING
	) {
		params.set("cashFlowGrouping", cashFlowGrouping);
	}
}

/** Reads `setReportExportParams` back. */
export function parseReportExportParams(params: URLSearchParams) {
	return reportExportInput.safeParse({
		report: params.get("report"),
		format: params.get("format"),
		includeCurrentMonth: params.get("includeCurrentMonth") ?? "false",
		cashFlowGrouping:
			params.get("cashFlowGrouping") ?? DEFAULT_CASH_FLOW_GROUPING,
	});
}
