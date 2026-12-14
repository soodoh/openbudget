import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	type Day,
	DETECTED_RECURRING_FREQUENCIES,
	type DetectedRecurringFrequency,
	SCHEDULE_FREQUENCY_LABELS,
} from "@/lib/contracts/common";
import type { DetectedRecurringCandidateDto } from "@/lib/contracts/recurring";
import { useFormatAmount } from "@/lib/hide-amounts";
import {
	useDetectedRecurring,
	useDismissDetectedRecurring,
	usePromoteDetectedRecurring,
} from "@/lib/hooks/use-recurring";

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
 * Transaction covers yet, each with its history and suggestions. Owners and
 * Editors can Add to Recurring or Dismiss a candidate; Viewers only read.
 */
export function DetectedRecurringList({
	budgetId,
	currency,
	readOnly,
}: {
	budgetId: string;
	currency: string;
	/** Viewer: hides Add to Recurring and Dismiss. */
	readOnly: boolean;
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
						budgetId={budgetId}
						candidate={candidate}
						currency={currency}
						readOnly={readOnly}
					/>
				))}
			</ul>
		</div>
	);
}

function DetectedCandidate({
	budgetId,
	candidate,
	currency,
	readOnly,
}: {
	budgetId: string;
	candidate: DetectedRecurringCandidateDto;
	currency: string;
	readOnly: boolean;
}) {
	const formatAmount = useFormatAmount();
	const [showAll, setShowAll] = useState(false);
	const [adding, setAdding] = useState(false);
	const dismiss = useDismissDetectedRecurring(budgetId);
	const { payeeName, minAmount, maxAmount, history } = candidate;
	// The smaller amount first, whatever the sign.
	const [low, high] =
		Math.abs(minAmount) <= Math.abs(maxAmount)
			? [minAmount, maxAmount]
			: [maxAmount, minAmount];
	const newestFirst = [...history].reverse();
	const shown = showAll ? newestFirst : newestFirst.slice(0, HISTORY_PREVIEW);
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
						{SCHEDULE_FREQUENCY_LABELS[candidate.frequency]} · {history.length}{" "}
						transactions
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
				{shown.map(({ transactionId, date, amount }) => (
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
			{history.length > HISTORY_PREVIEW && (
				<Button
					type="button"
					size="sm"
					variant="ghost"
					onClick={() => setShowAll((value) => !value)}
				>
					{showAll ? "Show fewer" : `Show all ${history.length}`}
				</Button>
			)}
			{!readOnly && adding && (
				<PromoteForm
					budgetId={budgetId}
					candidate={candidate}
					onDone={() => setAdding(false)}
				/>
			)}
			{!readOnly && !adding && (
				<div className="flex flex-wrap items-center gap-2">
					<Button type="button" size="sm" onClick={() => setAdding(true)}>
						Add to Recurring
					</Button>
					<Button
						type="button"
						size="sm"
						variant="ghost"
						disabled={dismiss.isPending}
						onClick={() => dismiss.mutate({ patternKey: candidate.patternKey })}
					>
						Dismiss
					</Button>
					{dismiss.error && (
						<p role="alert" className="text-sm text-destructive">
							{dismiss.error.message}
						</p>
					)}
				</div>
			)}
		</li>
	);
}

/**
 * Promotes a candidate into a Scheduled Transaction. The frequency and
 * `autoPost` start at the suggestions; the rest comes from the candidate.
 */
function PromoteForm({
	budgetId,
	candidate,
	onDone,
}: {
	budgetId: string;
	candidate: DetectedRecurringCandidateDto;
	onDone: () => void;
}) {
	const id = useId();
	const [frequency, setFrequency] = useState<DetectedRecurringFrequency>(
		candidate.frequency,
	);
	const [autoPost, setAutoPost] = useState(candidate.suggestedAutoPost);
	const promote = usePromoteDetectedRecurring(budgetId);
	return (
		<form
			aria-label={`Add ${candidate.payeeName} to Recurring`}
			className="space-y-3 rounded-lg border bg-muted/30 p-3"
			onSubmit={(event) => {
				event.preventDefault();
				promote.mutate({
					patternKey: candidate.patternKey,
					frequency,
					autoPost,
				});
			}}
		>
			<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
				<div className="space-y-1">
					<Label htmlFor={`${id}-frequency`}>Frequency</Label>
					<Select
						value={frequency}
						onValueChange={(value) => {
							if (value) setFrequency(value as DetectedRecurringFrequency);
						}}
					>
						<SelectTrigger id={`${id}-frequency`} className="w-full">
							<SelectValue>{SCHEDULE_FREQUENCY_LABELS[frequency]}</SelectValue>
						</SelectTrigger>
						<SelectContent>
							{DETECTED_RECURRING_FREQUENCIES.map((option) => (
								<SelectItem key={option} value={option}>
									{SCHEDULE_FREQUENCY_LABELS[option]}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				<div className="flex items-center gap-2 self-end pb-1">
					<input
						id={`${id}-auto-post`}
						type="checkbox"
						checked={autoPost}
						onChange={(event) => setAutoPost(event.target.checked)}
						className="size-4 rounded border-input accent-primary"
					/>
					<Label htmlFor={`${id}-auto-post`} className="cursor-pointer">
						Auto-post on due date
					</Label>
				</div>
			</div>
			{promote.error && (
				<p role="alert" className="text-sm text-destructive">
					{promote.error.message}
				</p>
			)}
			<div className="flex gap-2">
				<Button type="submit" size="sm" disabled={promote.isPending}>
					Add schedule
				</Button>
				<Button
					type="button"
					size="sm"
					variant="ghost"
					disabled={promote.isPending}
					onClick={onDone}
				>
					Cancel
				</Button>
			</div>
		</form>
	);
}
