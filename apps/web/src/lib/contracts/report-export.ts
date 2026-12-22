import { z } from "zod";
import type { ReportType } from "./report-types";

/** The reports that can be downloaded: those the Reports page shows. */
export const EXPORTABLE_REPORT_TYPES = [
	"spending_breakdown",
	"spending_trends",
	"income_expense",
	"net_worth",
] as const satisfies readonly ReportType[];
export type ExportableReportType = (typeof EXPORTABLE_REPORT_TYPES)[number];

export const REPORT_EXPORT_FORMATS = ["csv", "tsv"] as const;
export type ReportExportFormat = (typeof REPORT_EXPORT_FORMATS)[number];
export const REPORT_EXPORT_FORMAT_LABELS: Record<ReportExportFormat, string> = {
	csv: "CSV",
	tsv: "TSV",
};

const reportExportInput = z.object({
	report: z.enum(
		EXPORTABLE_REPORT_TYPES,
		`report must be one of: ${EXPORTABLE_REPORT_TYPES.join(", ")}`,
	),
	format: z.enum(
		REPORT_EXPORT_FORMATS,
		`format must be one of: ${REPORT_EXPORT_FORMATS.join(", ")}`,
	),
	/** Income vs. Expense only: whether `Average` covers unfinished months. */
	includeCurrentMonth: z.stringbool(),
});
export type ReportExportOptions = z.infer<typeof reportExportInput>;

/** Adds what an export asks for beside the report's own parameters. */
export function setReportExportParams(
	params: URLSearchParams,
	{ report, format, includeCurrentMonth }: ReportExportOptions,
): void {
	params.set("report", report);
	params.set("format", format);
	if (includeCurrentMonth) params.set("includeCurrentMonth", "true");
}

/** Reads `setReportExportParams` back. */
export function parseReportExportParams(params: URLSearchParams) {
	return reportExportInput.safeParse({
		report: params.get("report"),
		format: params.get("format"),
		includeCurrentMonth: params.get("includeCurrentMonth") ?? "false",
	});
}
