import { Link } from "@tanstack/react-router";
import { ArrowRight, Check } from "lucide-react";
import { NeedsReviewBadge } from "@/components/review/needs-review-badge";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
	type BudgetMode,
	REVIEW_STATUS_LABELS,
	UNCATEGORIZED_TRANSACTION_LABELS,
} from "@/lib/contracts/common";
import type {
	DashboardRecentTransaction,
	DashboardRecentTransactionsPayload,
} from "@/lib/contracts/dashboard";
import { useFormatAmount } from "@/lib/hide-amounts";
import { useUpdateTransaction } from "@/lib/hooks/use-transactions";

function categoryLabel(
	row: DashboardRecentTransaction,
	mode: BudgetMode,
): string {
	if (row.splitCount > 0) return `Split (${row.splitCount})`;
	if (row.categoryName) return row.categoryName;
	if (row.isTransfer) return "Category not needed";
	return UNCATEGORIZED_TRANSACTION_LABELS[mode];
}

export function RecentTransactionsBand({
	payload,
	budgetId,
	mode,
	currency,
	readOnly,
}: {
	payload: DashboardRecentTransactionsPayload;
	budgetId: string;
	mode: BudgetMode;
	currency: string;
	/** Viewer: hides Mark Reviewed. */
	readOnly: boolean;
}): React.ReactElement {
	const formatAmount = useFormatAmount();
	const update = useUpdateTransaction(budgetId);

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
					Latest Transactions
				</p>
				<Link
					to="/budgets/$budgetId/accounts"
					params={{ budgetId }}
					search={{ reviewStatus: "needs_review" }}
					className={buttonVariants({ variant: "outline", size: "sm" })}
				>
					<Badge variant="secondary">{payload.needsReviewCount}</Badge>{" "}
					{REVIEW_STATUS_LABELS.needs_review} <ArrowRight />
				</Link>
			</div>

			{update.error && (
				<p role="alert" className="text-sm text-destructive">
					{update.error.message}
				</p>
			)}

			{payload.transactions.length === 0 ? (
				<p className="text-xs text-muted-foreground">No transactions yet.</p>
			) : (
				<ul
					aria-label="Latest transactions"
					className="divide-y rounded-lg border border-border"
				>
					{payload.transactions.map((row) => {
						const payee =
							row.payeeName ?? (row.isTransfer ? "Transfer" : "No Payee");
						return (
							<li
								key={row.id}
								className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
							>
								<time
									dateTime={row.date}
									className="w-24 shrink-0 font-mono text-xs text-muted-foreground"
								>
									{row.date}
								</time>
								<div className="min-w-32 flex-1">
									<p className="truncate font-medium">{payee}</p>
									<p className="truncate text-xs text-muted-foreground">
										{row.accountName} · {categoryLabel(row, mode)}
									</p>
								</div>
								{row.reviewStatus === "needs_review" ? (
									<NeedsReviewBadge transactionId={row.id} />
								) : (
									<span className="text-xs text-muted-foreground">
										{REVIEW_STATUS_LABELS.reviewed}
									</span>
								)}
								<span className="ml-auto font-mono tabular-nums">
									{formatAmount(row.amount, currency)}
								</span>
								{!readOnly &&
									!row.accountClosed &&
									row.entryKind === "normal" &&
									row.reviewStatus === "needs_review" && (
										<Button
											type="button"
											variant="secondary"
											size="xs"
											aria-label={`Mark transaction ${row.payeeName ?? row.id} as reviewed`}
											disabled={update.isPending}
											onClick={() =>
												update.mutate({
													transactionId: row.id,
													reviewStatus: "reviewed",
												})
											}
										>
											<Check aria-hidden="true" />
											Mark Reviewed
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
