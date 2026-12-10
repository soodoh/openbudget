import { useState } from "react";
import { Button } from "@/components/ui/button";
import { type Day, SCHEDULE_FREQUENCY_LABELS } from "@/lib/contracts/common";
import type { DetectedRecurringCandidateDto } from "@/lib/contracts/recurring";
import { useFormatAmount } from "@/lib/hide-amounts";
import { useDetectedRecurring } from "@/lib/hooks/use-recurring";

/** A candidate shows this many of its latest transactions until expanded. */
const HISTORY_PREVIEW = 6;

function formatHistoryDate(day: Day): string {
	return new Intl.DateTimeFormat("en-US", {
		month: "short",
		day: "numeric",
		year: "numeric",
		timeZone: "UTC",
	}).format(new Date(`${day}T00:00:00Z`));
}

/**
 * The Detected Recurring tab: repeating ledger patterns that no Scheduled
 * Transaction covers yet, each with its history and suggestions. Read-only.
 */
export function DetectedRecurringList({
	budgetId,
	currency,
}: {
	budgetId: string;
	currency: string;
}) {
	const { data, error } = useDetectedRecurring(budgetId);
	if (error) {
		return (
			<p role="alert" className="text-sm text-destructive">
				{error.message}
			</p>
		);
	}
	if (!data) {
		return (
			<p role="status" className="text-sm text-muted-foreground">
				Finding recurring patterns…
			</p>
		);
	}
	if (data.length === 0) {
		return (
			<p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
				No recurring patterns detected. Repeating transactions that no Scheduled
				Transaction covers will appear here.
			</p>
		);
	}
	return (
		<div className="space-y-3">
			<p className="text-sm text-muted-foreground">
				Repeating transactions found in your ledger that no Scheduled
				Transaction covers yet.
			</p>
			<ul aria-label="Detected Recurring" className="space-y-3">
				{data.map((candidate) => (
					<DetectedCandidate
						key={candidate.patternKey}
						candidate={candidate}
						currency={currency}
					/>
				))}
			</ul>
		</div>
	);
}

function DetectedCandidate({
	candidate,
	currency,
}: {
	candidate: DetectedRecurringCandidateDto;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	const [showAll, setShowAll] = useState(false);
	const { payeeName, minAmount, maxAmount, occurrences } = candidate;
	// The smaller amount first, whatever the sign.
	const [low, high] =
		Math.abs(minAmount) <= Math.abs(maxAmount)
			? [minAmount, maxAmount]
			: [maxAmount, minAmount];
	const newestFirst = [...occurrences].reverse();
	const history = showAll ? newestFirst : newestFirst.slice(0, HISTORY_PREVIEW);
	const details = [candidate.accountName, candidate.categoryName].filter(
		Boolean,
	);
	return (
		<li
			data-testid={`detected-recurring-${candidate.patternKey}`}
			className="space-y-3 rounded-xl border bg-card p-4"
		>
			<div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
				<div className="min-w-0">
					<p className="truncate font-medium">{payeeName}</p>
					<p className="truncate text-xs text-muted-foreground">
						{details.join(" · ")}
					</p>
				</div>
				<div className="text-right">
					<p className="font-medium tabular-nums">
						{low === high
							? formatAmount(low, currency)
							: `${formatAmount(low, currency)} to ${formatAmount(high, currency)}`}
					</p>
					<p className="text-xs text-muted-foreground">
						{SCHEDULE_FREQUENCY_LABELS[candidate.frequency]} ·{" "}
						{occurrences.length} transactions
					</p>
				</div>
			</div>
			<p className="text-xs text-muted-foreground">
				{candidate.suggestedAutoPost
					? "Auto-post suggested"
					: "Amounts vary: auto-post not suggested"}
			</p>
			<ul
				aria-label={`${payeeName} history`}
				className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2"
			>
				{history.map(({ transactionId, date, amount }) => (
					<li key={transactionId} className="flex justify-between gap-3">
						<time dateTime={date} className="text-muted-foreground">
							{formatHistoryDate(date)}
						</time>
						<span className="tabular-nums">
							{formatAmount(amount, currency)}
						</span>
					</li>
				))}
			</ul>
			{occurrences.length > HISTORY_PREVIEW && (
				<Button
					type="button"
					size="sm"
					variant="ghost"
					onClick={() => setShowAll((value) => !value)}
				>
					{showAll ? "Show fewer" : `Show all ${occurrences.length}`}
				</Button>
			)}
		</li>
	);
}
