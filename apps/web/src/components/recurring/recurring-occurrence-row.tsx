import {
	FastForward,
	Link2,
	type LucideIcon,
	Pause,
	RotateCcw,
	Square,
	Undo2,
	Unlink,
} from "lucide-react";
import { RecurringStatusBadge } from "@/components/recurring/recurring-status-badge";
import { Button } from "@/components/ui/button";
import {
	RECURRING_OVERRIDE_UNDO_LABELS,
	type RecurringOccurrenceOverride,
	SCHEDULE_STATUS_LABELS,
} from "@/lib/contracts/common";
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

/**
 * What an Editor can do from one occurrence. Each handler is null when its
 * action doesn't apply. Skip, Link and Undo act on the occurrence; Pause,
 * Resume and End act on its schedule, as in the register and the All
 * Recurring tab.
 */
export interface OccurrenceActions {
	pending: boolean;
	onSkip: (() => void) | null;
	onLink: (() => void) | null;
	/** Undo skip or Unlink, by the occurrence's override. */
	onUndo: (() => void) | null;
	onPause: (() => void) | null;
	onResume: (() => void) | null;
	onEnd: (() => void) | null;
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
				<div className="flex shrink-0 flex-wrap gap-1">
					{actions.onUndo && occurrence.override && (
						<UndoOverrideButton
							override={occurrence.override}
							occurrenceLabel={`${name} on ${when}`}
							disabled={actions.pending}
							onClick={actions.onUndo}
						/>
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
					{actions.onPause && (
						<Button
							variant="ghost"
							size="sm"
							aria-label={`Pause ${name}`}
							disabled={actions.pending}
							onClick={actions.onPause}
						>
							<Pause aria-hidden="true" />
							Pause
						</Button>
					)}
					{actions.onResume && (
						<Button
							variant="ghost"
							size="sm"
							aria-label={`Resume ${name}`}
							disabled={actions.pending}
							onClick={actions.onResume}
						>
							<RotateCcw aria-hidden="true" />
							Resume
						</Button>
					)}
					{actions.onEnd && (
						<Button
							variant="ghost"
							size="sm"
							aria-label={`End ${name}`}
							disabled={actions.pending}
							onClick={actions.onEnd}
						>
							<Square aria-hidden="true" />
							End
						</Button>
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
