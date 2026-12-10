import {
	CalendarClock,
	ChevronDown,
	ChevronRight,
	FastForward,
	Pause,
	Pencil,
	Play,
	Plus,
	RotateCcw,
	Square,
	Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { TagPicker } from "@/components/tags/tag-picker";
import { TagPillList } from "@/components/tags/tag-pill";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type { GridGroup } from "@/lib/contracts/budget";
import {
	autofillCategoryId,
	BUDGET_MODE_LABELS,
	type BudgetMode,
	crossBoundaryTransferRequiresCategory,
	isCrossBoundaryTransfer,
	isOpenTransferDestination,
	SCHEDULE_FREQUENCIES,
	SCHEDULE_FREQUENCY_LABELS,
	SCHEDULE_STATUS_LABELS,
	SCHEDULE_STATUSES,
	type ScheduleFrequency,
	type ScheduleStatus,
	scheduledTransactionName,
	UNCATEGORIZED_TRANSACTION_LABELS,
} from "@/lib/contracts/common";

import {
	type AccountSummary,
	selectablePayees,
	type TagSummary,
} from "@/lib/contracts/ledger";
import type {
	ScheduledTransactionDto,
	UpdateScheduledInput,
} from "@/lib/contracts/planning";
import { formatMinorForInput } from "@/lib/currency";
import { useFormatAmount } from "@/lib/hide-amounts";
import { usePayees } from "@/lib/hooks/use-payees";
import {
	useCreateScheduledTransaction,
	useDeleteScheduledTransaction,
	usePostScheduledOccurrence,
	useScheduledTransactions,
	useSkipScheduledOccurrence,
	useUpdateScheduledTransaction,
} from "@/lib/hooks/use-scheduled-transactions";
import { getTodayInTimezone } from "@/lib/planning/occurrences";
import { cn } from "@/lib/utils";
import { findCategoryName } from "./register-constants";
import { ScheduledSplitEditor } from "./scheduled-split-editor";
import { evaluateSplitLineAmount, type SplitLineState } from "./split-editor";
import { splitTransferRequiresCategory } from "./split-line-selects";

const NONE_VALUE = "__none__";
const RTA_VALUE = "__rta__";

interface ScheduledSectionProps {
	budgetId: string;
	budgetMode: BudgetMode;
	accounts: AccountSummary[];
	groups: GridGroup[];
	tags?: TagSummary[];
	currency: string;
	timezone: string;
	accountId?: string;
	/** Payee filter: keeps schedules that use the Payee, on the schedule or any split line. */
	payeeId?: string;
	readOnly?: boolean;
}

export function ScheduledSection({
	budgetId,
	budgetMode,
	accounts,
	groups,
	tags = [],
	currency,
	timezone,
	accountId,
	payeeId,
	readOnly = false,
}: ScheduledSectionProps) {
	const [open, setOpen] = useState(false);
	const [dialogOpen, setDialogOpen] = useState(false);
	const [editingSchedule, setEditingSchedule] =
		useState<ScheduledTransactionDto | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const formatAmount = useFormatAmount();
	if (readOnly && dialogOpen) {
		setDialogOpen(false);
		setEditingSchedule(null);
	}

	const { data: allScheduled = [] } = useScheduledTransactions(budgetId);
	const postOccurrence = usePostScheduledOccurrence(budgetId);
	const skipOccurrence = useSkipScheduledOccurrence(budgetId);
	const updateSchedule = useUpdateScheduledTransaction(budgetId);
	const deleteSchedule = useDeleteScheduledTransaction(budgetId);

	const accountById = useMemo(
		() => new Map(accounts.map((a) => [a.id, a])),
		[accounts],
	);
	const openAccounts = useMemo(
		() => accounts.filter((a) => !a.closed),
		[accounts],
	);
	const scopedAccount = accountId ? accountById.get(accountId) : undefined;
	const canAddSchedule =
		!readOnly &&
		(accountId
			? Boolean(scopedAccount && !scopedAccount.closed)
			: openAccounts.length > 0);

	const schedules = useMemo(
		() =>
			allScheduled.filter(
				(s) =>
					(!accountId || s.accountId === accountId) &&
					(!payeeId ||
						s.payeeId === payeeId ||
						s.splits.some((line) => line.payeeId === payeeId)),
			),
		[allScheduled, accountId, payeeId],
	);

	function openCreateDialog() {
		if (readOnly || !canAddSchedule) return;
		setEditingSchedule(null);
		setDialogOpen(true);
	}

	function openEditDialog(schedule: ScheduledTransactionDto) {
		if (readOnly) return;
		setEditingSchedule(schedule);
		setDialogOpen(true);
	}

	function handleEnterNow({
		id: scheduleId,
		nextDate: occurrenceDate,
	}: ScheduledTransactionDto) {
		if (readOnly) return;
		setActionError(null);
		postOccurrence.mutate(
			{ scheduleId, occurrenceDate },
			{
				onError: (err) =>
					setActionError(
						err instanceof Error
							? err.message
							: "Failed to post scheduled transaction",
					),
			},
		);
	}

	function handleSkip({
		id: scheduleId,
		nextDate: occurrenceDate,
	}: ScheduledTransactionDto) {
		if (readOnly) return;
		setActionError(null);
		skipOccurrence.mutate(
			{ scheduleId, occurrenceDate },
			{
				onError: (err) =>
					setActionError(
						err instanceof Error
							? err.message
							: "Failed to skip scheduled transaction",
					),
			},
		);
	}

	function handleStatusChange(scheduleId: string, status: ScheduleStatus) {
		if (readOnly) return;
		setActionError(null);
		updateSchedule.mutate(
			{ scheduleId, status },
			{
				onError: (err) =>
					setActionError(
						err instanceof Error
							? err.message
							: "Failed to update scheduled transaction status",
					),
			},
		);
	}

	function handleDelete(scheduleId: string) {
		if (readOnly) return;
		setActionError(null);
		deleteSchedule.mutate(scheduleId, {
			onError: (err) =>
				setActionError(
					err instanceof Error
						? err.message
						: "Failed to delete scheduled transaction",
				),
		});
	}

	const isBusy =
		postOccurrence.isPending ||
		skipOccurrence.isPending ||
		updateSchedule.isPending ||
		deleteSchedule.isPending;

	return (
		<div
			className="rounded-lg border bg-card"
			data-testid="scheduled-transactions-section"
		>
			<Collapsible open={open} onOpenChange={setOpen}>
				<div className="flex items-center justify-between gap-2 px-3 py-2">
					<CollapsibleTrigger
						render={
							<Button
								type="button"
								variant="ghost"
								size="sm"
								className="gap-1.5 font-medium"
							/>
						}
					>
						{open ? (
							<ChevronDown className="size-4" />
						) : (
							<ChevronRight className="size-4" />
						)}
						<CalendarClock className="size-4 text-muted-foreground" />
						<span>Scheduled Transactions ({schedules.length})</span>
					</CollapsibleTrigger>

					{!readOnly && (
						<Button
							type="button"
							variant="outline"
							size="xs"
							disabled={!canAddSchedule}
							onClick={openCreateDialog}
						>
							<Plus className="size-3.5" />
							Add Scheduled
						</Button>
					)}
				</div>

				<CollapsibleContent>
					<div className="border-t px-3 py-2">
						{actionError && (
							<Alert variant="destructive" className="mb-2">
								<AlertDescription>{actionError}</AlertDescription>
							</Alert>
						)}

						{schedules.length === 0 ? (
							<p className="py-3 text-center text-sm text-muted-foreground">
								No scheduled transactions yet. Add recurring bills or paychecks
								to enter them with one click.
							</p>
						) : (
							<div className="divide-y">
								{schedules.map((item) => {
									const itemAccountClosed = Boolean(
										accountById.get(item.accountId)?.closed,
									);
									const destinationClosed = Boolean(
										item.transferAccountId &&
											accountById.get(item.transferAccountId)?.closed,
									);
									const splitCount = item.splits.length;
									const splitDestinationUnavailable = item.splits.some(
										({ transferAccountId }) =>
											transferAccountId !== null &&
											accountById.get(transferAccountId)?.closed !== false,
									);
									const cannotPost =
										itemAccountClosed ||
										destinationClosed ||
										splitDestinationUnavailable;
									const transferName = item.transferAccountId
										? (item.transferAccountName ?? "Transfer account")
										: null;
									const scheduleName = transferName ?? item.payeeName;
									const isActive = item.status === "active";
									return (
										<div
											key={item.id}
											className={cn(
												"flex flex-wrap items-center justify-between gap-2 py-2 text-sm",
												!isActive && "opacity-75",
											)}
											data-testid={`scheduled-row-${item.id}`}
										>
											<div className="flex flex-wrap items-center gap-2">
												<span className="font-mono text-xs text-muted-foreground">
													{item.nextDate}
												</span>
												<Badge variant="secondary">
													{item.frequency === "custom_days" && item.intervalDays
														? `Every ${item.intervalDays}d`
														: SCHEDULE_FREQUENCY_LABELS[item.frequency]}
												</Badge>
												<Badge variant={item.autoPost ? "default" : "outline"}>
													{item.autoPost ? "Auto-post" : "Reminder only"}
												</Badge>
												{!isActive && (
													<Badge
														variant={
															item.status === "paused" ? "secondary" : "outline"
														}
													>
														{SCHEDULE_STATUS_LABELS[item.status]}
													</Badge>
												)}
												{!accountId && (
													<Badge variant="outline">
														{item.accountName}
														{itemAccountClosed ? " (Closed)" : ""}
													</Badge>
												)}
												<span className="font-medium">
													{scheduledTransactionName({
														transferAccountName:
															transferName &&
															`${transferName}${destinationClosed ? " (Closed)" : ""}`,
														payeeName: item.payeeName,
														amount: item.amount,
													})}
												</span>
												{splitCount > 0 && (
													<Badge variant="outline">Split ({splitCount})</Badge>
												)}
												{splitCount === 0 &&
													(item.categoryName || !transferName) && (
														<span className="text-xs text-muted-foreground">
															{item.categoryName ??
																UNCATEGORIZED_TRANSACTION_LABELS[budgetMode]}
														</span>
													)}
												{item.memo && (
													<span className="text-xs text-muted-foreground italic">
														— {item.memo}
													</span>
												)}
												<TagPillList tags={item.tags} size="xs" />
											</div>

											<div className="flex flex-wrap items-center gap-1.5">
												<span
													className={cn(
														"font-mono text-sm font-medium",
														item.amount < 0
															? "text-destructive"
															: "text-emerald-600 dark:text-emerald-400",
													)}
												>
													{formatAmount(item.amount, currency)}
												</span>

												{!readOnly && (
													<>
														{isActive && (
															<>
																<Button
																	type="button"
																	variant="outline"
																	size="xs"
																	disabled={isBusy || cannotPost}
																	title={
																		cannotPost
																			? "Cannot enter occurrence for a closed or unavailable account"
																			: undefined
																	}
																	onClick={() => handleEnterNow(item)}
																>
																	<Play className="size-3" />
																	Enter Now
																</Button>
																<Button
																	type="button"
																	variant="ghost"
																	size="xs"
																	disabled={isBusy}
																	onClick={() => handleSkip(item)}
																>
																	<FastForward className="size-3" />
																	Skip
																</Button>
																<Button
																	type="button"
																	variant="ghost"
																	size="xs"
																	disabled={isBusy}
																	onClick={() =>
																		handleStatusChange(item.id, "paused")
																	}
																>
																	<Pause className="size-3" />
																	Pause
																</Button>
															</>
														)}
														{!isActive && (
															<Button
																type="button"
																variant="outline"
																size="xs"
																disabled={isBusy}
																onClick={() =>
																	handleStatusChange(item.id, "active")
																}
															>
																<RotateCcw className="size-3" />
																Resume
															</Button>
														)}
														{item.status !== "ended" && (
															<Button
																type="button"
																variant="ghost"
																size="xs"
																disabled={isBusy}
																onClick={() =>
																	handleStatusChange(item.id, "ended")
																}
															>
																<Square className="size-3" />
																End
															</Button>
														)}
														<Button
															type="button"
															variant="ghost"
															size="icon-xs"
															aria-label={`Edit scheduled ${scheduleName ?? item.id}`}
															disabled={isBusy}
															onClick={() => openEditDialog(item)}
														>
															<Pencil className="size-3" />
														</Button>
														<Button
															type="button"
															variant="ghost"
															size="icon-xs"
															aria-label={`Delete scheduled ${scheduleName ?? item.id}`}
															disabled={isBusy}
															onClick={() => handleDelete(item.id)}
														>
															<Trash2 className="size-3 text-destructive" />
														</Button>
													</>
												)}
											</div>
										</div>
									);
								})}
							</div>
						)}
					</div>
				</CollapsibleContent>
			</Collapsible>

			{!readOnly && (
				<ScheduledFormDialog
					budgetId={budgetId}
					budgetMode={budgetMode}
					accounts={accounts}
					groups={groups}
					tags={tags}
					currency={currency}
					timezone={timezone}
					defaultAccountId={accountId}
					schedule={editingSchedule}
					open={dialogOpen}
					onOpenChange={setDialogOpen}
				/>
			)}
		</div>
	);
}

export interface ScheduledFormDialogProps {
	budgetId: string;
	budgetMode: BudgetMode;
	accounts: AccountSummary[];
	groups: GridGroup[];
	tags: TagSummary[];
	currency: string;
	timezone: string;
	defaultAccountId?: string;
	schedule: ScheduledTransactionDto | null;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

/** The schedule editor: the register and the All Recurring tab share it. */
export function ScheduledFormDialog({
	budgetId,
	budgetMode,
	accounts,
	groups,
	tags,
	currency,
	timezone,
	defaultAccountId,
	schedule,
	open,
	onOpenChange,
}: ScheduledFormDialogProps) {
	const openAccounts = useMemo(
		() => accounts.filter((a) => !a.closed),
		[accounts],
	);
	const { data: payees = [] } = usePayees(budgetId);
	const createSchedule = useCreateScheduledTransaction(budgetId);
	const updateSchedule = useUpdateScheduledTransaction(budgetId);

	const [selectedAccountId, setSelectedAccountId] = useState("");
	const [transferAccountId, setTransferAccountId] = useState<string | null>(
		null,
	);
	const [frequency, setFrequency] = useState<ScheduleFrequency>("monthly");
	const [intervalDays, setIntervalDays] = useState("14");
	const [nextDate, setNextDate] = useState("");
	const [endDate, setEndDate] = useState("");
	const [autoPost, setAutoPost] = useState(true);
	const [status, setStatus] = useState<ScheduleStatus>("active");
	const [payeeId, setPayeeId] = useState<string | null>(null);
	const [categoryId, setCategoryId] = useState<string | null>(null);
	const [memo, setMemo] = useState("");
	const [tagIds, setTagIds] = useState<string[]>([]);
	const [splitLines, setSplitLines] = useState<SplitLineState[]>([]);
	const [outflow, setOutflow] = useState("");
	const [inflow, setInflow] = useState("");
	const [error, setError] = useState<string | null>(null);
	const wasOpenRef = useRef(false);

	useEffect(() => {
		const justOpened = open && !wasOpenRef.current;
		wasOpenRef.current = open;
		if (!justOpened) return;

		setError(null);
		if (schedule) {
			const scheduleAccOpen = openAccounts.some(
				(a) => a.id === schedule.accountId,
			);
			setSelectedAccountId(scheduleAccOpen ? schedule.accountId : "");
			setTransferAccountId(schedule.transferAccountId);
			setFrequency(schedule.frequency);
			setIntervalDays(
				schedule.intervalDays ? String(schedule.intervalDays) : "14",
			);
			setNextDate(schedule.nextDate);
			setEndDate(schedule.endDate ?? "");
			setAutoPost(schedule.autoPost);
			setStatus(schedule.status);
			setPayeeId(schedule.payeeId);
			setCategoryId(schedule.categoryId);
			setMemo(schedule.memo ?? "");
			setTagIds(schedule.tags.map((t) => t.id));
			setSplitLines(
				schedule.splits.map((split) => ({
					id: split.id,
					categoryId: split.categoryId,
					payeeId: split.payeeId,
					transferAccountId: split.transferAccountId,
					memo: split.memo ?? "",
					outflow:
						split.amount < 0
							? formatMinorForInput(-split.amount, currency)
							: "",
					inflow:
						split.amount > 0 ? formatMinorForInput(split.amount, currency) : "",
					tagIds: split.tags.map(({ id }) => id),
					selectedTags: split.tags,
				})),
			);
			setOutflow(
				schedule.amount < 0
					? formatMinorForInput(Math.abs(schedule.amount), currency)
					: "",
			);
			setInflow(
				schedule.amount > 0
					? formatMinorForInput(schedule.amount, currency)
					: "",
			);
		} else {
			const defaultAccOpen =
				defaultAccountId && openAccounts.some((a) => a.id === defaultAccountId);
			setSelectedAccountId(
				defaultAccOpen ? defaultAccountId : (openAccounts[0]?.id ?? ""),
			);
			setTransferAccountId(null);
			setFrequency("monthly");
			setIntervalDays("14");
			setNextDate(getTodayInTimezone(timezone));
			setEndDate("");
			setAutoPost(true);
			setStatus("active");
			setPayeeId(null);
			setCategoryId(null);
			setMemo("");
			setTagIds([]);
			setSplitLines([]);
			setOutflow("");
			setInflow("");
		}
	}, [open, schedule, defaultAccountId, openAccounts, currency, timezone]);

	const selectedAccount = openAccounts.find((a) => a.id === selectedAccountId);
	const destination = accounts.find((a) => a.id === transferAccountId);
	const crossBoundary = Boolean(
		selectedAccount &&
			destination &&
			isCrossBoundaryTransfer(selectedAccount, destination),
	);
	const hasSplits = splitLines.length > 0;
	const canCategorize = !hasSplits && (!transferAccountId || crossBoundary);
	const categoryRequired =
		crossBoundary && crossBoundaryTransferRequiresCategory(budgetMode);

	const { valid: validAmount, amount } = evaluateSplitLineAmount(
		{ outflow, inflow },
		currency,
	);
	const evaluatedSplits = splitLines.map((line) => ({
		line,
		...evaluateSplitLineAmount(line, currency),
	}));
	const remaining =
		validAmount && evaluatedSplits.every(({ valid }) => valid)
			? evaluatedSplits.reduce(
					(total, split) => total - BigInt(split.amount),
					BigInt(amount),
				)
			: null;

	function handleSubmit(e: React.FormEvent) {
		e.preventDefault();
		setError(null);

		if (!selectedAccount) {
			setError("Select an open account.");
			return;
		}
		if (transferAccountId && (!destination || destination.closed)) {
			setError("Select an open transfer account.");
			return;
		}
		if (categoryRequired && !categoryId) {
			setError(
				`Select a category for this transfer in ${BUDGET_MODE_LABELS[budgetMode]}.`,
			);
			return;
		}
		if (!nextDate) {
			setError("Select a next occurrence date.");
			return;
		}

		let parsedInterval: number | null = null;
		if (frequency === "custom_days") {
			const n = Number.parseInt(intervalDays, 10);
			if (!Number.isInteger(n) || n <= 0) {
				setError("Interval days must be a positive whole number.");
				return;
			}
			parsedInterval = n;
		}

		if (!validAmount) {
			setError(
				outflow.trim()
					? "Enter a valid outflow amount."
					: "Enter a valid inflow amount.",
			);
			return;
		}
		if (hasSplits && remaining !== 0n) {
			setError("Split amounts must sum to the scheduled amount.");
			return;
		}
		for (const [index, line] of splitLines.entries()) {
			if (!line.transferAccountId) continue;
			const splitDestination = accounts.find(
				(a) => a.id === line.transferAccountId,
			);
			if (!isOpenTransferDestination(selectedAccountId, splitDestination)) {
				setError(
					`Select a different open transfer account for split ${index + 1}.`,
				);
				return;
			}
			if (
				!line.categoryId &&
				splitTransferRequiresCategory(
					budgetMode,
					selectedAccount,
					splitDestination,
				)
			) {
				setError(
					`Select a category for split ${index + 1} in ${BUDGET_MODE_LABELS[budgetMode]}.`,
				);
				return;
			}
		}

		const payload = {
			accountId: selectedAccountId,
			transferAccountId,
			frequency,
			intervalDays: parsedInterval,
			nextDate,
			endDate: endDate || null,
			autoPost,
			status,
			amount,
			payeeId: transferAccountId ? null : payeeId,
			categoryId: canCategorize ? categoryId : null,
			memo: memo.trim() || null,
			tagIds,
			splits: evaluatedSplits.map(({ line, amount }) => ({
				amount,
				categoryId: line.categoryId,
				payeeId: line.payeeId,
				transferAccountId: line.transferAccountId,
				memo: line.memo.trim() || null,
				tagIds: line.tagIds,
			})),
		};

		if (schedule) {
			const originalInterval =
				schedule.frequency === "custom_days" ? schedule.intervalDays : null;
			const originalSplits = schedule.splits.map((split) => ({
				amount: split.amount,
				categoryId: split.categoryId,
				payeeId: split.payeeId,
				transferAccountId: split.transferAccountId,
				memo: split.memo?.trim() || null,
				tagIds: split.tags.map(({ id }) => id),
			}));
			const patch: UpdateScheduledInput = {
				...(payload.accountId !== schedule.accountId && {
					accountId: payload.accountId,
				}),
				...(payload.transferAccountId !== schedule.transferAccountId && {
					transferAccountId: payload.transferAccountId,
				}),
				...(frequency !== schedule.frequency && { frequency }),
				...(payload.intervalDays !== originalInterval && {
					intervalDays: payload.intervalDays,
				}),
				...(nextDate !== schedule.nextDate && {
					nextDate,
					expectedNextDate: schedule.nextDate,
				}),
				...(payload.endDate !== schedule.endDate && {
					endDate: payload.endDate,
				}),
				...(autoPost !== schedule.autoPost && { autoPost }),
				...(status !== schedule.status && { status }),
				...(amount !== schedule.amount && { amount }),
				...(payload.payeeId !== schedule.payeeId && {
					payeeId: payload.payeeId,
				}),
				...(payload.categoryId !== schedule.categoryId && {
					categoryId: payload.categoryId,
				}),
				...(payload.memo !== (schedule.memo?.trim() || null) && {
					memo: payload.memo,
				}),
				...(JSON.stringify(tagIds) !==
					JSON.stringify(schedule.tags.map(({ id }) => id)) && { tagIds }),
				...(JSON.stringify(payload.splits) !==
					JSON.stringify(originalSplits) && { splits: payload.splits }),
			};
			updateSchedule.mutate(
				{ scheduleId: schedule.id, ...patch },
				{
					onSuccess: () => onOpenChange(false),
					onError: (err) =>
						setError(
							err instanceof Error
								? err.message
								: "Failed to update scheduled transaction",
						),
				},
			);
		} else {
			createSchedule.mutate(payload, {
				onSuccess: () => onOpenChange(false),
				onError: (err) =>
					setError(
						err instanceof Error
							? err.message
							: "Failed to create scheduled transaction",
					),
			});
		}
	}

	const isPending = createSchedule.isPending || updateSchedule.isPending;
	const selectedAccountLabel = selectedAccount?.name ?? "Select account";
	const destinationLabel = destination
		? `${destination.name}${destination.closed ? " (Closed)" : ""}`
		: "No transfer";
	const selectedPayeeLabel = payeeId
		? (payees.find((p) => p.id === payeeId)?.name ?? "None")
		: "None";
	const noCategoryLabel = transferAccountId
		? categoryRequired
			? "Select a category"
			: "Uncategorized"
		: UNCATEGORIZED_TRANSACTION_LABELS[budgetMode];
	const selectedCategoryLabel = categoryId
		? (findCategoryName(groups, categoryId) ?? noCategoryLabel)
		: noCategoryLabel;

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>
						{schedule
							? "Edit Scheduled Transaction"
							: "Add Scheduled Transaction"}
					</DialogTitle>
					<DialogDescription>
						Schedule bills, paychecks, or transfers between accounts.
					</DialogDescription>
				</DialogHeader>

				{error && (
					<Alert variant="destructive">
						<AlertDescription>{error}</AlertDescription>
					</Alert>
				)}

				<form onSubmit={handleSubmit} className="space-y-3">
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div className="space-y-1">
							<Label htmlFor="sched-account">Account</Label>
							<Select
								value={selectedAccountId || NONE_VALUE}
								onValueChange={(val) => {
									if (!val || val === NONE_VALUE) return;
									setSelectedAccountId(val);
									if (val === transferAccountId) setTransferAccountId(null);
								}}
							>
								<SelectTrigger
									id="sched-account"
									className="w-full"
									aria-label="Scheduled account"
								>
									<SelectValue>{selectedAccountLabel}</SelectValue>
								</SelectTrigger>
								<SelectContent>
									{openAccounts.map((acc) => (
										<SelectItem key={acc.id} value={acc.id}>
											{acc.name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>

						<div className="space-y-1">
							<Label htmlFor="sched-frequency">Frequency</Label>
							<Select
								value={frequency}
								onValueChange={(val) => {
									if (val) setFrequency(val as ScheduleFrequency);
								}}
							>
								<SelectTrigger id="sched-frequency" className="w-full">
									<SelectValue>
										{SCHEDULE_FREQUENCY_LABELS[frequency]}
									</SelectValue>
								</SelectTrigger>
								<SelectContent>
									{SCHEDULE_FREQUENCIES.map((freq) => (
										<SelectItem key={freq} value={freq}>
											{SCHEDULE_FREQUENCY_LABELS[freq]}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
					</div>

					{frequency === "custom_days" && (
						<div className="space-y-1">
							<Label htmlFor="sched-interval">Repeat every (days)</Label>
							<Input
								id="sched-interval"
								type="number"
								min="1"
								step="1"
								value={intervalDays}
								onChange={(e) => setIntervalDays(e.target.value)}
								required
							/>
						</div>
					)}

					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div className="space-y-1">
							<Label htmlFor="sched-next-date">Next Date</Label>
							<Input
								id="sched-next-date"
								type="date"
								value={nextDate}
								onChange={(e) => setNextDate(e.target.value)}
								required
							/>
						</div>
						<div className="space-y-1">
							<Label htmlFor="sched-end-date">End Date (optional)</Label>
							<Input
								id="sched-end-date"
								type="date"
								value={endDate}
								onChange={(e) => setEndDate(e.target.value)}
							/>
						</div>
					</div>

					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div className="space-y-1">
							<Label htmlFor="sched-status">Status</Label>
							<Select
								value={status}
								onValueChange={(val) => {
									if (val) setStatus(val as ScheduleStatus);
								}}
							>
								<SelectTrigger id="sched-status" className="w-full">
									<SelectValue>{SCHEDULE_STATUS_LABELS[status]}</SelectValue>
								</SelectTrigger>
								<SelectContent>
									{SCHEDULE_STATUSES.map((s) => (
										<SelectItem key={s} value={s}>
											{SCHEDULE_STATUS_LABELS[s]}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>

						<div className="flex flex-col justify-center gap-1 rounded-md border px-3 py-2">
							<div className="flex items-center gap-2">
								<input
									id="sched-auto-post"
									type="checkbox"
									checked={autoPost}
									onChange={(e) => setAutoPost(e.target.checked)}
									className="size-4 rounded border-input accent-primary"
								/>
								<Label htmlFor="sched-auto-post" className="cursor-pointer">
									Auto-post on due date
								</Label>
							</div>
							<p className="text-xs text-muted-foreground">
								Turn off for variable bills (like utilities) to keep this
								schedule as a reminder only.
							</p>
						</div>
					</div>

					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div className="space-y-1">
							<Label htmlFor="sched-transfer-account">Transfer Account</Label>
							<Select
								value={transferAccountId ?? NONE_VALUE}
								disabled={hasSplits}
								onValueChange={(val) =>
									setTransferAccountId(!val || val === NONE_VALUE ? null : val)
								}
							>
								<SelectTrigger id="sched-transfer-account" className="w-full">
									<SelectValue>{destinationLabel}</SelectValue>
								</SelectTrigger>
								<SelectContent>
									<SelectItem value={NONE_VALUE}>No transfer</SelectItem>
									{destination?.closed && (
										<SelectItem value={destination.id} disabled>
											{destinationLabel}
										</SelectItem>
									)}
									{openAccounts
										.filter((a) => a.id !== selectedAccountId)
										.map((a) => (
											<SelectItem key={a.id} value={a.id}>
												{a.name}
											</SelectItem>
										))}
								</SelectContent>
							</Select>
						</div>
						{!transferAccountId && (
							<div className="space-y-1">
								<Label htmlFor="sched-payee">Payee</Label>
								<Select
									value={payeeId ?? NONE_VALUE}
									onValueChange={(val) => {
										const nextPayeeId = !val || val === NONE_VALUE ? null : val;
										setPayeeId(nextPayeeId);
										if (nextPayeeId && !categoryId) {
											const found = payees.find((p) => p.id === nextPayeeId);
											const autofill = found && autofillCategoryId(found);
											if (autofill) setCategoryId(autofill);
										}
									}}
								>
									<SelectTrigger id="sched-payee" className="w-full">
										<SelectValue>{selectedPayeeLabel}</SelectValue>
									</SelectTrigger>
									<SelectContent>
										<SelectItem value={NONE_VALUE}>None</SelectItem>
										{selectablePayees(payees, payeeId).map((p) => (
											<SelectItem key={p.id} value={p.id}>
												{p.name}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>
						)}
						{canCategorize && (
							<div className="space-y-1">
								<Label htmlFor="sched-category">Category</Label>
								<Select
									value={categoryId ?? RTA_VALUE}
									onValueChange={(val) =>
										setCategoryId(!val || val === RTA_VALUE ? null : val)
									}
								>
									<SelectTrigger
										id="sched-category"
										className="w-full"
										aria-required={categoryRequired}
									>
										<SelectValue>{selectedCategoryLabel}</SelectValue>
									</SelectTrigger>
									<SelectContent>
										{!categoryRequired && (
											<SelectItem value={RTA_VALUE}>
												{noCategoryLabel}
											</SelectItem>
										)}
										{groups
											.filter((g) => !g.isHidden)
											.map((group) => (
												<SelectGroup key={group.id}>
													<SelectLabel>{group.name}</SelectLabel>
													{group.categories
														.filter((c) => !c.isHidden || c.id === categoryId)
														.map((cat) => (
															<SelectItem key={cat.id} value={cat.id}>
																{cat.name}
															</SelectItem>
														))}
												</SelectGroup>
											))}
									</SelectContent>
								</Select>
							</div>
						)}
					</div>

					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div className="space-y-1">
							<Label htmlFor="sched-outflow">Outflow ({currency})</Label>
							<Input
								id="sched-outflow"
								type="text"
								inputMode="decimal"
								placeholder="0.00"
								value={outflow}
								onChange={(e) => {
									setOutflow(e.target.value);
									if (e.target.value) setInflow("");
								}}
								className="font-mono text-right"
							/>
						</div>
						<div className="space-y-1">
							<Label htmlFor="sched-inflow">Inflow ({currency})</Label>
							<Input
								id="sched-inflow"
								type="text"
								inputMode="decimal"
								placeholder="0.00"
								value={inflow}
								onChange={(e) => {
									setInflow(e.target.value);
									if (e.target.value) setOutflow("");
								}}
								className="font-mono text-right"
							/>
						</div>
					</div>

					<div className="space-y-1">
						<Label htmlFor="sched-memo">Memo</Label>
						<Input
							id="sched-memo"
							value={memo}
							onChange={(e) => setMemo(e.target.value)}
							placeholder="Optional memo..."
						/>
					</div>

					<div className="space-y-1">
						<Label htmlFor="sched-tags">Tags</Label>
						<TagPicker
							id="sched-tags"
							tags={tags}
							selectedIds={tagIds}
							selectedTags={schedule?.tags}
							onChange={setTagIds}
							ariaLabel="Scheduled transaction tags"
							placeholder="Add tags"
						/>
					</div>

					<ScheduledSplitEditor
						lines={splitLines}
						onChange={setSplitLines}
						accounts={accounts}
						source={selectedAccount}
						budgetMode={budgetMode}
						groups={groups}
						payees={payees}
						tags={tags}
						currency={currency}
						remaining={remaining}
						disabled={transferAccountId !== null}
					/>

					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => onOpenChange(false)}
						>
							Cancel
						</Button>
						<Button
							type="submit"
							disabled={isPending || (hasSplits && remaining !== 0n)}
						>
							{isPending
								? "Saving..."
								: schedule
									? "Save Changes"
									: "Create Schedule"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
