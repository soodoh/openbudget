import { ReportFigure } from "@/components/reports/report-figure";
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
import type { Month } from "@/lib/contracts/common";
import { useIncomeExpense } from "@/lib/hooks/use-reports";

/** The amounts each month and the headline show, with what they drill down to. */
const FIGURES = {
	income: { label: "Income", total: "Total Income", role: "income" },
	expenses: { label: "Expenses", total: "Total Expenses", role: "expense" },
	net: { label: "Net", total: "Net Savings", role: undefined },
} as const;
type FigureKey = keyof typeof FIGURES;

function monthFigure(key: FigureKey, month: Month, place: "chart" | "table") {
	const { label, role } = FIGURES[key];
	return {
		id: `income-expense-${place}-${month}-${key}`,
		title: `${label}, ${formatReportMonth(month)}`,
		target: { role, month },
	};
}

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
	const total = (key: FigureKey) => ({
		label: FIGURES[key].total,
		value: (
			<ReportFigure
				id={`income-expense-total-${key}`}
				title={FIGURES[key].total}
				target={{ role: FIGURES[key].role }}
				amount={totals[key]}
			>
				{money(totals[key])}
			</ReportFigure>
		),
	});
	const barHeight = (value: number) =>
		totals.maxBar > 0 ? `${(Math.max(0, value) / totals.maxBar) * 100}%` : "0%";

	return (
		<ReportBody range={data}>
			<ReportStats
				stats={[
					total("income"),
					total("expenses"),
					total("net"),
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
				<div className="space-y-3">
					<div
						aria-hidden="true"
						className="flex flex-wrap gap-4 text-xs text-muted-foreground"
					>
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
										{(["income", "expenses"] as const).map((key) => {
											const figure = monthFigure(key, row.month, "chart");
											return (
												<div
													key={key}
													className="flex h-full w-1/3 max-w-12 items-end"
												>
													{/* A net refund has no bar; the table shows it. */}
													<ReportFigure
														{...figure}
														amount={Math.max(0, row[key])}
														aria-label={`${figure.title}: ${money(row[key])}`}
														className={`w-full rounded-b-none ${key === "income" ? "bg-primary" : "bg-chart-3"}`}
														style={{ height: barHeight(row[key]) }}
													/>
												</div>
											);
										})}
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
						...(["income", "expenses", "net"] as const).map((key) => (
							<ReportFigure
								key={key}
								{...monthFigure(key, row.month, "table")}
								amount={row[key]}
							>
								{money(row[key])}
							</ReportFigure>
						)),
					],
				}))}
			/>
		</ReportBody>
	);
}
