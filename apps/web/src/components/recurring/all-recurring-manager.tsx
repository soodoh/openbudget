import { ChevronDown, ChevronRight, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { OccurrenceRow } from "@/components/recurring/recurring-occurrence-row";
import { ScheduleLifecycleActions } from "@/components/recurring/schedule-lifecycle-actions";
import { ScheduledFormDialog } from "@/components/register/scheduled-section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	type BudgetMode,
	type Month,
	SCHEDULE_STATUS_LABELS,
	SCHEDULE_STATUSES,
	type ScheduleStatus,
	scheduleAutoPostLabel,
	scheduledTransactionName,
	scheduleFrequencyLabel,
	scheduleSplitLabel,
	UNCATEGORIZED_TRANSACTION_LABELS,
} from "@/lib/contracts/common";
import type { ScheduledTransactionDto } from "@/lib/contracts/planning";
import { useAmountEditsLocked, useFormatAmount } from "@/lib/hide-amounts";
import { useAccounts } from "@/lib/hooks/use-accounts";
import { useBudgetGrid } from "@/lib/hooks/use-budget-grid";
import { useRecurringScheduleHistory } from "@/lib/hooks/use-recurring";
import {
	useScheduledTransactions,
	useUpdateScheduledTransaction,
} from "@/lib/hooks/use-scheduled-transactions";
import { useTags } from "@/lib/hooks/use-tags";
import { cn } from "@/lib/utils";

const SECTION_EMPTY_TEXT: Record<ScheduleStatus, string> = {
	active: "No active schedules.",
	paused: "No paused schedules.",
	ended: "No ended schedules.",
};

/**
 * The All Recurring tab: every Scheduled Transaction, grouped Active, Paused
 * and Ended, each with the history of occurrences it posted or had linked.
 * These are the register's own Scheduled Transaction rows, so creating,
 * editing, pausing, resuming and ending here shows in the register too.
 * Viewers only read.
 */
export function AllRecurringManager({
	budgetId,
	budgetMode,
	currency,
	timezone,
	month,
	readOnly,
}: {
	budgetId: string;
	budgetMode: BudgetMode;
	currency: string;
	timezone: string;
	/** The month whose Categories fill the editor's Category picker. */
	month: Month;
	/** Viewer: hides Add, Edit, Pause, Resume and End. */
	readOnly: boolean;
}) {
	const { data: schedules, error } = useScheduledTransactions(budgetId);
	const { data: accounts } = useAccounts(budgetId);
	const { data: tags = [] } = useTags(budgetId);
	const { data: grid } = useBudgetGrid(budgetId, month);
	const update = useUpdateScheduledTransaction(budgetId);
	const amountEditsLocked = useAmountEditsLocked(readOnly);
	const [editing, setEditing] = useState<ScheduledTransactionDto | null>(null);
	const [dialogOpen, setDialogOpen] = useState(false);
	if (amountEditsLocked && (dialogOpen || editing !== null)) {
		setDialogOpen(false);
		setEditing(null);
	}
	const canAdd =
		!amountEditsLocked && Boolean(accounts?.some(({ closed }) => !closed));
	const canEdit = !amountEditsLocked && accounts !== undefined;

	return (
		<div className="space-y-5">
			{!amountEditsLocked && (
				<div className="flex justify-end">
					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={!canAdd}
						onClick={() => {
							if (amountEditsLocked || !canAdd) return;
							setEditing(null);
							setDialogOpen(true);
						}}
					>
						<Plus aria-hidden="true" />
						Add schedule
					</Button>
				</div>
			)}
			{update.error && (
				<p role="alert" className="text-sm text-destructive">
					{update.error.message}
				</p>
			)}
			{error ? (
				<p role="alert" className="text-sm text-destructive">
					{error.message}
				</p>
			) : !schedules ? (
				<p role="status" className="text-sm text-muted-foreground">
					Loading Scheduled Transactions…
				</p>
			) : (
				SCHEDULE_STATUSES.map((status) => {
					const section = schedules.filter((s) => s.status === status);
					return (
						<section
							key={status}
							aria-labelledby={`all-recurring-${status}`}
							data-testid={`all-recurring-${status}`}
							className="space-y-2"
						>
							<h2
								id={`all-recurring-${status}`}
								className="text-sm font-semibold"
							>
								{SCHEDULE_STATUS_LABELS[status]}{" "}
								<span className="font-normal text-muted-foreground">
									({section.length})
								</span>
							</h2>
							{section.length === 0 ? (
								<p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
									{SECTION_EMPTY_TEXT[status]}
								</p>
							) : (
								<ul className="divide-y rounded-xl border bg-card">
									{section.map((schedule) => (
										<ScheduleRow
											key={schedule.id}
											budgetId={budgetId}
											budgetMode={budgetMode}
											currency={currency}
											schedule={schedule}
											readOnly={readOnly}
											amountEditsLocked={amountEditsLocked}
											canEdit={canEdit}
											pending={update.isPending}
											onEdit={() => {
												if (amountEditsLocked || !accounts) return;
												setEditing(schedule);
												setDialogOpen(true);
											}}
											onStatus={(next) => {
												update.reset();
												update.mutate({
													scheduleId: schedule.id,
													status: next,
												});
											}}
										/>
									))}
								</ul>
							)}
						</section>
					);
				})
			)}
			{!amountEditsLocked && accounts && (
				<ScheduledFormDialog
					budgetId={budgetId}
					budgetMode={budgetMode}
					accounts={accounts}
					groups={grid?.groups ?? []}
					tags={tags}
					currency={currency}
					timezone={timezone}
					schedule={editing}
					open={dialogOpen}
					onOpenChange={(open) => {
						setDialogOpen(open);
						if (!open) setEditing(null);
					}}
				/>
			)}
		</div>
	);
}

function ScheduleRow({
	budgetId,
	budgetMode,
	currency,
	schedule,
	readOnly,
	amountEditsLocked,
	canEdit,
	pending,
	onEdit,
	onStatus,
}: {
	budgetId: string;
	budgetMode: BudgetMode;
	currency: string;
	schedule: ScheduledTransactionDto;
	readOnly: boolean;
	amountEditsLocked: boolean;
	canEdit: boolean;
	pending: boolean;
	onEdit: () => void;
	onStatus: (status: ScheduleStatus) => void;
}) {
	const formatAmount = useFormatAmount();
	const [showHistory, setShowHistory] = useState(false);
	const name = scheduledTransactionName(schedule);
	const category =
		schedule.splits.length > 0
			? scheduleSplitLabel(schedule.splits.length)
			: (schedule.categoryName ??
				(schedule.transferAccountName
					? null
					: UNCATEGORIZED_TRANSACTION_LABELS[budgetMode]));
	const details = [schedule.accountName, category].filter(Boolean);
	const when =
		schedule.status === "active"
			? `Next ${schedule.nextDate}`
			: schedule.status === "ended" && schedule.endDate
				? `Ended ${schedule.endDate}`
				: null;
	const historyId = `schedule-history-${schedule.id}`;
	return (
		<li
			data-testid={`all-recurring-schedule-${schedule.id}`}
			className={cn(
				"space-y-2 px-4 py-3",
				schedule.status !== "active" && "opacity-80",
			)}
		>
			<div className="flex flex-wrap items-center gap-x-4 gap-y-2">
				<div className="min-w-0 flex-1">
					<p className="truncate font-medium">{name}</p>
					<p className="truncate text-xs text-muted-foreground">
						{details.join(" · ")}
					</p>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<Badge variant="secondary">{scheduleFrequencyLabel(schedule)}</Badge>
					<Badge variant={schedule.autoPost ? "default" : "outline"}>
						{scheduleAutoPostLabel(schedule.autoPost)}
					</Badge>
					{when && (
						<span className="text-xs text-muted-foreground">{when}</span>
					)}
				</div>
				<span className="w-28 shrink-0 text-right font-medium tabular-nums">
					{formatAmount(schedule.amount, currency)}
				</span>
				<div className="flex shrink-0 flex-wrap gap-1">
					<Button
						type="button"
						variant="ghost"
						size="sm"
						aria-expanded={showHistory}
						aria-controls={historyId}
						aria-label={`${showHistory ? "Hide" : "Show"} history of ${name}`}
						onClick={() => setShowHistory(!showHistory)}
					>
						{showHistory ? (
							<ChevronDown aria-hidden="true" />
						) : (
							<ChevronRight aria-hidden="true" />
						)}
						History
					</Button>
					{!amountEditsLocked && (
						<Button
							type="button"
							variant="ghost"
							size="sm"
							aria-label={`Edit ${name}`}
							disabled={!canEdit}
							onClick={onEdit}
						>
							<Pencil aria-hidden="true" />
							Edit
						</Button>
					)}
					{!readOnly && (
						<ScheduleLifecycleActions
							status={schedule.status}
							name={name}
							disabled={pending}
							onStatus={onStatus}
						/>
					)}
				</div>
			</div>
			{showHistory && (
				<ScheduleHistory
					id={historyId}
					budgetId={budgetId}
					scheduleId={schedule.id}
					name={name}
					currency={currency}
				/>
			)}
		</li>
	);
}

/** The occurrences a schedule posted or had linked, newest first. */
function ScheduleHistory({
	id,
	budgetId,
	scheduleId,
	name,
	currency,
}: {
	id: string;
	budgetId: string;
	scheduleId: string;
	name: string;
	currency: string;
}) {
	const { data, error } = useRecurringScheduleHistory(budgetId, scheduleId);
	return (
		<div id={id} className="rounded-lg border bg-background">
			{error ? (
				<p role="alert" className="p-3 text-sm text-destructive">
					{error.message}
				</p>
			) : !data ? (
				<p role="status" className="p-3 text-sm text-muted-foreground">
					Loading history…
				</p>
			) : data.length === 0 ? (
				<p className="p-3 text-sm text-muted-foreground">
					No posted or linked occurrences yet.
				</p>
			) : (
				<ol aria-label={`History of ${name}`} className="divide-y">
					{data.map((occurrence) => (
						<OccurrenceRow
							key={occurrence.dueDate}
							occurrence={occurrence}
							currency={currency}
							actions={null}
							includeYear
						/>
					))}
				</ol>
			)}
		</div>
	);
}
