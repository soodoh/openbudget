import { CalendarDays, ChevronDown } from "lucide-react";
import { useState } from "react";
import { formatReportDateRange } from "@/components/reports/report-layout";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Popover,
	PopoverContent,
	PopoverDescription,
	PopoverHeader,
	PopoverTitle,
	PopoverTrigger,
} from "@/components/ui/popover";
import {
	REPORT_CALENDAR_PRESETS,
	REPORT_DATE_PRESET_LABELS,
	REPORT_ROLLING_PRESETS,
	type ReportDatePreset,
	type ReportDateRange,
	type ReportPeriod,
	reportDateRangeError,
	resolveReportPeriod,
} from "@/lib/contracts/report-period";
import { getTodayInTimezone } from "@/lib/planning/occurrences";

const presetGroups = [
	{ label: "Calendar", presets: REPORT_CALENDAR_PRESETS },
	{ label: "Rolling windows", presets: REPORT_ROLLING_PRESETS },
] as const;

/** Tells the page around the bar its height, for `BAR_CLEARANCE` to read. */
function shareBarHeight(bar: HTMLElement | null) {
	if (!bar) return;
	const observer = new ResizeObserver(() =>
		bar.parentElement?.style.setProperty(
			"--report-bar-height",
			`${bar.offsetHeight}px`,
		),
	);
	observer.observe(bar);
	return () => observer.disconnect();
}

/**
 * The controls every report shares, kept in view while the report scrolls,
 * except on a short viewport, where the wrapped bar would cover the report. The
 * app shell looks for this `data-slot` to let the bar stick to the window.
 */
export function ReportCommandBar({
	period,
	timezone,
	onPeriodChange,
	savedReports,
	saveReport,
	filters,
	grouping,
	spendFromGoal,
	comparison,
	exportControl,
}: {
	period: ReportPeriod;
	timezone: string;
	onPeriodChange: (period: ReportPeriod) => void;
	/** The menu that loads Saved Reports. */
	savedReports: React.ReactNode;
	/** The control that saves the report, for the members who can. */
	saveReport: React.ReactNode;
	/** The filter control. */
	filters: React.ReactNode;
	/** The control that groups the report's rows, on the reports that put it here. */
	grouping: React.ReactNode;
	/** The Include Spend from Goal control, on the reports it applies to. */
	spendFromGoal: React.ReactNode;
	/** The control for what headline figures are compared with. */
	comparison: React.ReactNode;
	/** The control that downloads the report. */
	exportControl: React.ReactNode;
}) {
	return (
		<section
			ref={shareBarHeight}
			data-slot="report-command-bar"
			aria-label="Report controls"
			className="sticky short-viewport:static top-2 z-20 flex flex-wrap items-center gap-2 rounded-xl border bg-card/95 p-2 shadow-sm backdrop-blur"
		>
			{savedReports}
			{saveReport}
			<PresetMenu period={period} onPeriodChange={onPeriodChange} />
			<CustomRangePicker
				period={period}
				timezone={timezone}
				onPeriodChange={onPeriodChange}
			/>
			{/* Ahead of the filters: a phone has room for it beside the dates. */}
			{exportControl}
			{filters}
			{spendFromGoal}
			{/* Beside the comparison: a phone has room for both on one line. */}
			{grouping}
			{comparison}
		</section>
	);
}

function PresetMenu({
	period,
	onPeriodChange,
}: {
	period: ReportPeriod;
	onPeriodChange: (period: ReportPeriod) => void;
}) {
	const selected = period.kind === "relative" ? period.preset : null;
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={<Button variant={selected ? "secondary" : "outline"} />}
			>
				<CalendarDays aria-hidden="true" />
				{selected ? (
					<>
						<span className="sr-only">Date preset: </span>
						{REPORT_DATE_PRESET_LABELS[selected]}
					</>
				) : (
					"Date presets"
				)}
				<ChevronDown aria-hidden="true" />
			</DropdownMenuTrigger>
			<DropdownMenuContent className="w-48">
				<DropdownMenuRadioGroup
					value={selected}
					onValueChange={(preset: ReportDatePreset) =>
						onPeriodChange({ kind: "relative", preset })
					}
				>
					{presetGroups.map(({ label, presets }) => (
						<DropdownMenuGroup key={label}>
							<DropdownMenuLabel>{label}</DropdownMenuLabel>
							{presets.map((preset) => (
								<DropdownMenuRadioItem key={preset} value={preset} closeOnClick>
									{REPORT_DATE_PRESET_LABELS[preset]}
								</DropdownMenuRadioItem>
							))}
						</DropdownMenuGroup>
					))}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

function CustomRangePicker({
	period,
	timezone,
	onPeriodChange,
}: {
	period: ReportPeriod;
	timezone: string;
	onPeriodChange: (period: ReportPeriod) => void;
}) {
	const [open, setOpen] = useState(false);
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				render={
					<Button variant={period.kind === "fixed" ? "secondary" : "outline"} />
				}
			>
				{period.kind === "fixed" ? (
					<>
						<span className="sr-only">Custom range: </span>
						{formatReportDateRange(period)}
					</>
				) : (
					"Custom range"
				)}
			</PopoverTrigger>
			<PopoverContent align="start">
				<PopoverHeader>
					<PopoverTitle>Custom range</PopoverTitle>
					<PopoverDescription>Both dates are included.</PopoverDescription>
				</PopoverHeader>
				<CustomRangeForm
					initialRange={() =>
						resolveReportPeriod(period, {
							today: getTodayInTimezone(timezone),
							// Only the server knows where All Time starts.
							earliestDay: null,
						})
					}
					onApply={(range) => {
						onPeriodChange({ kind: "fixed", ...range });
						setOpen(false);
					}}
				/>
			</PopoverContent>
		</Popover>
	);
}

function CustomRangeForm({
	initialRange,
	onApply,
}: {
	initialRange: () => ReportDateRange;
	onApply: (range: ReportDateRange) => void;
}) {
	const [range, setRange] = useState(initialRange);
	const [error, setError] = useState<string>();

	function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const problem = reportDateRangeError(range.startDate, range.endDate);
		setError(problem);
		if (!problem) onApply(range);
	}

	return (
		<form noValidate className="space-y-3" onSubmit={handleSubmit}>
			{(
				[
					["startDate", "Start date"],
					["endDate", "End date"],
				] as const
			).map(([field, label]) => (
				<div key={field} className="space-y-1.5">
					<Label htmlFor={`report-${field}`}>{label}</Label>
					<Input
						id={`report-${field}`}
						type="date"
						max="9999-12-31"
						value={range[field]}
						aria-invalid={Boolean(error)}
						aria-describedby={error ? "report-range-error" : undefined}
						onChange={(event) =>
							setRange({ ...range, [field]: event.target.value })
						}
					/>
				</div>
			))}
			{error && (
				<p id="report-range-error" role="alert" className="text-destructive">
					{error}
				</p>
			)}
			<Button type="submit" className="w-full">
				Apply
			</Button>
		</form>
	);
}
