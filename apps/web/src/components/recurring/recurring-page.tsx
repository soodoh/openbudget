import { useState } from "react";
import {
	formatMonth,
	MonthNavigator,
} from "@/components/budget/month-navigator";
import { RecurringCalendar } from "@/components/recurring/recurring-calendar";
import {
	formatDueDate,
	type OccurrenceActions,
	OccurrenceRow,
} from "@/components/recurring/recurring-occurrence-row";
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
	useUndoScheduledOccurrenceOverride,
} from "@/lib/hooks/use-recurring";
import {
	usePostScheduledOccurrence,
	useSkipScheduledOccurrence,
} from "@/lib/hooks/use-scheduled-transactions";
import { getTodayInTimezone } from "@/lib/planning/occurrences";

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
 * Whether an Editor can Enter Now: an Active schedule's occurrence, past or
 * future, that nothing yet resolves and that has no Skip or Link override.
 */
function canEnter(occurrence: RecurringOccurrenceDto): boolean {
	return (
		occurrence.scheduleStatus === "active" &&
		occurrence.status !== "skipped" &&
		occurrence.override === null &&
		occurrence.resolution === null
	);
}

/** Whether an Editor can Undo skip or Unlink: an Active schedule's override. */
function canUndo(occurrence: RecurringOccurrenceDto): boolean {
	return occurrence.scheduleStatus === "active" && occurrence.override !== null;
}

type RecurringView = "calendar" | "list";

const RECURRING_VIEWS: { id: RecurringView; label: string }[] = [
	{ id: "calendar", label: "Calendar" },
	{ id: "list", label: "List" },
];

/**
 * The top-level Recurring page: every Scheduled Transaction occurrence in
 * the viewed month, with its confirmation-gated status, narrowed by type pill
 * and totalled in a summary strip, as a Calendar or a List. Owners and
 * Editors can Enter Now, Skip, or Link an existing transaction to an
 * occurrence, and undo either override; Viewers only read.
 */
export function RecurringPage({
	budgetId,
	currency,
	timezone,
	readOnly,
}: {
	budgetId: string;
	currency: string;
	/** The budget's timezone: the page opens on its current month. */
	timezone: string;
	/** Viewer: hides Enter Now, Skip, Link, Undo skip and Unlink. */
	readOnly: boolean;
}) {
	const [month, setMonth] = useState<Month>(() =>
		monthFromDay(getTodayInTimezone(timezone)),
	);
	const [filter, setFilter] = useState<RecurringTypeFilter>("all");
	const [view, setView] = useState<RecurringView>("list");
	const { data, error } = useRecurringMonth(budgetId, month);
	const occurrences = data
		? filterRecurringOccurrences(data.occurrences, filter)
		: [];
	const skip = useSkipScheduledOccurrence(budgetId);
	const enter = usePostScheduledOccurrence(budgetId);
	const undo = useUndoScheduledOccurrenceOverride(budgetId);
	const [linking, setLinking] = useState<RecurringOccurrenceDto | null>(null);
	const actionError = enter.error ?? skip.error ?? undo.error;
	const actionsFor = (
		occurrence: RecurringOccurrenceDto,
	): OccurrenceActions | null => {
		if (readOnly) return null;
		const target = {
			scheduleId: occurrence.scheduleId,
			occurrenceDate: occurrence.dueDate,
		};
		const overridable = canOverride(occurrence);
		const actions: OccurrenceActions = {
			pending: skip.isPending || enter.isPending || undo.isPending,
			onEnter: canEnter(occurrence)
				? () => {
						skip.reset();
						undo.reset();
						enter.mutate(target);
					}
				: null,
			onSkip: overridable
				? () => {
						enter.reset();
						undo.reset();
						skip.mutate(target);
					}
				: null,
			onLink: overridable ? () => setLinking(occurrence) : null,
			onUndo: canUndo(occurrence)
				? () => {
						enter.reset();
						skip.reset();
						undo.mutate(target);
					}
				: null,
		};
		return actions.onEnter || actions.onSkip || actions.onLink || actions.onUndo
			? actions
			: null;
	};

	return (
		<div className="mx-auto max-w-4xl space-y-5">
			<div className="flex flex-wrap items-end justify-between gap-3">
				<div>
					<h1 className="text-2xl font-semibold">Recurring</h1>
					<p className="text-sm text-muted-foreground">
						Bills, income, and transfers from your Scheduled Transactions.
					</p>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<fieldset
						aria-label="View"
						className="flex min-w-0 gap-1 border-0 p-0"
					>
						{RECURRING_VIEWS.map(({ id, label }) => (
							<Button
								key={id}
								type="button"
								size="sm"
								variant={view === id ? "default" : "outline"}
								aria-pressed={view === id}
								onClick={() => setView(id)}
							>
								{label}
							</Button>
						))}
					</fieldset>
					<MonthNavigator month={month} onMonthChange={setMonth} />
				</div>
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
					) : view === "calendar" ? (
						<RecurringCalendar
							month={month}
							today={data.today}
							occurrences={occurrences}
							currency={currency}
							actionsFor={actionsFor}
						/>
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
									actions={actionsFor(occurrence)}
								/>
							))}
						</ol>
					)}
				</>
			)}
			{!readOnly && (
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
