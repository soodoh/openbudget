import { useId } from "react";
import { ReportFigure } from "@/components/reports/report-figure";
import {
	ReportBody,
	ReportChart,
	ReportEmpty,
	ReportError,
	ReportLoading,
	type ReportProps,
	ReportStats,
	ReportTable,
	useReportAmount,
} from "@/components/reports/report-layout";
import type { PositiveInflowCategory } from "@/lib/contracts/planning";
import { formatReportPercent } from "@/lib/contracts/report-presentation";
import { useSpendingBreakdown } from "@/lib/hooks/use-reports";

export function SpendingBreakdown({
	budgetId,
	currency,
	period,
	filters,
	filtered,
	comparison,
	onIncludeSpendFromGoal,
}: ReportProps) {
	const { data, error } = useSpendingBreakdown(
		budgetId,
		period,
		filters,
		comparison,
	);
	const formatAmount = useReportAmount(currency);
	if (error) return <ReportError error={error} />;
	if (!data) return <ReportLoading />;
	const inflows = (
		<PositiveInflows
			categories={data.positiveInflowCategories}
			formatAmount={formatAmount}
		/>
	);
	if (!data.items.length || data.total === 0)
		return (
			<ReportBody range={data}>
				<ReportEmpty
					onIncludeSpendFromGoal={
						data.spendFromGoalHidden && onIncludeSpendFromGoal
					}
				>
					{filtered
						? "No spending matches the filters in this date range."
						: "No spending in this date range."}
				</ReportEmpty>
				{inflows}
			</ReportBody>
		);

	const items = [...data.items].sort((a, b) => b.amount - a.amount);
	const rows = items.map((item) => {
		const name = item.categoryName ?? "Uncategorized";
		const amount = formatAmount(item.amount);
		return {
			key: item.categoryId,
			name,
			amount,
			figure: (place: "chart" | "table") => (
				<ReportFigure
					id={`spending-${place}-${item.categoryId ?? "uncategorized"}`}
					title={name}
					target={{
						role: "expense",
						filters: { include: { categoryIds: [item.categoryId] } },
					}}
					amount={item.amount}
				>
					{amount}
				</ReportFigure>
			),
			share: item.amount / data.total,
		};
	});

	return (
		<ReportBody range={data}>
			<ReportStats
				comparison={data.comparison}
				currency={currency}
				stats={[
					{
						label: "Total Spending",
						measure: { figure: ({ total }) => total, better: "lower" },
						value: (
							<ReportFigure
								id="spending-total"
								title="Total Spending"
								target={{ role: "net_spending" }}
								amount={data.total}
							>
								{formatAmount(data.total)}
							</ReportFigure>
						),
					},
				]}
			/>
			<ReportChart title="Spending by category">
				<ul className="space-y-3" aria-label="Category shares of spending">
					{rows.map(({ key, name, share, amount, figure }) => (
						<li key={key ?? ""} className="space-y-1.5">
							<div className="flex justify-between gap-3 text-sm">
								<span>{name}</span>
								<div className="flex flex-wrap justify-end gap-x-3 tabular-nums">
									<span className="text-muted-foreground">
										{formatReportPercent(share)}
									</span>
									{figure("chart")}
								</div>
							</div>
							<div
								aria-hidden="true"
								data-testid="spending-bar-track"
								className="h-2 overflow-hidden rounded-full bg-muted"
							>
								<div
									data-testid="spending-bar"
									className="h-full rounded-full bg-primary"
									style={{ width: `${share * 100}%` }}
									title={amount}
								/>
							</div>
						</li>
					))}
				</ul>
			</ReportChart>
			<ReportTable
				title="Ranked spending categories"
				columns={["Category", "Share", "Amount"]}
				rows={rows.map(({ key, name, share, figure }) => ({
					key,
					cells: [name, formatReportPercent(share), figure("table")],
				}))}
			/>
			{inflows}
		</ReportBody>
	);
}

/** The Categories refunded more than they spent, apart from spending. */
function PositiveInflows({
	categories,
	formatAmount,
}: {
	categories: PositiveInflowCategory[];
	formatAmount: (amount: number) => string;
}) {
	const headingId = useId();
	if (!categories.length) return null;
	return (
		<section aria-labelledby={headingId} className="space-y-2">
			<h2 id={headingId} className="font-semibold">
				Positive Inflow Categories
			</h2>
			<p className="text-sm text-muted-foreground">
				These Categories were refunded more than they spent. They are left out
				of Total Spending, the bars and the shares, so Total Spending can differ
				from Income vs. Expense, which nets refunds across Categories.
			</p>
			<ReportTable
				title="Positive Inflow Categories"
				columns={["Category", "Category Group", "Net inflow"]}
				rows={categories.map(
					({ categoryId, categoryName, groupName, amount }) => ({
						key: categoryId,
						cells: [
							categoryName,
							groupName,
							<ReportFigure
								key={categoryId}
								id={`spending-inflow-${categoryId}`}
								title={categoryName}
								target={{
									role: "net_inflow",
									filters: { include: { categoryIds: [categoryId] } },
								}}
								amount={amount}
							>
								{formatAmount(amount)}
							</ReportFigure>,
						],
					}),
				)}
			/>
		</section>
	);
}
