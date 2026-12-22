import {
	FastForward,
	Link2,
	type LucideIcon,
	Play,
	Undo2,
	Unlink,
} from "lucide-react";
import { RecurringStatusBadge } from "@/components/recurring/recurring-status-badge";
import { ScheduleLifecycleActions } from "@/components/recurring/schedule-lifecycle-actions";
import { Button } from "@/components/ui/button";
import {
	RECURRING_OVERRIDE_UNDO_LABELS,
	type RecurringOccurrenceOverride,
	SCHEDULE_STATUS_LABELS,
	type ScheduleStatus,
} from "@/lib/contracts/common";
import {
	isWithheldForCategory,
	type RecurringOccurrenceDto,
	recurringOccurrenceName,
	SCHEDULE_NEEDS_CATEGORY_REASON,
} from "@/lib/contracts/recurring";
import { useFormatAmount, useHideAmounts } from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";

export function formatDueDate(day: string, includeYear = false): string {
	return new Intl.DateTimeFormat("en-US", {
		weekday: "short",
		month: "short",
		day: "numeric",
		...(includeYear ? { year: "numeric" } : {}),
		timeZone: "UTC",
	}).format(new Date(`${day}T00:00:00Z`));
}

/**
 * What an Editor can do from one occurrence. Each handler is null when its
 * action doesn't apply. Skip, Link and Undo act on the occurrence; Pause,
 * Resume and End act on its schedule, as in the register and the All
 * Recurring tab.
 */
export interface OccurrenceActions {
	pending: boolean;
	onEnter: (() => void) | null;
	onSkip: (() => void) | null;
	onLink: (() => void) | null;
	/** Undo skip or Unlink, by the occurrence's override. */
	onUndo: (() => void) | null;
	/** Pause, Resume or End the occurrence's schedule. */
	onStatus: ((status: ScheduleStatus) => void) | null;
}

/** One occurrence in the List, the Calendar's mobile day agenda, or schedule history. */
export function OccurrenceRow({
	occurrence,
	currency,
	actions,
	includeYear = false,
}: {
	occurrence: RecurringOccurrenceDto;
	currency: string;
	actions: OccurrenceActions | null;
	includeYear?: boolean;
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
	const when = formatDueDate(occurrence.dueDate, includeYear);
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
				className={cn(
					"shrink-0 text-sm text-muted-foreground",
					includeYear ? "w-36" : "w-24",
				)}
			>
				{when}
			</time>
			<div className="min-w-0 flex-1">
				<p className="truncate font-medium">{name}</p>
				<p className="truncate text-xs text-muted-foreground">
					{details.join(" · ")}
				</p>
				{actions && isWithheldForCategory(occurrence) && (
					<p className="text-xs text-muted-foreground">
						{SCHEDULE_NEEDS_CATEGORY_REASON}
					</p>
				)}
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
				<div className="flex shrink-0 flex-wrap gap-1">
					{actions.onUndo && occurrence.override && (
						<UndoOverrideButton
							override={occurrence.override}
							occurrenceLabel={`${name} on ${when}`}
							disabled={actions.pending}
							onClick={actions.onUndo}
						/>
					)}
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
					{linkable && actions.onLink && (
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
					{actions.onStatus && (
						<ScheduleLifecycleActions
							status={occurrence.scheduleStatus}
							name={name}
							disabled={actions.pending}
							onStatus={actions.onStatus}
						/>
					)}
				</div>
			)}
		</li>
	);
}

const UNDO_OVERRIDE_ICONS: Record<RecurringOccurrenceOverride, LucideIcon> = {
	skipped: Undo2,
	linked: Unlink,
};

/** Undo skip or Unlink, by the occurrence's override. */
function UndoOverrideButton({
	override,
	occurrenceLabel,
	disabled,
	onClick,
}: {
	override: RecurringOccurrenceOverride;
	/** Names the occurrence in the accessible name, e.g. "Rent on Mar 1". */
	occurrenceLabel: string;
	disabled: boolean;
	onClick: () => void;
}) {
	const Icon = UNDO_OVERRIDE_ICONS[override];
	const label = RECURRING_OVERRIDE_UNDO_LABELS[override];
	return (
		<Button
			variant="ghost"
			size="sm"
			aria-label={`${label} ${occurrenceLabel}`}
			disabled={disabled}
			onClick={onClick}
		>
			<Icon aria-hidden="true" />
			{label}
		</Button>
	);
}
