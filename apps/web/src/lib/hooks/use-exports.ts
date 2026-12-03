import { useMutation } from "@tanstack/react-query";
import type { Month } from "@/lib/contracts/common";

export type ExportFormat = "csv" | "assignments-csv" | "json";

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

export function useExportBudget(budgetId: string) {
	return useMutation({
		mutationFn: async (
			input: ExportBudgetInput,
		): Promise<ExportDownloadResult> => {
			const url = getExportUrl(budgetId, input.format, input.month);
			const res = await fetch(url);
			if (!res.ok) {
				let message = "Failed to export budget";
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
			const fallbackExt = input.format === "json" ? "json" : "csv";
			const fallbackName = `budget-${budgetId}.${fallbackExt}`;
			const filename = extractFilename(
				res.headers.get("Content-Disposition"),
				fallbackName,
			);

			triggerBrowserDownload(blob, filename);

			return { filename, contentType, blob };
		},
	});
}
