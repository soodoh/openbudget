import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { addMonths, isValidMonth, type Month } from "@/lib/contracts/common";

const MAX_REPORT_MONTHS = 60;

export type ReportRange = { startMonth: Month; endMonth: Month };

export function getReportRangeError({ startMonth, endMonth }: ReportRange) {
	if (
		!isValidMonth(startMonth) ||
		!isValidMonth(endMonth) ||
		startMonth > endMonth
	) {
		return "Choose a valid start and end month. The start month must be on or before the end month.";
	}
	const years = Number(endMonth.slice(0, 4)) - Number(startMonth.slice(0, 4));
	const months = Number(endMonth.slice(5)) - Number(startMonth.slice(5));
	if (years * 12 + months + 1 > MAX_REPORT_MONTHS) {
		return `Please select a range of ${MAX_REPORT_MONTHS} months or fewer.`;
	}
}

export function currentReportMonth(): Month {
	const date = new Date();
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function ReportDateRange({
	currentMonth,
	range,
	error,
	onChange,
}: {
	currentMonth: Month;
	range: ReportRange;
	error: string | undefined;
	onChange: (range: ReportRange) => void;
}) {
	const presets = [
		{ label: "This Month", startMonth: currentMonth },
		{ label: "Last 3 Months", startMonth: addMonths(currentMonth, -2) },
		{ label: "Last 6 Months", startMonth: addMonths(currentMonth, -5) },
		{ label: "Last 12 Months", startMonth: addMonths(currentMonth, -11) },
		{ label: "Year to Date", startMonth: `${currentMonth.slice(0, 4)}-01` },
	];

	return (
		<fieldset className="flex flex-wrap items-end justify-between gap-4 rounded-xl border bg-card p-4">
			<legend className="sr-only">Report date range</legend>
			<div className="flex flex-wrap gap-2">
				{presets.map(({ label, startMonth }) => {
					const selected =
						range.startMonth === startMonth && range.endMonth === currentMonth;
					return (
						<Button
							key={label}
							variant={selected ? "secondary" : "outline"}
							aria-pressed={selected}
							onClick={() => onChange({ startMonth, endMonth: currentMonth })}
						>
							{label}
						</Button>
					);
				})}
			</div>
			<div className="flex flex-wrap gap-3">
				{(
					[
						["startMonth", "Start month"],
						["endMonth", "End month"],
					] as const
				).map(([field, label]) => (
					<div key={field} className="space-y-1.5">
						<Label htmlFor={`report-${field}`}>{label}</Label>
						<Input
							id={`report-${field}`}
							type="month"
							placeholder="YYYY-MM"
							value={range[field]}
							aria-invalid={Boolean(error)}
							aria-describedby={error ? "report-range-error" : undefined}
							onChange={(event) =>
								onChange({ ...range, [field]: event.target.value })
							}
						/>
					</div>
				))}
			</div>
			{error && (
				<p
					id="report-range-error"
					role="alert"
					className="basis-full text-destructive"
				>
					{error}
				</p>
			)}
		</fieldset>
	);
}
