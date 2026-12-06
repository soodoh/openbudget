import { z } from "zod";

const csvExportFormats = ["csv", "assignments-csv"] as const;
export const exportFormats = [...csvExportFormats, "json"] as const;
export const exportFormatSchema = z.enum(exportFormats);
export type ExportFormat = z.infer<typeof exportFormatSchema>;

export function isCsvExport(
	format: ExportFormat,
): format is (typeof csvExportFormats)[number] {
	return csvExportFormats.some((csvFormat) => csvFormat === format);
}

export const CSV_EXPORTS_DISABLED_MESSAGE =
	"CSV exports are disabled while Hide Amounts is on.";
