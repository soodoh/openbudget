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

/** The OpenBudget JSON backup format this version writes. */
export const BACKUP_FORMAT_VERSION = 14;

export const EXPORTS_DISABLED_MESSAGE =
	"CSV and JSON exports are disabled while Hide Amounts is on.";

/** What the JSON backup deliberately leaves out, as shown on the Export settings card. */
export const BACKUP_EXCLUSIONS = [
	"secrets",
	"Bank Connections",
	"memberships",
	"binary Attachments",
] as const;
