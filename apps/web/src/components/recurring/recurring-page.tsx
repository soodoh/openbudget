import { FastForward, Link2 } from "lucide-react";
import { useState } from "react";
import {
	formatMonth,
	MonthNavigator,
} from "@/components/budget/month-navigator";
import { RecurringStatusBadge } from "@/components/recurring/recurring-status-badge";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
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
import {
	useLinkScheduledOccurrence,
	useRecurringLinkCandidates,
	useRecurringMonth,
} from "@/lib/hooks/use-recurring";
import { useSkipScheduledOccurrence } from "@/lib/hooks/use-scheduled-transactions";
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
 * Whether an Editor can Skip or Link the occurrence: any Active schedule's
 * occurrence, past or future, unless it is already skipped or its posted
 * ledger row resolves it.
 */
function canOverride(occurrence: RecurringOccurrenceDto): boolean {
	return (
		occurrence.scheduleStatus === "active" &&
		occurrence.status !== "skipped" &&
		occurrence.resolution?.via !== "schedule"
	);
}

/**
 * The top-level Recurring page: every Scheduled Transaction occurrence in
 * the viewed month, with its confirmation-gated status, narrowed by type pill
 * and totalled in a summary strip. Owners and Editors can Skip an occurrence
 * or Link an existing transaction to it; Viewers only read.
 */
export function RecurringPage({
	budgetId,
	currency,
	timezone,
	canEdit,
}: {
	budgetId: string;
	currency: string;
	/** The budget's timezone: the page opens on its current month. */
	timezone: string;
	/** Owner or Editor: shows Skip and Link. */
	canEdit: boolean;
}) {
	const [month, setMonth] = useState<Month>(() =>
		monthFromDay(getTodayInTimezone(timezone)),
	);
	const [filter, setFilter] = useState<RecurringTypeFilter>("all");
	const { data, error } = useRecurringMonth(budgetId, month);
	const occurrences = data
		? filterRecurringOccurrences(data.occurrences, filter)
		: [];
	const skip = useSkipScheduledOccurrence(budgetId);
	const [linking, setLinking] = useState<RecurringOccurrenceDto | null>(null);
	const actionError = skip.error;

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
			{actionError && (
				<p role="alert" className="text-sm text-destructive">
					{actionError.message}
				</p>
			)}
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
									actions={
										canEdit && canOverride(occurrence)
											? {
													pending: skip.isPending,
													onSkip: () =>
														skip.mutate({
															scheduleId: occurrence.scheduleId,
															occurrenceDate: occurrence.dueDate,
														}),
													onLink: () => setLinking(occurrence),
												}
											: null
									}
								/>
							))}
						</ol>
					)}
				</>
			)}
			{canEdit && (
				<LinkTransactionDialog
					budgetId={budgetId}
					currency={currency}
					occurrence={linking}
					onClose={() => setLinking(null)}
				/>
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

interface OccurrenceActions {
	pending: boolean;
	onSkip: () => void;
	onLink: () => void;
}

function OccurrenceRow({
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
					{linkable && (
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
				</div>
			)}
		</li>
	);
}

/** Picks a same-Payee ledger transaction to Link to one occurrence. */
function LinkTransactionDialog({
	budgetId,
	currency,
	occurrence,
	onClose,
}: {
	budgetId: string;
	currency: string;
	occurrence: RecurringOccurrenceDto | null;
	onClose: () => void;
}) {
	const formatAmount = useFormatAmount();
	const target = occurrence && {
		scheduleId: occurrence.scheduleId,
		occurrenceDate: occurrence.dueDate,
	};
	const candidates = useRecurringLinkCandidates(budgetId, target);
	const link = useLinkScheduledOccurrence(budgetId);
	const close = () => {
		link.reset();
		onClose();
	};
	return (
		<Dialog
			open={occurrence !== null}
			onOpenChange={(open) => {
				if (!open) close();
			}}
		>
			<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>Link a transaction</DialogTitle>
					{occurrence && (
						<DialogDescription>
							Choose the {occurrence.payeeName} transaction that paid{" "}
							{recurringOccurrenceName(occurrence)} due{" "}
							{formatDueDate(occurrence.dueDate)}.
						</DialogDescription>
					)}
				</DialogHeader>
				{link.error && (
					<p role="alert" className="text-sm text-destructive">
						{link.error.message}
					</p>
				)}
				{candidates.error ? (
					<p role="alert" className="text-sm text-destructive">
						{candidates.error.message}
					</p>
				) : !candidates.data ? (
					<p role="status" className="text-sm text-muted-foreground">
						Loading transactions…
					</p>
				) : candidates.data.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						No {occurrence?.payeeName} transactions near the due date can be
						linked.
					</p>
				) : (
					<ul aria-label="Transactions to link" className="divide-y">
						{candidates.data.map((candidate) => (
							<li
								key={candidate.transactionId}
								className="flex items-center gap-3 py-2"
							>
								<div className="min-w-0 flex-1 text-sm">
									<p>
										<time dateTime={candidate.date}>
											{formatDueDate(candidate.date)}
										</time>{" "}
										· {candidate.accountName}
									</p>
									{candidate.memo && (
										<p className="truncate text-xs text-muted-foreground">
											{candidate.memo}
										</p>
									)}
								</div>
								<span className="tabular-nums">
									{formatAmount(candidate.amount, currency)}
								</span>
								<Button
									size="sm"
									variant="outline"
									disabled={link.isPending || !occurrence}
									aria-label={`Link the ${formatDueDate(candidate.date)} transaction`}
									onClick={() => {
										if (!occurrence) return;
										link.mutate(
											{
												scheduleId: occurrence.scheduleId,
												occurrenceDate: occurrence.dueDate,
												transactionId: candidate.transactionId,
											},
											{ onSuccess: close },
										);
									}}
								>
									Link
								</Button>
							</li>
						))}
					</ul>
				)}
			</DialogContent>
		</Dialog>
	);
}
