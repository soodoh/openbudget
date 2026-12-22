import { useMutation } from "@tanstack/react-query";
import type { Month } from "@/lib/contracts/common";
import type { ExportFormat } from "@/lib/contracts/export";
import {
	type ReportExportOptions,
	setReportExportParams,
} from "@/lib/contracts/report-export";
import {
	type ReportFilters,
	setReportFiltersParam,
} from "@/lib/contracts/report-filters";
import {
	type ReportGroupingMode,
	setReportGroupingParam,
} from "@/lib/contracts/report-grouping";
import {
	type ReportPeriod,
	reportPeriodParams,
} from "@/lib/contracts/report-period";

export interface ExportBudgetInput {
	format: ExportFormat;
	month?: Month;
}

export interface ExportDownloadResult {
	filename: string;
	contentType: string;
	blob: Blob;
}

export function getExportUrl(
	budgetId: string,
	format: ExportFormat,
	month?: Month,
): string {
	const params = new URLSearchParams({ format });
	if (month) {
		params.set("month", month);
	}
	return `/api/budgets/${budgetId}/exports?${params.toString()}`;
}

function extractFilename(
	contentDisposition: string | null,
	fallback: string,
): string {
	if (!contentDisposition) return fallback;
	const match = /filename="([^"]+)"/i.exec(contentDisposition);
	return match?.[1] ?? fallback;
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
	if (typeof document === "undefined" || typeof URL === "undefined") return;
	const objectUrl = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = objectUrl;
	link.download = filename;
	document.body.appendChild(link);
	link.click();
	link.remove();
	URL.revokeObjectURL(objectUrl);
}

/** Saves what `url` answers as a file, or throws the server's error. */
async function downloadExport(
	url: string,
	fallbackName: string,
	fallbackError: string,
): Promise<ExportDownloadResult> {
	const res = await fetch(url);
	if (!res.ok) {
		let message = fallbackError;
		try {
			const data = (await res.json()) as { error?: string };
			if (typeof data.error === "string" && data.error.length > 0) {
				message = data.error;
			}
		} catch {
			// ignore non-JSON body
		}
		throw new Error(message);
	}

	const blob = await res.blob();
	const contentType =
		res.headers.get("Content-Type") ?? "application/octet-stream";
	const filename = extractFilename(
		res.headers.get("Content-Disposition"),
		fallbackName,
	);

	triggerBrowserDownload(blob, filename);

	return { filename, contentType, blob };
}

export function useExportBudget(budgetId: string) {
	return useMutation({
		mutationFn: (input: ExportBudgetInput) => {
			const fallbackExt = input.format === "json" ? "json" : "csv";
			return downloadExport(
				getExportUrl(budgetId, input.format, input.month),
				`budget-${budgetId}.${fallbackExt}`,
				"Failed to export budget",
			);
		},
	});
}

export interface ExportReportInput extends ReportExportOptions {
	period: ReportPeriod;
	filters: ReportFilters;
	grouping: ReportGroupingMode;
}

/** Downloads a report with the period, filters and grouping on screen. */
export function useExportReport(budgetId: string) {
	return useMutation({
		mutationFn: ({
			period,
			filters,
			grouping,
			...options
		}: ExportReportInput) => {
			const params = reportPeriodParams(period);
			setReportFiltersParam(params, filters);
			setReportGroupingParam(params, grouping);
			setReportExportParams(params, options);
			return downloadExport(
				`/api/budgets/${budgetId}/reports/export?${params}`,
				`${options.report}.${options.format}`,
				"Failed to export the report",
			);
		},
	});
}
