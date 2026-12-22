import { ChevronDown, Download, Lock } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { EXPORTS_DISABLED_MESSAGE } from "@/lib/contracts/export";
import {
	REPORT_EXPORT_FORMAT_LABELS,
	REPORT_EXPORT_FORMATS,
} from "@/lib/contracts/report-export";
import { useHideAmounts } from "@/lib/hide-amounts";
import {
	type ExportReportInput,
	useExportReport,
} from "@/lib/hooks/use-exports";

/** Phones have room for the icon only. */
const PHONE_ICON_ONLY = "aria-disabled:opacity-50 max-sm:size-8 max-sm:px-0";

/** Downloads the report on screen. Hide Amounts locks it. */
export function ReportExportMenu({
	budgetId,
	request,
}: {
	budgetId: string;
	request: Omit<ExportReportInput, "format">;
}) {
	const exportReport = useExportReport(budgetId);
	const hideAmounts = useHideAmounts();
	const reasonId = useId();

	if (hideAmounts) {
		return (
			<div>
				<Tooltip>
					<TooltipTrigger
						render={
							<Button
								variant="outline"
								disabled
								focusableWhenDisabled
								aria-describedby={reasonId}
								className={PHONE_ICON_ONLY}
							/>
						}
					>
						<Lock aria-hidden="true" data-testid="report-export-lock" />
						<span className="max-sm:sr-only">Export</span>
					</TooltipTrigger>
					<TooltipContent>{EXPORTS_DISABLED_MESSAGE}</TooltipContent>
				</Tooltip>
				{/* The tooltip is visual only, so this gives its text to the button. */}
				<span id={reasonId} className="sr-only">
					{EXPORTS_DISABLED_MESSAGE}
				</span>
			</div>
		);
	}

	return (
		<div className="flex flex-wrap items-center gap-2">
			<DropdownMenu>
				<DropdownMenuTrigger
					render={
						<Button
							variant="outline"
							disabled={exportReport.isPending}
							// Keeps the focus the closing menu hands back.
							focusableWhenDisabled
							className={PHONE_ICON_ONLY}
						/>
					}
				>
					<Download aria-hidden="true" />
					<span className="max-sm:sr-only">
						{exportReport.isPending ? "Preparing…" : "Export"}
					</span>
					<ChevronDown aria-hidden="true" className="max-sm:hidden" />
				</DropdownMenuTrigger>
				<DropdownMenuContent className="w-44">
					{REPORT_EXPORT_FORMATS.map((format) => (
						<DropdownMenuItem
							key={format}
							onClick={() => exportReport.mutate({ ...request, format })}
						>
							Export as {REPORT_EXPORT_FORMAT_LABELS[format]}
						</DropdownMenuItem>
					))}
				</DropdownMenuContent>
			</DropdownMenu>
			{exportReport.error && (
				<p role="alert" className="text-sm text-destructive">
					{exportReport.error.message}
				</p>
			)}
		</div>
	);
}
