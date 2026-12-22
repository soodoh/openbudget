import { Check, SkipForward, Undo2, UserRound } from "lucide-react";
import { useState } from "react";
import { ReviewerSelect } from "@/components/reviewer-select";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import {
	type BudgetMode,
	UNCATEGORIZED_TRANSACTION_LABELS,
} from "@/lib/contracts/common";
import type { TransactionDto } from "@/lib/contracts/ledger";
import type { BudgetMemberDto } from "@/lib/contracts/planning";
import { useFormatAmount } from "@/lib/hide-amounts";
import { useBulkTransactionAction } from "@/lib/hooks/use-transactions";
import {
	advanceQuickReview,
	currentCard,
	type QuickReviewAction,
	quickReviewCommand,
	startQuickReview,
	undoQuickReview,
} from "@/lib/review-queue";

const LABELS: Record<QuickReviewAction, string> = {
	mark_reviewed: "Marked reviewed",
	skip: "Skipped",
	reassign: "Reassigned",
};

/**
 * Card-by-card triage for a phone: Mark Reviewed, Skip, or Reassign, one
 * transaction at a time, with Undo for the last step. Amounts follow Hide
 * Amounts, and nothing here edits one.
 */
export function QuickReview({
	budgetId,
	budgetMode = "zero_based",
	currency,
	cards,
	onBudgetByAccountId,
	reviewers,
	readOnly,
	loading,
	hasMore = false,
	loadingMore = false,
	onLoadMore,
}: {
	budgetId: string;
	budgetMode?: BudgetMode;
	currency: string;
	cards: readonly TransactionDto[];
	onBudgetByAccountId?: ReadonlyMap<string, boolean>;
	reviewers: readonly BudgetMemberDto[];
	readOnly: boolean;
	loading: boolean;
	hasMore?: boolean;
	loadingMore?: boolean;
	onLoadMore?: () => void;
}) {
	const formatAmount = useFormatAmount();
	const bulk = useBulkTransactionAction(budgetId);
	// The deck is fixed when review starts; marked-reviewed cards leave the server queue.
	const [state, setState] = useState(() => startQuickReview(cards));
	const [reassignTo, setReassignTo] = useState<string | null>(null);
	const [last, setLast] = useState<QuickReviewAction | null>(null);
	const card = currentCard(state);

	// Append newly arrived cards (from initial load or Load More) without losing cursor or history.
	if (cards.length > 0) {
		const seen = new Set(state.cards.map((entry) => entry.id));
		const incoming = cards.filter((entry) => !seen.has(entry.id));
		if (incoming.length > 0) {
			setState({ ...state, cards: [...state.cards, ...incoming] });
		}
	}

	function act(action: QuickReviewAction) {
		const command = quickReviewCommand(state, action, reassignTo);
		const advance = () => {
			setState((current) => advanceQuickReview(current, action));
			setLast(action);
		};
		if (command === null) advance();
		else bulk.mutate(command, { onSuccess: advance });
	}

	function undo() {
		const { state: next, revert } = undoQuickReview(state);
		const apply = () => {
			setState(next);
			setLast(null);
		};
		if (revert === null) apply();
		else bulk.mutate(revert, { onSuccess: apply });
	}

	if (loading) return <p role="status">Loading review queue…</p>;
	const undoBar = last !== null && (
		<div
			role="status"
			className="flex items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm"
		>
			<span>{LABELS[last]}</span>
			<Button
				type="button"
				size="sm"
				variant="outline"
				disabled={bulk.isPending}
				onClick={undo}
			>
				<Undo2 /> Undo
			</Button>
		</div>
	);

	if (!card) {
		return (
			<div className="space-y-3">
				<Card>
					<CardHeader className="py-6 text-center">
						<CardTitle>
							{hasMore && onLoadMore ? "More to review" : "All caught up"}
						</CardTitle>
						<CardDescription>
							{hasMore && onLoadMore
								? "Load the next batch of transactions in the Review Queue."
								: state.history.length > 0
									? `You went through ${state.history.length} transactions.`
									: "Nothing to review."}
						</CardDescription>
					</CardHeader>
					{hasMore && onLoadMore && (
						<CardFooter className="justify-center">
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={loadingMore}
								onClick={onLoadMore}
							>
								{loadingMore ? "Loading…" : "Load More"}
							</Button>
						</CardFooter>
					)}
				</Card>
				{undoBar}
			</div>
		);
	}

	const payee = card.payeeName ?? card.originalStatement ?? "No payee";
	const onBudget = onBudgetByAccountId?.get(card.accountId) !== false;
	const classification =
		card.splits.length > 0
			? `Split (${card.splits.length})`
			: (card.categoryName ??
				(card.transferTransactionId
					? "Transfer"
					: onBudget
						? UNCATEGORIZED_TRANSACTION_LABELS[budgetMode]
						: "Category not needed"));
	return (
		<div className="mx-auto max-w-md space-y-3">
			<p className="text-center text-sm text-muted-foreground">
				{state.cursor + 1} of {state.cards.length}
			</p>
			<Card aria-label="Transaction to review">
				<CardHeader>
					<CardTitle className="break-words">{payee}</CardTitle>
					<CardDescription>
						{card.date} · {card.accountName}
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-1">
					<p className="text-2xl font-semibold tabular-nums">
						{formatAmount(card.amount, currency)}
					</p>
					<p className="text-sm text-muted-foreground">{classification}</p>
					{card.reviewNote && <p className="text-sm">“{card.reviewNote}”</p>}
				</CardContent>
				<CardFooter className="flex-wrap gap-2">
					{!readOnly && (
						<Button
							type="button"
							disabled={bulk.isPending}
							onClick={() => act("mark_reviewed")}
						>
							<Check /> Mark Reviewed
						</Button>
					)}
					<Button
						type="button"
						variant="outline"
						disabled={bulk.isPending}
						onClick={() => act("skip")}
					>
						<SkipForward /> Skip
					</Button>
				</CardFooter>
				{!readOnly && (
					<CardFooter className="flex-wrap gap-2 border-t">
						<UserRound className="size-4 text-muted-foreground" aria-hidden />
						<ReviewerSelect
							label="Reassign to"
							members={reviewers}
							value={reassignTo}
							onChange={setReassignTo}
							className="flex-1"
						/>
						<Button
							type="button"
							variant="outline"
							disabled={bulk.isPending}
							onClick={() => act("reassign")}
						>
							Reassign
						</Button>
					</CardFooter>
				)}
			</Card>
			{bulk.error && (
				<p role="alert" className="text-destructive">
					{bulk.error.message}
				</p>
			)}
			{undoBar}
		</div>
	);
}
