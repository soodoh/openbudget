import {
	formatReportMonth,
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
import { useIncomeExpense } from "@/lib/hooks/use-reports";

export function IncomeExpense({
	budgetId,
	currency,
	period,
	filters,
	filtered,
}: ReportProps) {
	const { data, error } = useIncomeExpense(budgetId, period, filters);
	const money = useReportAmount(currency);
	if (error) return <ReportError error={error} />;
	if (!data) return <ReportLoading />;

	const hasActivity = data.rows.some(
		(row) => row.income !== 0 || row.expenses !== 0,
	);
	if (!hasActivity)
		return (
			<ReportBody range={data}>
				<ReportEmpty>
					{filtered
						? "No income or expenses match the filters in this date range."
						: "No income or expenses in this date range."}
				</ReportEmpty>
			</ReportBody>
		);

	const totals = data.rows.reduce(
		(sum, row) => ({
			income: sum.income + row.income,
			expenses: sum.expenses + row.expenses,
			net: sum.net + row.net,
			maxBar: Math.max(
				sum.maxBar,
				Math.max(0, row.income),
				Math.max(0, row.expenses),
			),
		}),
		{ income: 0, expenses: 0, net: 0, maxBar: 0 },
	);
	const barHeight = (value: number) =>
		totals.maxBar > 0 ? `${(Math.max(0, value) / totals.maxBar) * 100}%` : "0%";

	return (
		<ReportBody range={data}>
			<ReportStats
				stats={[
					{ label: "Total Income", value: money(totals.income) },
					{ label: "Total Expenses", value: money(totals.expenses) },
					{ label: "Net Savings", value: money(totals.net) },
					{
						label: "Savings Rate",
						value:
							totals.income > 0
								? formatReportPercent(totals.net / totals.income)
								: "—",
					},
				]}
			/>
			<ReportChart title="Monthly income and expenses">
				<div aria-hidden="true" className="space-y-3">
					<div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
						<span className="flex items-center gap-1.5">
							<span className="size-2.5 rounded-sm bg-primary" />
							Income
						</span>
						<span className="flex items-center gap-1.5">
							<span className="size-2.5 rounded-sm bg-chart-3" />
							Expenses
						</span>
					</div>
					<div className="overflow-x-auto">
						<div className="flex gap-2">
							{data.rows.map((row) => (
								<div
									key={row.month}
									className="min-w-16 flex-1 space-y-1 text-center"
								>
									<div className="flex h-36 items-end justify-center gap-1 border-b">
										<div
											className="w-1/3 max-w-12 rounded-t-sm bg-primary"
											style={{ height: barHeight(row.income) }}
										/>
										<div
											className="w-1/3 max-w-12 rounded-t-sm bg-chart-3"
											style={{
												height: barHeight(row.expenses),
											}}
										/>
									</div>
									<p className="text-xs whitespace-nowrap text-muted-foreground">
										{formatReportMonth(row.month)}
									</p>
								</div>
							))}
						</div>
					</div>
				</div>
			</ReportChart>
			<ReportTable
				title="Monthly income and expense details"
				columns={["Month", "Income", "Expenses", "Net"]}
				rows={data.rows.map((row) => ({
					key: row.month,
					cells: [
						formatReportMonth(row.month),
						money(row.income),
						money(row.expenses),
						money(row.net),
					],
				}))}
			/>
		</ReportBody>
	);
}
