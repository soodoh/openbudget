import { Check, Layers, Smartphone } from "lucide-react";
import { useMemo, useState } from "react";
import { QuickReview } from "@/components/review/quick-review";
import {
	eligibleReviewers,
	ReviewerSelect,
} from "@/components/reviewer-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
	type BudgetMode,
	UNCATEGORIZED_TRANSACTION_LABELS,
} from "@/lib/contracts/common";
import type { TransactionDto } from "@/lib/contracts/ledger";
import type { BudgetMemberDto } from "@/lib/contracts/planning";
import { useFormatAmount } from "@/lib/hide-amounts";
import { useAccounts } from "@/lib/hooks/use-accounts";
import { useMembers } from "@/lib/hooks/use-members";
import {
	REVIEW_QUEUE_PAGE_SIZE,
	useReviewQueueRows,
	useReviewQueueSummary,
} from "@/lib/hooks/use-review-queue";
import {
	useBulkTransactionAction,
	useUpdateTransaction,
} from "@/lib/hooks/use-transactions";
import {
	groupReviewRows,
	REVIEW_GROUPING_LABELS,
	REVIEW_GROUPINGS,
	type ReviewGrouping,
	reviewQueueFilter,
	tabToReviewerScope,
} from "@/lib/review-queue";

/**
 * The Review Queue: every `Needs Review` transaction in one queue, filtered by
 * Reviewer, grouped YNAB-style, with one-click and bulk Mark Reviewed and
 * Reassign. Viewers read it but cannot change anything.
 */
export function ReviewQueuePage({
	budgetId,
	budgetMode = "zero_based",
	currency,
	currentUserId,
	readOnly,
	pageSize = REVIEW_QUEUE_PAGE_SIZE,
}: {
	budgetId: string;
	budgetMode?: BudgetMode;
	currency: string;
	currentUserId: string;
	readOnly: boolean;
	pageSize?: number;
}) {
	const members = useMembers(budgetId).data ?? [];
	const accounts = useAccounts(budgetId).data;
	const onBudgetByAccountId = useMemo(
		() =>
			accounts
				? new Map(accounts.map((account) => [account.id, account.onBudget]))
				: undefined,
		[accounts],
	);
	const reviewers = eligibleReviewers(members);
	const summary = useReviewQueueSummary(budgetId).data;
	const [tab, setTab] = useState("me");
	const [grouping, setGrouping] = useState<ReviewGrouping>("none");
	const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
	const [quick, setQuick] = useState(false);
	const reviewerScope = tabToReviewerScope(tab);
	const rows = useReviewQueueRows(
		budgetId,
		reviewQueueFilter(reviewerScope, currentUserId),
		pageSize,
	);
	const bulk = useBulkTransactionAction(budgetId);
	const [reassignTo, setReassignTo] = useState<string | null>(null);
	const transactions = useMemo(
		() => rows.data?.pages.flatMap((page) => page.transactions) ?? [],
		[rows.data],
	);
	const groups = groupReviewRows(transactions, grouping, accounts);
	const nameOf = (userId: string) =>
		members.find((member) => member.userId === userId)?.name ?? "Member";

	function toggle(id: string) {
		setSelected((current) => {
			const next = new Set(current);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	}

	function markReviewed(ids: string[]) {
		bulk.mutate(
			{
				transactionIds: ids,
				action: "set_review_status",
				reviewStatus: "reviewed",
			},
			{ onSuccess: () => setSelected(new Set()) },
		);
	}

	function reassign(ids: string[], reviewerId: string | null) {
		bulk.mutate(
			{ transactionIds: ids, action: "set_reviewer", reviewerId },
			{ onSuccess: () => setSelected(new Set()) },
		);
	}

	const count = (value: number | undefined) =>
		value === undefined ? "" : ` (${value})`;

	return (
		<div className="mx-auto max-w-5xl space-y-4">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div>
					<h1 className="text-2xl font-semibold">Review Queue</h1>
					<p className="text-sm text-muted-foreground">
						Transactions that need a second look. Marking one reviewed clears it
						from the queue.
					</p>
				</div>
				<Button
					type="button"
					variant="outline"
					onClick={() => setQuick((current) => !current)}
				>
					<Smartphone /> {quick ? "List view" : "Quick review"}
				</Button>
			</div>
			<Tabs
				value={tab}
				onValueChange={(value) => {
					setTab(String(value));
					setSelected(new Set());
				}}
			>
				<TabsList className="h-auto flex-wrap">
					<TabsTrigger value="me">
						Assigned to Me{count(summary?.assignedToMe)}
					</TabsTrigger>
					<TabsTrigger value="anyone">
						Anyone / Unassigned{count(summary?.anyone)}
					</TabsTrigger>
					{summary?.byReviewer.map(({ userId, count: n }) => (
						<TabsTrigger key={userId} value={`member:${userId}`}>
							Assigned to {nameOf(userId)} ({n})
						</TabsTrigger>
					))}
					<TabsTrigger value="all">
						All Needs Review{count(summary?.total)}
					</TabsTrigger>
				</TabsList>
			</Tabs>
			{quick ? (
				<QuickReview
					key={tab}
					budgetId={budgetId}
					budgetMode={budgetMode}
					currency={currency}
					cards={transactions}
					onBudgetByAccountId={onBudgetByAccountId}
					reviewers={reviewers}
					readOnly={readOnly}
					loading={rows.isPending}
					hasMore={rows.hasNextPage}
					loadingMore={rows.isFetchingNextPage}
					onLoadMore={() => void rows.fetchNextPage()}
				/>
			) : (
				<>
					<div className="flex flex-wrap items-center gap-2">
						<Layers className="size-4 text-muted-foreground" aria-hidden />
						{REVIEW_GROUPINGS.map((option) => (
							<Button
								key={option}
								type="button"
								size="sm"
								variant={grouping === option ? "default" : "outline"}
								aria-pressed={grouping === option}
								onClick={() => setGrouping(option)}
							>
								{REVIEW_GROUPING_LABELS[option]}
							</Button>
						))}
					</div>
					{!readOnly && selected.size > 0 && (
						<div
							role="toolbar"
							aria-label="Bulk actions"
							className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 p-2"
						>
							<span className="text-sm">{selected.size} selected</span>
							<Button
								type="button"
								size="sm"
								disabled={bulk.isPending}
								onClick={() => markReviewed([...selected])}
							>
								<Check /> Mark Reviewed
							</Button>
							<ReviewerSelect
								label="Reassign selected to"
								members={reviewers}
								value={reassignTo}
								onChange={setReassignTo}
							/>
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={bulk.isPending}
								onClick={() => reassign([...selected], reassignTo)}
							>
								Reassign
							</Button>
						</div>
					)}
					{bulk.error && (
						<p role="alert" className="text-destructive">
							{bulk.error.message}
						</p>
					)}
					{rows.isPending ? (
						<p role="status">Loading review queue…</p>
					) : rows.isError ? (
						<p role="alert" className="text-destructive">
							Unable to load the review queue.
						</p>
					) : groups.length === 0 && rows.hasNextPage ? (
						<p role="status" className="py-6 text-center text-muted-foreground">
							No matching transactions loaded yet. Load more to keep looking.
						</p>
					) : groups.length === 0 ? (
						<Card>
							<CardHeader className="py-6 text-center">
								<CardTitle>Nothing to review</CardTitle>
								<CardDescription>
									Everything here has been reviewed.
								</CardDescription>
							</CardHeader>
						</Card>
					) : (
						groups.map((group) => (
							<Card key={group.key}>
								<CardHeader>
									<CardTitle className="flex items-center gap-2">
										<h2 className="text-base">{group.label}</h2>
										<Badge variant="secondary">{group.rows.length}</Badge>
										{!readOnly && (
											<Button
												type="button"
												size="sm"
												variant="ghost"
												aria-label={`Mark all ${group.label} reviewed`}
												disabled={bulk.isPending}
												onClick={() =>
													markReviewed(group.rows.map((r) => r.id))
												}
											>
												<Check /> Mark all reviewed
											</Button>
										)}
									</CardTitle>
								</CardHeader>
								<CardContent className="p-0">
									<ul
										aria-label={`${group.label} transactions`}
										className="divide-y"
									>
										{group.rows.map((row) => (
											<QueueRow
												key={row.id}
												row={row}
												budgetId={budgetId}
												budgetMode={budgetMode}
												currency={currency}
												onBudget={
													onBudgetByAccountId?.get(row.accountId) !== false
												}
												reviewers={reviewers}
												readOnly={readOnly}
												selected={selected.has(row.id)}
												onToggle={() => toggle(row.id)}
												onMarkReviewed={() => markReviewed([row.id])}
												onReassign={(reviewerId) =>
													reassign([row.id], reviewerId)
												}
											/>
										))}
									</ul>
								</CardContent>
							</Card>
						))
					)}
					{rows.hasNextPage && (
						<div className="flex justify-center pt-1">
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={rows.isFetchingNextPage}
								onClick={() => void rows.fetchNextPage()}
							>
								{rows.isFetchingNextPage ? "Loading…" : "Load More"}
							</Button>
						</div>
					)}
				</>
			)}
		</div>
	);
}

function QueueRow({
	row,
	budgetId,
	budgetMode,
	currency,
	onBudget,
	reviewers: members,
	readOnly,
	selected,
	onToggle,
	onMarkReviewed,
	onReassign,
}: {
	row: TransactionDto;
	budgetId: string;
	budgetMode: BudgetMode;
	currency: string;
	onBudget: boolean;
	reviewers: readonly BudgetMemberDto[];
	readOnly: boolean;
	selected: boolean;
	onToggle: () => void;
	onMarkReviewed: () => void;
	onReassign: (reviewerId: string | null) => void;
}) {
	const formatAmount = useFormatAmount();
	const update = useUpdateTransaction(budgetId);
	const [note, setNote] = useState(row.reviewNote ?? "");
	const payee = row.payeeName ?? row.originalStatement ?? "No payee";
	const classification =
		row.splits.length > 0
			? `Split (${row.splits.length})`
			: (row.categoryName ??
				(row.transferTransactionId
					? "Transfer"
					: onBudget
						? UNCATEGORIZED_TRANSACTION_LABELS[budgetMode]
						: "Category not needed"));

	function saveNote() {
		if (readOnly) return;
		const next = note.trim();
		if (next === (row.reviewNote ?? "")) return;
		update.mutate({
			transactionId: row.id,
			reviewNote: next === "" ? null : next,
		});
	}

	return (
		<li className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
			{!readOnly && (
				<input
					type="checkbox"
					className="size-4 accent-primary"
					aria-label={`Select ${payee}`}
					checked={selected}
					onChange={onToggle}
				/>
			)}
			<div className="min-w-0 flex-1 basis-48">
				<p className="break-words font-medium">{payee}</p>
				<p className="text-xs text-muted-foreground">
					{row.date} · {row.accountName} · {classification}
				</p>
			</div>
			<span className="tabular-nums">{formatAmount(row.amount, currency)}</span>
			<Input
				aria-label={`Review note for ${payee}`}
				className="w-48"
				placeholder="Review note"
				value={note}
				readOnly={readOnly}
				onChange={(event) => setNote(event.target.value)}
				onBlur={saveNote}
			/>
			{readOnly ? (
				<span className="text-sm text-muted-foreground">
					{members.find((m) => m.userId === row.reviewerId)?.name ?? "Anyone"}
				</span>
			) : (
				<>
					<ReviewerSelect
						label={`Reviewer for ${payee}`}
						members={members}
						value={row.reviewerId}
						onChange={onReassign}
					/>
					<Button
						type="button"
						size="icon"
						variant="outline"
						aria-label={`Mark ${payee} reviewed`}
						onClick={onMarkReviewed}
					>
						<Check />
					</Button>
				</>
			)}
		</li>
	);
}
