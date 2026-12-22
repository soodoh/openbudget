import { useId, useState } from "react";
import {
	INCOME_EXPENSE_FIGURES,
	IncomeExpenseMatrix,
} from "@/components/reports/income-expense-matrix";
import { ReportFigure } from "@/components/reports/report-figure";
import {
	formatReportMonth,
	ReportBody,
	ReportChart,
	ReportEmpty,
	ReportError,
	ReportLoading,
	type ReportProps,
	ReportStats,
	useReportAmount,
} from "@/components/reports/report-layout";
import { Button } from "@/components/ui/button";
import { averagedMonthCount } from "@/lib/contracts/report-average";
import { reportSavingsRate } from "@/lib/contracts/report-comparison";
import {
	REPORT_GROUPING_LABELS,
	REPORT_GROUPING_MODES,
} from "@/lib/contracts/report-grouping";
import { formatReportPercent } from "@/lib/contracts/report-presentation";
import { useIncomeExpense } from "@/lib/hooks/use-reports";

export function IncomeExpense({
	budgetId,
	currency,
	period,
	filters,
	filtered,
	comparison,
	mode,
	grouping,
	onGroupingChange,
	includeCurrentMonth,
	onIncludeCurrentMonthChange,
	onIncludeSpendFromGoal,
}: ReportProps) {
	const { data, error } = useIncomeExpense(
		budgetId,
		period,
		filters,
		grouping,
		comparison,
	);
	const money = useReportAmount(currency);
	const [collapsedGroupIds, setCollapsedGroupIds] = useState<
		ReadonlySet<string>
	>(new Set());
	const noEndedMonthId = useId();
	if (error) return <ReportError error={error} />;
	if (!data) return <ReportLoading />;

	// Rows can cancel out, so zero totals don't mean there is nothing to show.
	const hasActivity =
		data.incomeRows.length > 0 ||
		data.expenseGroups.length > 0 ||
		data.uncategorizedExpenses !== null;
	if (!hasActivity)
		return (
			<ReportBody range={data}>
				<ReportEmpty
					onIncludeSpendFromGoal={
						data.spendFromGoalHidden && onIncludeSpendFromGoal
					}
				>
					{filtered
						? "No income or expenses match the filters in this date range."
						: "No income or expenses in this date range."}
				</ReportEmpty>
			</ReportBody>
		);

	const { total: totals } = data;
	const savingsRate = reportSavingsRate(totals);
	const noEndedMonth = data.completedMonths === 0;
	const maxBar = Math.max(
		0,
		...data.rows.flatMap(({ income, expenses }) => [income, expenses]),
	);
	const total = (key: keyof typeof INCOME_EXPENSE_FIGURES) => {
		const { total: label, role } = INCOME_EXPENSE_FIGURES[key];
		return {
			label,
			measure: {
				figure: (figures: Record<typeof key, number>) => figures[key],
				better: key === "expenses" ? ("lower" as const) : ("higher" as const),
			},
			value: (
				<ReportFigure
					id={`income-expense-total-${key}`}
					title={label}
					target={{ role }}
					amount={totals[key]}
				>
					{money(totals[key])}
				</ReportFigure>
			),
		};
	};
	const barHeight = (value: number) =>
		maxBar > 0 ? `${(Math.max(0, value) / maxBar) * 100}%` : "0%";
	function toggleGroup(groupId: string) {
		setCollapsedGroupIds((current) => {
			const next = new Set(current);
			if (!next.delete(groupId)) next.add(groupId);
			return next;
		});
	}

	return (
		<ReportBody range={data}>
			<ReportStats
				comparison={data.comparison}
				currency={currency}
				stats={[
					total("income"),
					total("expenses"),
					total("net"),
					{
						label: "Savings Rate",
						measure: { rate: reportSavingsRate, better: "higher" },
						value:
							savingsRate === null ? "—" : formatReportPercent(savingsRate),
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
											const { label, role } = INCOME_EXPENSE_FIGURES[key];
											const title = `${label}, ${formatReportMonth(row.month)}`;
											return (
												<div
													key={key}
													className="flex h-full w-1/3 max-w-12 items-end"
												>
													{/* A net refund has no bar; the table shows it. */}
													<ReportFigure
														id={`income-expense-chart-${row.month}-${key}`}
														title={title}
														target={{ role, month: row.month }}
														amount={Math.max(0, row[key])}
														aria-label={`${title}: ${money(row[key])}`}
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
			<div className="flex flex-wrap items-center justify-between gap-3">
				{mode === "forecast" && (
					<fieldset
						aria-label="Group income by"
						className="flex min-w-0 items-center gap-1 border-0 p-0"
					>
						<span aria-hidden="true" className="mr-1 text-sm font-medium">
							Group income by
						</span>
						{REPORT_GROUPING_MODES.map((option) => (
							<Button
								key={option}
								type="button"
								size="sm"
								variant={grouping === option ? "default" : "outline"}
								aria-pressed={grouping === option}
								onClick={() => onGroupingChange(option)}
							>
								{REPORT_GROUPING_LABELS[option]}
							</Button>
						))}
					</fieldset>
				)}
				<div className="ml-auto space-y-1 text-right text-sm">
					<label className="inline-flex items-center gap-2">
						<input
							type="checkbox"
							className="size-4 rounded border-input accent-primary"
							// With no ended month, the averages already cover it.
							checked={noEndedMonth || includeCurrentMonth}
							disabled={noEndedMonth}
							aria-describedby={noEndedMonth ? noEndedMonthId : undefined}
							onChange={(event) =>
								onIncludeCurrentMonthChange(event.target.checked)
							}
						/>
						Include current month
					</label>
					{noEndedMonth && (
						<p id={noEndedMonthId} className="text-muted-foreground">
							No month in this range has ended yet, so averages cover every
							month in it.
						</p>
					)}
				</div>
			</div>
			<IncomeExpenseMatrix
				report={data}
				averagedMonths={averagedMonthCount(data, includeCurrentMonth)}
				money={money}
				collapsedGroupIds={collapsedGroupIds}
				onToggleGroup={toggleGroup}
			/>
		</ReportBody>
	);
}
