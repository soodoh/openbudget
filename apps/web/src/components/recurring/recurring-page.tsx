import { useState } from "react";
import {
	formatMonth,
	MonthNavigator,
} from "@/components/budget/month-navigator";
import { AllRecurringManager } from "@/components/recurring/all-recurring-manager";
import { DetectedRecurringList } from "@/components/recurring/detected-recurring-list";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
	type BudgetMode,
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
	useUpdateScheduledTransaction,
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

type RecurringTab = "schedule" | "all" | "detected";

/**
 * The top-level Recurring page: the viewed month's Scheduled Transaction
 * occurrences (Calendar or List), the All Recurring manager that groups every
 * schedule as Active, Paused or Ended, and the Detected Recurring candidates
 * that local cadence detection finds in the ledger. Owners and Editors can
 * Enter Now, Skip or Link an occurrence and undo either override, Pause, Resume
 * or End its schedule, and create or edit schedules; Viewers only read.
 */
export function RecurringPage({
	budgetId,
	budgetMode,
	currency,
	timezone,
	readOnly,
}: {
	budgetId: string;
	budgetMode: BudgetMode;
	currency: string;
	/** The budget's timezone: the page opens on its current month. */
	timezone: string;
	/** Viewer: hides every write action. */
	readOnly: boolean;
}) {
	const [tab, setTab] = useState<RecurringTab>("schedule");
	return (
		<div className="mx-auto max-w-4xl space-y-5">
			<div>
				<h1 className="text-2xl font-semibold">Recurring</h1>
				<p className="text-sm text-muted-foreground">
					Bills, income, and transfers from your Scheduled Transactions.
				</p>
			</div>
			<Tabs
				value={tab}
				onValueChange={(value) => setTab(value as RecurringTab)}
				className="gap-5"
			>
				<TabsList aria-label="Recurring">
					<TabsTrigger value="schedule">Schedule</TabsTrigger>
					<TabsTrigger value="all">All Recurring</TabsTrigger>
					<TabsTrigger value="detected">Detected Recurring</TabsTrigger>
				</TabsList>
				<TabsContent value="schedule" className="space-y-5">
					<RecurringSchedule
						budgetId={budgetId}
						currency={currency}
						timezone={timezone}
						readOnly={readOnly}
					/>
				</TabsContent>
				<TabsContent value="all">
					<AllRecurringManager
						budgetId={budgetId}
						budgetMode={budgetMode}
						currency={currency}
						timezone={timezone}
						month={monthFromDay(getTodayInTimezone(timezone))}
						readOnly={readOnly}
					/>
				</TabsContent>
				<TabsContent value="detected">
					<DetectedRecurringList
						budgetId={budgetId}
						currency={currency}
						readOnly={readOnly}
					/>
				</TabsContent>
			</Tabs>
		</div>
	);
}

/** The viewed month's occurrences, as a Calendar or a List. */
function RecurringSchedule({
	budgetId,
	currency,
	timezone,
	readOnly,
}: {
	budgetId: string;
	currency: string;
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
	const updateSchedule = useUpdateScheduledTransaction(budgetId);
	const [linking, setLinking] = useState<RecurringOccurrenceDto | null>(null);
	const actionError =
		enter.error ?? skip.error ?? undo.error ?? updateSchedule.error;
	const actionsFor = (
		occurrence: RecurringOccurrenceDto,
	): OccurrenceActions | null => {
		if (readOnly) return null;
		const { scheduleId } = occurrence;
		const target = { scheduleId, occurrenceDate: occurrence.dueDate };
		// Only one mutation's error shows at a time.
		const resetErrors = () => {
			enter.reset();
			skip.reset();
			undo.reset();
			updateSchedule.reset();
		};
		const overridable = canOverride(occurrence);
		const undoable = canUndo(occurrence);
		return {
			pending:
				enter.isPending ||
				skip.isPending ||
				undo.isPending ||
				updateSchedule.isPending,
			onEnter: canEnter(occurrence)
				? () => {
						resetErrors();
						enter.mutate(target);
					}
				: null,
			onSkip: overridable
				? () => {
						resetErrors();
						skip.mutate(target);
					}
				: null,
			onLink: overridable ? () => setLinking(occurrence) : null,
			onUndo: undoable
				? () => {
						resetErrors();
						undo.mutate(target);
					}
				: null,
			onStatus: (status) => {
				resetErrors();
				updateSchedule.mutate({ scheduleId, status });
			},
		};
	};

	return (
		<>
			<div className="flex flex-wrap items-center justify-end gap-2">
				<fieldset aria-label="View" className="flex min-w-0 gap-1 border-0 p-0">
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
		</>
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
