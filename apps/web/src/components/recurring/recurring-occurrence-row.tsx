import { FastForward, Link2, Play } from "lucide-react";
import { RecurringStatusBadge } from "@/components/recurring/recurring-status-badge";
import { Button } from "@/components/ui/button";
import { SCHEDULE_STATUS_LABELS } from "@/lib/contracts/common";
import {
	type RecurringOccurrenceDto,
	recurringOccurrenceName,
} from "@/lib/contracts/recurring";
import { useFormatAmount, useHideAmounts } from "@/lib/hide-amounts";

export function formatDueDate(day: string): string {
	return new Intl.DateTimeFormat("en-US", {
		weekday: "short",
		month: "short",
		day: "numeric",
		timeZone: "UTC",
	}).format(new Date(`${day}T00:00:00Z`));
}

export interface OccurrenceActions {
	pending: boolean;
	/** Null when the occurrence can't be entered, skipped or linked. */
	onEnter: (() => void) | null;
	onSkip: (() => void) | null;
	onLink: (() => void) | null;
}

/** One occurrence in the List, and in the Calendar's mobile day agenda. */
export function OccurrenceRow({
	occurrence,
	currency,
	actions,
}: {
	occurrence: RecurringOccurrenceDto;
	currency: string;
	actions: OccurrenceActions | null;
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
	const name = recurringOccurrenceName(occurrence);
	const when = formatDueDate(occurrence.dueDate);
	// Only a schedule with a Payee has transactions to link.
	const linkable =
		occurrence.payeeName !== null && occurrence.transferAccountName === null;
	return (
		<li
			data-testid={`recurring-occurrence-${occurrence.scheduleId}-${occurrence.dueDate}`}
			className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
		>
			<time
				dateTime={occurrence.dueDate}
				className="w-24 shrink-0 text-sm text-muted-foreground"
			>
				{when}
			</time>
			<div className="min-w-0 flex-1">
				<p className="truncate font-medium">{name}</p>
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
			{actions && (
				<div className="flex shrink-0 gap-1">
					{actions.onEnter && (
						<Button
							variant="ghost"
							size="sm"
							aria-label={`Enter Now ${name} on ${when}`}
							disabled={actions.pending}
							onClick={actions.onEnter}
						>
							<Play aria-hidden="true" />
							Enter Now
						</Button>
					)}
					{actions.onLink && linkable && (
						<Button
							variant="ghost"
							size="sm"
							aria-label={`Link a transaction to ${name} on ${when}`}
							onClick={actions.onLink}
						>
							<Link2 aria-hidden="true" />
							Link
						</Button>
					)}
					{actions.onSkip && (
						<Button
							variant="ghost"
							size="sm"
							aria-label={`Skip ${name} on ${when}`}
							disabled={actions.pending}
							onClick={actions.onSkip}
						>
							<FastForward aria-hidden="true" />
							Skip
						</Button>
					)}
				</div>
			)}
		</li>
	);
}
