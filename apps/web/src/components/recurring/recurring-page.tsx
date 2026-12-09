import { useState } from "react";
import {
	formatMonth,
	getCurrentMonth,
	MonthNavigator,
} from "@/components/budget/month-navigator";
import { RecurringStatusBadge } from "@/components/recurring/recurring-status-badge";
import type { Month } from "@/lib/contracts/common";
import type { RecurringOccurrenceDto } from "@/lib/contracts/recurring";
import { useFormatAmount, useHideAmounts } from "@/lib/hide-amounts";
import { useRecurringMonth } from "@/lib/hooks/use-recurring";

function occurrenceName({
	payeeName,
	transferAccountName,
	expectedAmount,
}: RecurringOccurrenceDto): string {
	if (transferAccountName) {
		return `Transfer ${expectedAmount > 0 ? "from" : "to"} ${transferAccountName}`;
	}
	return payeeName ?? "No payee";
}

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
 * the viewed month, with its confirmation-gated status. Read-only.
 */
export function RecurringPage({
	budgetId,
	currency,
}: {
	budgetId: string;
	currency: string;
}) {
	const [month, setMonth] = useState<Month>(getCurrentMonth);
	const { data, error } = useRecurringMonth(budgetId, month);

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
					No recurring transactions this month.
				</p>
			) : (
				<ol
					aria-label="Scheduled occurrences"
					className="divide-y rounded-xl border bg-card"
				>
					{data.occurrences.map((occurrence) => (
						<OccurrenceRow
							key={`${occurrence.scheduleId}-${occurrence.dueDate}`}
							occurrence={occurrence}
							currency={currency}
						/>
					))}
				</ol>
			)}
		</div>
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
	const details = [occurrence.accountName, occurrence.categoryName].filter(
		Boolean,
	);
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
				<p className="truncate font-medium">{occurrenceName(occurrence)}</p>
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
