import { useEffect, useRef, useState } from "react";
import {
	formatDueDate,
	type OccurrenceActions,
	OccurrenceRow,
} from "@/components/recurring/recurring-occurrence-row";
import { recurringStatusStyle } from "@/components/recurring/recurring-status-badge";
import { useIsMobile } from "@/hooks/use-mobile";
import {
	DAY_OF_WEEK_LABELS,
	type Day,
	lastDayOfMonth,
	type Month,
	monthFromDay,
} from "@/lib/contracts/common";
import {
	type RecurringOccurrenceDto,
	recurringOccurrenceName,
} from "@/lib/contracts/recurring";
import { useFormatAmount, useHideAmounts } from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";

function daysOfMonth(month: Month): Day[] {
	const count = Number(lastDayOfMonth(month).slice(8));
	return Array.from(
		{ length: count },
		(_, i) => `${month}-${String(i + 1).padStart(2, "0")}`,
	);
}

function weekdayOf(day: Day): number {
	return new Date(`${day}T00:00:00Z`).getUTCDay();
}

function groupByDay(
	occurrences: RecurringOccurrenceDto[],
): Map<Day, RecurringOccurrenceDto[]> {
	const byDay = new Map<Day, RecurringOccurrenceDto[]>();
	for (const occurrence of occurrences) {
		byDay.set(occurrence.dueDate, [
			...(byDay.get(occurrence.dueDate) ?? []),
			occurrence,
		]);
	}
	return byDay;
}

/**
 * The viewed month as a day grid with an occurrence chip on each due date.
 * On narrow screens it collapses to a month strip and the selected day's
 * agenda. `occurrences` is already narrowed by the type filter.
 */
export function RecurringCalendar({
	month,
	today,
	occurrences,
	currency,
	actionsFor,
}: {
	month: Month;
	/** Today in the budget's timezone. */
	today: Day;
	occurrences: RecurringOccurrenceDto[];
	currency: string;
	/** Skip / Link for the mobile agenda's rows; null where not allowed. */
	actionsFor: (occurrence: RecurringOccurrenceDto) => OccurrenceActions | null;
}) {
	const isMobile = useIsMobile();
	const byDay = groupByDay(occurrences);
	return isMobile ? (
		<MonthStrip
			month={month}
			today={today}
			byDay={byDay}
			currency={currency}
			actionsFor={actionsFor}
		/>
	) : (
		<MonthGrid month={month} today={today} byDay={byDay} currency={currency} />
	);
}

function MonthGrid({
	month,
	today,
	byDay,
	currency,
}: {
	month: Month;
	today: Day;
	byDay: Map<Day, RecurringOccurrenceDto[]>;
	currency: string;
}) {
	const days = daysOfMonth(month);
	return (
		<div className="space-y-1">
			<div
				aria-hidden="true"
				className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground"
			>
				{DAY_OF_WEEK_LABELS.map((label) => (
					<span key={label}>{label.slice(0, 3)}</span>
				))}
			</div>
			<ol aria-label="Calendar" className="grid grid-cols-7 gap-1">
				{days.map((day, index) => (
					<li
						key={day}
						data-testid={`recurring-day-${day}`}
						aria-current={day === today ? "date" : undefined}
						style={index === 0 ? { gridColumnStart: weekdayOf(day) + 1 } : {}}
						className={cn(
							"flex min-h-24 min-w-0 flex-col gap-1 rounded-lg border bg-card p-1.5",
							day === today && "border-primary",
						)}
					>
						<span className="text-xs text-muted-foreground tabular-nums">
							<span aria-hidden="true">{Number(day.slice(8))}</span>
							<span className="sr-only">{formatDueDate(day)}</span>
						</span>
						{(byDay.get(day) ?? []).map((occurrence) => (
							<OccurrenceChip
								key={`${occurrence.scheduleId}-${occurrence.dueDate}`}
								occurrence={occurrence}
								currency={currency}
							/>
						))}
					</li>
				))}
			</ol>
		</div>
	);
}

/** An occurrence on its due date: status icon, name and amount. */
function OccurrenceChip({
	occurrence,
	currency,
}: {
	occurrence: RecurringOccurrenceDto;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	const { label, Icon, iconId, className } = recurringStatusStyle(
		occurrence.status,
		occurrence.awaitingConfirmation,
	);
	const name = recurringOccurrenceName(occurrence);
	return (
		<div
			data-testid={`recurring-chip-${occurrence.scheduleId}-${occurrence.dueDate}`}
			title={`${name}: ${label}`}
			className={cn(
				"flex min-w-0 flex-col gap-0.5 rounded-md border px-1.5 py-1 text-xs",
				className,
			)}
		>
			<span className="flex min-w-0 items-center gap-1">
				<Icon
					aria-hidden="true"
					data-testid="recurring-status-icon"
					data-icon={iconId}
					className="size-3 shrink-0"
				/>
				<span className="truncate font-medium">{name}</span>
			</span>
			<span className="sr-only">{label}</span>
			<span className="truncate tabular-nums">
				{formatAmount(occurrence.expectedAmount, currency)}
			</span>
			{occurrence.delta !== null && (
				<span className="truncate tabular-nums opacity-80">
					Changed by {!hideAmounts && occurrence.delta > 0 ? "+" : ""}
					{formatAmount(occurrence.delta, currency)}
				</span>
			)}
		</div>
	);
}

/** Today if it is in the month, else the first day with an occurrence. */
function defaultDay(
	month: Month,
	today: Day,
	byDay: Map<Day, RecurringOccurrenceDto[]>,
): Day {
	if (monthFromDay(today) === month) {
		return today;
	}
	return daysOfMonth(month).find((day) => byDay.has(day)) ?? `${month}-01`;
}

function MonthStrip({
	month,
	today,
	byDay,
	currency,
	actionsFor,
}: {
	month: Month;
	today: Day;
	byDay: Map<Day, RecurringOccurrenceDto[]>;
	currency: string;
	actionsFor: (occurrence: RecurringOccurrenceDto) => OccurrenceActions | null;
}) {
	const [picked, setPicked] = useState<Day | null>(null);
	const selected =
		picked && monthFromDay(picked) === month
			? picked
			: defaultDay(month, today, byDay);
	const agenda = byDay.get(selected) ?? [];
	const selectedRef = useRef<HTMLButtonElement>(null);
	// Scroll only when the selected day changes, not on every re-render, so a
	// Skip or a refetch doesn't yank the page or undo a manual swipe.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `selected` is the trigger, not a value read by the effect.
	useEffect(() => {
		selectedRef.current?.scrollIntoView?.({
			inline: "center",
			block: "nearest",
		});
	}, [selected]);
	return (
		<div className="space-y-3">
			<ol
				aria-label="Month strip"
				className="flex snap-x gap-1 overflow-x-auto pb-1"
			>
				{daysOfMonth(month).map((day) => {
					const count = byDay.get(day)?.length ?? 0;
					return (
						<li key={day} className="snap-start">
							<button
								type="button"
								data-testid={`recurring-strip-day-${day}`}
								aria-pressed={day === selected}
								aria-current={day === today ? "date" : undefined}
								aria-label={`${formatDueDate(day)}, ${count} due`}
								ref={day === selected ? selectedRef : undefined}
								onClick={() => setPicked(day)}
								className={cn(
									"flex w-11 flex-col items-center gap-0.5 rounded-lg border px-1 py-1.5 text-xs",
									day === selected
										? "border-primary bg-primary text-primary-foreground"
										: "bg-card",
									day === today && day !== selected && "border-primary",
								)}
							>
								<span aria-hidden="true">
									{DAY_OF_WEEK_LABELS[weekdayOf(day)].slice(0, 1)}
								</span>
								<span aria-hidden="true" className="font-medium tabular-nums">
									{Number(day.slice(8))}
								</span>
								<span
									aria-hidden="true"
									className={cn(
										"size-1.5 rounded-full",
										count > 0 ? "bg-current" : "bg-transparent",
									)}
								/>
							</button>
						</li>
					);
				})}
			</ol>
			{agenda.length === 0 ? (
				<p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
					Nothing is due on {formatDueDate(selected)}.
				</p>
			) : (
				<ol
					aria-label={`Agenda for ${formatDueDate(selected)}`}
					className="divide-y rounded-xl border bg-card"
				>
					{agenda.map((occurrence) => (
						<OccurrenceRow
							key={`${occurrence.scheduleId}-${occurrence.dueDate}`}
							occurrence={occurrence}
							currency={currency}
							actions={actionsFor(occurrence)}
						/>
					))}
				</ol>
			)}
		</div>
	);
}
