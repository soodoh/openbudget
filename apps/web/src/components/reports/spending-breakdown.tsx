import { ReportFigure } from "@/components/reports/report-figure";
import {
	formatReportPercent,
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
import { useSpendingBreakdown } from "@/lib/hooks/use-reports";

export function SpendingBreakdown({
	budgetId,
	currency,
	period,
	filters,
	filtered,
}: ReportProps) {
	const { data, error } = useSpendingBreakdown(budgetId, period, filters);
	const formatAmount = useReportAmount(currency);
	if (error) return <ReportError error={error} />;
	if (!data) return <ReportLoading />;
	if (!data.items.length || data.total === 0)
		return (
			<ReportBody range={data}>
				<ReportEmpty>
					{filtered
						? "No spending matches the filters in this date range."
						: "No spending in this date range."}
				</ReportEmpty>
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
				stats={[
					{
						label: "Total Spending",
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
		</ReportBody>
	);
}
