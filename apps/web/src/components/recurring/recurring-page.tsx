import { useState } from "react";
import {
	formatMonth,
	MonthNavigator,
} from "@/components/budget/month-navigator";
import { RecurringStatusBadge } from "@/components/recurring/recurring-status-badge";
import { Button } from "@/components/ui/button";
import {
	type Month,
	monthFromDay,
	RECURRING_TYPE_FILTERS,
	type RecurringTypeFilter,
	SCHEDULE_STATUS_LABELS,
} from "@/lib/contracts/common";
import {
	filterRecurringOccurrences,
	type RecurringOccurrenceDto,
	recurringOccurrenceName,
	summarizeRecurringOccurrences,
} from "@/lib/contracts/recurring";
import { useFormatAmount, useHideAmounts } from "@/lib/hide-amounts";
import { useRecurringMonth } from "@/lib/hooks/use-recurring";
import { getTodayInTimezone } from "@/lib/planning/occurrences";

function formatDueDate(day: string): string {
	return new Intl.DateTimeFormat("en-US", {
		weekday: "short",
		month: "short",
		day: "numeric",
		timeZone: "UTC",
	}).format(new Date(`${day}T00:00:00Z`));
}

/**
 * The top-level Recurring page: every Scheduled Transaction occurrence in
 * the viewed month, with its confirmation-gated status, narrowed by type pill
 * and totalled in a summary strip. Read-only.
 */
export function RecurringPage({
	budgetId,
	currency,
	timezone,
}: {
	budgetId: string;
	currency: string;
	/** The budget's timezone: the page opens on its current month. */
	timezone: string;
}) {
	const [month, setMonth] = useState<Month>(() =>
		monthFromDay(getTodayInTimezone(timezone)),
	);
	const [filter, setFilter] = useState<RecurringTypeFilter>("all");
	const { data, error } = useRecurringMonth(budgetId, month);
	const occurrences = data
		? filterRecurringOccurrences(data.occurrences, filter)
		: [];

	return (
		<div className="mx-auto max-w-4xl space-y-5">
			<div className="flex flex-wrap items-end justify-between gap-3">
				<div>
					<h1 className="text-2xl font-semibold">Recurring</h1>
					<p className="text-sm text-muted-foreground">
						Bills, income, and transfers from your Scheduled Transactions.
					</p>
				</div>
				<MonthNavigator month={month} onMonthChange={setMonth} />
			</div>
			{error ? (
				<p role="alert" className="text-sm text-destructive">
					{error.message}
				</p>
			) : !data || data.month !== month ? (
				<p role="status" className="text-sm text-muted-foreground">
					Loading {formatMonth(month)}…
				</p>
			) : data.occurrences.length === 0 ? (
				<p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
					No Scheduled Transactions are due this month.
				</p>
			) : (
				<>
					<fieldset
						aria-label="Filter by type"
						className="flex min-w-0 flex-wrap gap-2 border-0 p-0"
					>
						{RECURRING_TYPE_FILTERS.map(({ id, label }) => (
							<Button
								key={id}
								type="button"
								size="sm"
								variant={filter === id ? "default" : "outline"}
								aria-pressed={filter === id}
								onClick={() => setFilter(id)}
							>
								{label}
							</Button>
						))}
					</fieldset>
					<SummaryStrip occurrences={occurrences} currency={currency} />
					{occurrences.length === 0 ? (
						<p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
							No Scheduled Transactions of this type are due this month.
						</p>
					) : (
						<ol
							aria-label="Scheduled occurrences"
							className="divide-y rounded-xl border bg-card"
						>
							{occurrences.map((occurrence) => (
								<OccurrenceRow
									key={`${occurrence.scheduleId}-${occurrence.dueDate}`}
									occurrence={occurrence}
									currency={currency}
								/>
							))}
						</ol>
					)}
				</>
			)}
		</div>
	);
}

/**
 * Upcoming / Paid / Missed counts and the net of the shown occurrences.
 * Hide Amounts masks the net; the counts stay visible.
 */
function SummaryStrip({
	occurrences,
	currency,
}: {
	occurrences: RecurringOccurrenceDto[];
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	const { upcoming, paid, missed, net } =
		summarizeRecurringOccurrences(occurrences);
	const stats = [
		{ key: "upcoming", label: "Upcoming", value: String(upcoming) },
		{ key: "paid", label: "Paid", value: String(paid) },
		{ key: "missed", label: "Missed", value: String(missed) },
		{
			key: "net",
			label: "Net",
			value: `${!hideAmounts && net > 0 ? "+" : ""}${formatAmount(net, currency)}`,
		},
	];
	return (
		<dl
			aria-label="Monthly summary"
			className="grid grid-cols-2 gap-3 rounded-xl border bg-card p-4 sm:grid-cols-4"
		>
			{stats.map(({ key, label, value }) => (
				<div key={key}>
					<dt className="text-xs text-muted-foreground">{label}</dt>
					<dd
						data-testid={`recurring-summary-${key}`}
						className="text-lg font-semibold tabular-nums"
					>
						{value}
					</dd>
				</div>
			))}
		</dl>
	);
}

function OccurrenceRow({
	occurrence,
	currency,
}: {
	occurrence: RecurringOccurrenceDto;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	const { delta } = occurrence;
	// Paused and Ended schedules appear only for their linked history.
	const details = [
		occurrence.accountName,
		occurrence.categoryName,
		occurrence.scheduleStatus === "active"
			? null
			: SCHEDULE_STATUS_LABELS[occurrence.scheduleStatus],
	].filter(Boolean);
	return (
		<li
			data-testid={`recurring-occurrence-${occurrence.scheduleId}-${occurrence.dueDate}`}
			className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
		>
			<time
				dateTime={occurrence.dueDate}
				className="w-24 shrink-0 text-sm text-muted-foreground"
			>
				{formatDueDate(occurrence.dueDate)}
			</time>
			<div className="min-w-0 flex-1">
				<p className="truncate font-medium">
					{recurringOccurrenceName(occurrence)}
				</p>
				<p className="truncate text-xs text-muted-foreground">
					{details.join(" · ")}
				</p>
			</div>
			<RecurringStatusBadge
				status={occurrence.status}
				awaitingConfirmation={occurrence.awaitingConfirmation}
			/>
			<div className="w-32 shrink-0 text-right tabular-nums">
				<p className="font-medium">
					{formatAmount(occurrence.expectedAmount, currency)}
				</p>
				{delta !== null && (
					<p className="text-xs text-muted-foreground">
						Changed by {!hideAmounts && delta > 0 ? "+" : ""}
						{formatAmount(delta, currency)}
					</p>
				)}
			</div>
		</li>
	);
}
