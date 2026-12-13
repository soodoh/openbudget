import { Check, SkipForward, Undo2, UserRound } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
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
	approve: "Marked reviewed",
	skip: "Skipped",
	reassign: "Reassigned",
};

/**
 * Card-by-card triage for a phone: Approve (Mark Reviewed), Skip, or Reassign,
 * one transaction at a time, with Undo for the last step. Amounts follow Hide
 * Amounts, and nothing here edits one.
 */
export function QuickReview({
	budgetId,
	currency,
	cards,
	reviewers,
	readOnly,
	loading,
}: {
	budgetId: string;
	currency: string;
	cards: readonly TransactionDto[];
	reviewers: readonly BudgetMemberDto[];
	readOnly: boolean;
	loading: boolean;
}) {
	const formatAmount = useFormatAmount();
	const bulk = useBulkTransactionAction(budgetId);
	// The deck is fixed when review starts; approved cards leave the server queue.
	const [state, setState] = useState(() => startQuickReview(cards));
	const [reassignTo, setReassignTo] = useState("");
	const [last, setLast] = useState<QuickReviewAction | null>(null);
	const card = currentCard(state);

	// A deck that arrived after the first render (the list was still loading).
	if (
		state.cards.length === 0 &&
		state.history.length === 0 &&
		cards.length > 0
	) {
		setState(startQuickReview(cards));
	}

	function act(action: QuickReviewAction) {
		const command = quickReviewCommand(
			state,
			action,
			reassignTo === "" ? null : reassignTo,
		);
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
						<CardTitle>All caught up</CardTitle>
						<CardDescription>
							{state.history.length > 0
								? `You went through ${state.history.length} transactions.`
								: "Nothing to review."}
						</CardDescription>
					</CardHeader>
				</Card>
				{undoBar}
			</div>
		);
	}

	const payee = card.payeeName ?? card.originalStatement ?? "No payee";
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
					<p className="text-sm text-muted-foreground">
						{card.categoryName ??
							(card.transferTransactionId ? "Transfer" : "Uncategorized")}
					</p>
					{card.reviewNote && <p className="text-sm">“{card.reviewNote}”</p>}
				</CardContent>
				<CardFooter className="flex-wrap gap-2">
					{!readOnly && (
						<Button
							type="button"
							disabled={bulk.isPending}
							onClick={() => act("approve")}
						>
							<Check /> Approve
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
						<select
							aria-label="Reassign to"
							className="h-8 flex-1 rounded-lg border bg-background px-2 text-sm"
							value={reassignTo}
							onChange={(event) => setReassignTo(event.target.value)}
						>
							<option value="">Anyone</option>
							{reviewers.map((member) => (
								<option key={member.userId} value={member.userId}>
									{member.name}
								</option>
							))}
						</select>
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
