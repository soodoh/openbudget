import { Link } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { GoalLinkBadge } from "@/components/goals/goal-link-controls";
import type { ReportFigureSource } from "@/components/reports/report-figure";
import {
	formatReportDay,
	ReportError,
	useReportAmount,
} from "@/components/reports/report-layout";
import { NeedsReviewBadge } from "@/components/review/needs-review-badge";
import { TagPillList } from "@/components/tags/tag-pill";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { REVIEW_STATUS_LABELS } from "@/lib/contracts/common";
import type {
	ReportDrillDownRole,
	ReportDrillDownRow,
	ReportDrillDownTargetInput,
} from "@/lib/contracts/report-drill-down";
import type { ReportFilters } from "@/lib/contracts/report-filters";
import type { ReportPeriod } from "@/lib/contracts/report-period";
import { useReportDrillDown } from "@/lib/hooks/use-reports";
import { cn } from "@/lib/utils";

/** Names the total's sign: spending is positive, though its rows are outflows. */
const TOTAL_LABELS: Record<ReportDrillDownRole, string> = {
	income: "Income",
	expense: "Net spending",
	net_spending: "Net spending",
	net_inflow: "Net inflow",
	net_worth: "Net",
};

/**
 * The transactions behind one report figure, in the bottom part of the page. It
 * isn't modal: the report above stays usable, so another figure can replace this
 * one. Mount it anew for each figure, which takes focus and clears the search.
 */
export function DrillDownDrawer({
	budgetId,
	currency,
	period,
	filters,
	figure,
	target = figure.target,
	targetError = null,
	gone = false,
	onClose,
}: {
	budgetId: string;
	currency: string;
	period: ReportPeriod;
	filters: ReportFilters;
	figure: ReportFigureSource;
	/**
	 * The figure's current target, for a report whose data can change it; `null`
	 * while there is none.
	 */
	target?: ReportDrillDownTargetInput | null;
	/** Why there is no current target. */
	targetError?: Error | null;
	/** The report has loaded without the figure. */
	gone?: boolean;
	onClose: () => void;
}) {
	const [search, setSearch] = useState("");
	const term = search.trim();
	const {
		data,
		error: rowsError,
		hasNextPage,
		isFetchingNextPage,
		isPlaceholderData,
		fetchNextPage,
	} = useReportDrillDown(budgetId, period, filters, target, term);
	const error = targetError ?? rowsError;
	const money = useReportAmount(currency);
	const titleId = useId();
	const drawer = useRef<HTMLDivElement>(null);
	const summary = data?.pages[0];
	const rows = data?.pages.flatMap((page) => page.rows) ?? [];

	useEffect(() => {
		drawer.current?.focus({ preventScroll: true });
		// The drawer may have opened over the figure it explains, or its chart.
		const source = document.getElementById(figure.id);
		const chart = figure.chartId && document.getElementById(figure.chartId);
		if (chart) chart.scrollIntoView({ block: "nearest" });
		if (!chart || chart.contains(source)) {
			source?.scrollIntoView({ block: "nearest", inline: "nearest" });
		}
	}, [figure.id, figure.chartId]);

	return (
		<div
			ref={drawer}
			role="dialog"
			aria-labelledby={titleId}
			tabIndex={-1}
			data-slot="report-drill-down"
			onKeyDown={(event) => {
				if (event.key === "Escape") onClose();
			}}
			className="@container sticky bottom-0 z-10 mt-auto flex h-(--report-drawer-height) min-w-0 flex-col rounded-t-xl border bg-card shadow-[0_-4px_16px_rgb(0_0_0/0.12)] outline-none focus-visible:border-ring"
		>
			<div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-3 py-2">
				<h2
					id={titleId}
					className="order-1 min-w-0 flex-1 truncate text-sm font-semibold"
				>
					<span className="sr-only">Transactions for </span>
					{figure.title}
				</h2>
				{summary && (
					<p
						data-testid="drill-down-total"
						className="order-2 text-sm tabular-nums"
					>
						<span className="text-muted-foreground">
							{target?.role ? TOTAL_LABELS[target.role] : "Net"}{" "}
						</span>
						<span className="font-semibold">{money(summary.total)}</span>
					</p>
				)}
				<Button
					type="button"
					variant="ghost"
					size="icon-sm"
					aria-label="Close transactions"
					className="order-3 @xl:order-5"
					onClick={onClose}
				>
					<X aria-hidden="true" />
				</Button>
				<div className="order-4 flex w-full items-center gap-3 @xl:w-auto">
					<Input
						type="search"
						aria-label="Search these transactions"
						placeholder="Search"
						value={search}
						onChange={(event) => setSearch(event.target.value)}
						className="@xl:w-56"
					/>
					<p
						role="status"
						className="shrink-0 text-xs text-muted-foreground tabular-nums"
					>
						{summary
							? rowCountText(summary, term !== "")
							: !error && !gone && "Loading…"}
					</p>
				</div>
			</div>
			{target?.role === "net_worth" && (
				<p className="border-b px-3 py-1.5 text-xs text-muted-foreground">
					Valuation and snapshot changes have no transactions, so this total can
					differ from the change in Net Worth.
				</p>
			)}
			<div className="min-h-0 flex-1 overflow-auto">
				{gone ? (
					<p className="p-6 text-center text-sm text-muted-foreground">
						This figure isn't in the report with these dates, filters and
						grouping.
					</p>
				) : !summary ? (
					error ? (
						<div className="p-3">
							<ReportError error={error} />
						</div>
					) : (
						<div className="space-y-2 p-3">
							<Skeleton className="h-8" />
							<Skeleton className="h-8" />
						</div>
					)
				) : rows.length === 0 ? (
					<p className="p-6 text-center text-sm text-muted-foreground">
						{term
							? "No transactions match this search."
							: "No transactions are behind this figure in this period with these filters."}
					</p>
				) : (
					<DrillDownTable
						budgetId={budgetId}
						title={figure.title}
						rows={rows}
						money={money}
						stale={isPlaceholderData}
					/>
				)}
				{summary && error && (
					<div className="p-3">
						<ReportError error={error} />
					</div>
				)}
				{hasNextPage && (
					<div className="flex justify-center p-3">
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={isFetchingNextPage || isPlaceholderData}
							onClick={() => void fetchNextPage()}
						>
							{isFetchingNextPage ? "Loading..." : "Load More"}
						</Button>
					</div>
				)}
			</div>
		</div>
	);
}

function rowCountText(
	{ count, matchCount }: { count: number; matchCount: number },
	searching: boolean,
) {
	const rows = `${count} ${count === 1 ? "row" : "rows"}`;
	return searching ? `${matchCount} of ${rows}` : rows;
}

/** Columns that a narrow drawer folds into the Payee's cell. */
const wideCell = "hidden @3xl:table-cell";

function DrillDownTable({
	budgetId,
	title,
	rows,
	money,
	stale,
}: {
	budgetId: string;
	title: string;
	rows: ReportDrillDownRow[];
	money: (amount: number) => string;
	/** These rows answer the previous search. */
	stale: boolean;
}) {
	return (
		<table
			aria-busy={stale}
			className={cn("w-full text-sm", stale && "opacity-60")}
		>
			<caption className="sr-only">Transactions for {title}</caption>
			<thead className="sticky top-0 z-10 bg-muted text-left text-xs text-muted-foreground">
				<tr className="*:px-3 *:py-1.5 *:font-medium">
					<th scope="col" className={wideCell}>
						Date
					</th>
					<th scope="col" className={wideCell}>
						Account
					</th>
					<th scope="col">Payee</th>
					<th scope="col" className={wideCell}>
						Category
					</th>
					<th scope="col" className={wideCell}>
						Memo
					</th>
					<th scope="col" className="text-right">
						Amount
					</th>
					<th scope="col">
						<span className="sr-only">Register</span>
					</th>
				</tr>
			</thead>
			<tbody>
				{rows.map((row) => {
					const date = formatReportDay(row.date);
					const payee =
						row.payeeName ?? (row.isTransfer ? "Transfer" : "No Payee");
					const category = row.categoryName ?? "Uncategorized";
					return (
						<tr
							key={row.id}
							data-testid={`drill-down-row-${row.id}`}
							className="border-t *:px-3 *:py-2 *:align-top"
						>
							<td className={cn(wideCell, "whitespace-nowrap")}>{date}</td>
							<td className={cn(wideCell, "wrap-anywhere")}>
								{row.accountName}
							</td>
							<td className="wrap-anywhere">
								<div className="flex flex-wrap items-center gap-1.5">
									<span className="font-medium">{payee}</span>
									{row.reviewStatus === "needs_review" ? (
										<NeedsReviewBadge transactionId={row.id} />
									) : (
										<Badge variant="outline" className="px-1.5 text-[11px]">
											{REVIEW_STATUS_LABELS[row.reviewStatus]}
										</Badge>
									)}
									{row.goalLink && (
										<GoalLinkBadge
											fields={row.goalLink}
											goals={[
												{
													id: row.goalLink.goalId,
													name: row.goalLink.goalName,
												},
											]}
											testId={`drill-down-goal-${row.id}`}
										/>
									)}
									<TagPillList tags={row.tags} size="xs" />
								</div>
								<p className="mt-0.5 text-xs text-muted-foreground @3xl:hidden">
									{[date, row.accountName, category, row.memo]
										.filter(Boolean)
										.join(" · ")}
								</p>
							</td>
							<td className={cn(wideCell, "wrap-anywhere")}>{category}</td>
							<td
								className={cn(wideCell, "wrap-anywhere text-muted-foreground")}
							>
								{row.memo}
							</td>
							<td className="text-right whitespace-nowrap tabular-nums">
								{money(row.amount)}
							</td>
							<td className="text-right whitespace-nowrap">
								<Link
									to="/budgets/$budgetId/accounts/$accountId"
									params={{ budgetId, accountId: row.accountId }}
									search={{ transactionId: row.transactionId }}
									className="rounded-sm text-xs font-medium text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
								>
									Register →
									<span className="sr-only">
										{" "}
										for {payee}, {date}
									</span>
								</Link>
							</td>
						</tr>
					);
				})}
			</tbody>
		</table>
	);
}
