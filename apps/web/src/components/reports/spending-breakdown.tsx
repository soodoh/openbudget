import {
	formatReportPercent,
	ReportChart,
	ReportEmpty,
	ReportError,
	ReportLoading,
	type ReportProps,
	ReportStats,
	ReportTable,
} from "@/components/reports/report-layout";
import { useFormatAmount } from "@/lib/hide-amounts";
import { useSpendingBreakdown } from "@/lib/hooks/use-reports";

export function SpendingBreakdown({
	budgetId,
	currency,
	startMonth,
	endMonth,
}: ReportProps) {
	const { data, error } = useSpendingBreakdown(budgetId, startMonth, endMonth);
	const formatAmount = useFormatAmount();
	if (error) return <ReportError error={error} />;
	if (!data) return <ReportLoading />;
	if (!data.items.length || data.total === 0)
		return <ReportEmpty>No spending in this date range.</ReportEmpty>;

	const items = [...data.items].sort((a, b) => b.amount - a.amount);
	const rows = items.map((item) => ({
		key: item.categoryId,
		name: item.categoryName ?? "Uncategorized",
		amount: formatAmount(item.amount, currency),
		share: item.amount / data.total,
	}));

	return (
		<div className="space-y-4">
			<ReportStats
				stats={[
					{
						label: "Total Spending",
						value: formatAmount(data.total, currency),
					},
				]}
			/>
			<ReportChart title="Spending by category">
				<ul className="space-y-3" aria-label="Category shares of spending">
					{rows.map(({ key, name, share, amount }) => (
						<li key={key ?? ""} className="space-y-1.5">
							<div className="flex justify-between gap-3 text-sm">
								<span>{name}</span>
								<div className="flex flex-wrap justify-end gap-x-3 tabular-nums">
									<span className="text-muted-foreground">
										{formatReportPercent(share)}
									</span>
									<span>{amount}</span>
								</div>
							</div>
							<div
								aria-hidden="true"
								className="h-2 overflow-hidden rounded-full bg-muted"
							>
								<div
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
				rows={rows.map(({ key, name, share, amount }) => ({
					key,
					cells: [name, formatReportPercent(share), amount],
				}))}
			/>
		</div>
	);
}
