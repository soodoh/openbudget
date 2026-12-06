import type { TargetProgress } from "@/lib/contracts/budget";
import { DAY_OF_WEEK_LABELS, type Month } from "@/lib/contracts/common";
import { useFormatAmount } from "@/lib/hide-amounts";
import { weeklyTargetOccurrences } from "@/lib/planning/weekly-target";

export function WeeklyTargetWeekdayField({
	id,
	dayOfWeek,
	disabled,
	onChange,
}: {
	id: string;
	dayOfWeek: number;
	disabled: boolean;
	onChange: (dayOfWeek: number) => void;
}) {
	return (
		<label
			className="block space-y-1 text-xs text-muted-foreground"
			htmlFor={id}
		>
			<span>Weekly due day</span>
			<select
				id={id}
				className="h-8 w-full rounded-lg border border-input bg-background px-2 text-sm text-foreground"
				value={dayOfWeek}
				disabled={disabled}
				onChange={(event) => onChange(Number(event.target.value))}
			>
				{DAY_OF_WEEK_LABELS.map((label, index) => (
					<option key={label} value={index}>
						{label}
					</option>
				))}
			</select>
		</label>
	);
}

export function WeeklyTargetPreview({
	month,
	dayOfWeek,
	progress,
	targetSnoozed,
	currency,
}: {
	month: Month;
	dayOfWeek: number;
	progress: TargetProgress;
	targetSnoozed: boolean;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	const count = weeklyTargetOccurrences(month, dayOfWeek).length;
	return (
		<div
			role="status"
			aria-label="Weekly funding preview"
			className="space-y-1 text-xs text-muted-foreground"
		>
			<p>
				{count} occurrences · {formatAmount(progress.baseline, currency)} this
				month
			</p>
			{!targetSnoozed && (
				<>
					<p>{formatAmount(progress.shortfall, currency)} still needed</p>
					{progress.dueDate && (
						<p>
							First unfunded occurrence:{" "}
							<time dateTime={progress.dueDate}>{progress.dueDate}</time>
						</p>
					)}
				</>
			)}
		</div>
	);
}
