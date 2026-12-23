import { Link } from "@tanstack/react-router";
import { ArrowRight, Play } from "lucide-react";
import { formatDueDate } from "@/components/recurring/recurring-occurrence-row";
import { RecurringStatusBadge } from "@/components/recurring/recurring-status-badge";
import { Button, buttonVariants } from "@/components/ui/button";
import type { DashboardUpcomingRecurringPayload } from "@/lib/contracts/dashboard";
import {
	canEnterOccurrence,
	isWithheldForCategory,
	recurringOccurrenceName,
	SCHEDULE_NEEDS_CATEGORY_REASON,
} from "@/lib/contracts/recurring";
import { useAmountEditsLocked, useFormatAmount } from "@/lib/hide-amounts";
import { usePostScheduledOccurrence } from "@/lib/hooks/use-scheduled-transactions";

export function UpcomingRecurringBand({
	payload,
	budgetId,
	currency,
	readOnly,
}: {
	payload: DashboardUpcomingRecurringPayload;
	budgetId: string;
	currency: string;
	/** Viewer: hides Enter Now. */
	readOnly: boolean;
}): React.ReactElement {
	const formatAmount = useFormatAmount();
	// Enter Now posts an amount, so Hide Amounts locks it as the register does.
	const locked = useAmountEditsLocked(readOnly);
	const enter = usePostScheduledOccurrence(budgetId);

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div>
					<p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
						Total Due · through {formatDueDate(payload.through)}
					</p>
					<p className="font-mono text-2xl font-bold tabular-nums">
						{formatAmount(payload.totalDue, currency)}
					</p>
				</div>
				<Link
					to="/budgets/$budgetId/recurring"
					params={{ budgetId }}
					className={buttonVariants({ variant: "outline", size: "sm" })}
				>
					Recurring <ArrowRight />
				</Link>
			</div>

			{enter.error && (
				<p role="alert" className="text-sm text-destructive">
					{enter.error.message}
				</p>
			)}

			{payload.occurrences.length === 0 ? (
				<p className="text-xs text-muted-foreground">
					No missed or upcoming Scheduled Transactions.
				</p>
			) : (
				<ul
					aria-label="Missed and upcoming Scheduled Transactions"
					className="@container max-h-96 divide-y overflow-y-auto rounded-lg border border-border"
				>
					{payload.occurrences.map((occurrence) => {
						const { scheduleId, dueDate } = occurrence;
						const name = recurringOccurrenceName(occurrence);
						const when = formatDueDate(dueDate);
						// Wide enough, the badge and Enter Now take a second row, which
						// leaves the first to the names.
						return (
							<li
								key={`${scheduleId}-${dueDate}`}
								className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm @md:grid @md:grid-cols-[6rem_minmax(0,1fr)_auto]"
							>
								<time
									dateTime={dueDate}
									className="w-24 shrink-0 text-xs text-muted-foreground"
								>
									{when}
								</time>
								<div className="min-w-32 flex-1">
									<p className="truncate font-medium">{name}</p>
									<p className="truncate text-xs text-muted-foreground">
										{[occurrence.accountName, occurrence.categoryName]
											.filter(Boolean)
											.join(" · ")}
									</p>
									{!locked && isWithheldForCategory(occurrence) && (
										<p className="text-xs text-muted-foreground">
											{SCHEDULE_NEEDS_CATEGORY_REASON}
										</p>
									)}
								</div>
								<span className="flex @md:col-start-2 @md:row-start-2">
									<RecurringStatusBadge
										status={occurrence.status}
										awaitingConfirmation={occurrence.awaitingConfirmation}
									/>
								</span>
								<span className="ml-auto font-mono tabular-nums @md:col-start-3 @md:row-start-1">
									{formatAmount(occurrence.expectedAmount, currency)}
								</span>
								{!locked && canEnterOccurrence(occurrence) && (
									<Button
										type="button"
										variant="ghost"
										size="sm"
										className="@md:col-start-3 @md:row-start-2 @md:justify-self-end"
										aria-label={`Enter Now ${name} on ${when}`}
										disabled={enter.isPending}
										onClick={() =>
											enter.mutate({ scheduleId, occurrenceDate: dueDate })
										}
									>
										<Play aria-hidden="true" />
										Enter Now
									</Button>
								)}
							</li>
						);
					})}
				</ul>
			)}
		</div>
	);
}
