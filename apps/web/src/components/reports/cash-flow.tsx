import { useId } from "react";
import { CashFlowSankey } from "@/components/reports/cash-flow-sankey";
import {
	ReportBody,
	ReportChart,
	ReportEmpty,
	ReportError,
	ReportLoading,
	type ReportProps,
	ReportStats,
	useReportAmount,
} from "@/components/reports/report-layout";
import {
	CASH_FLOW_GROUPING_LABELS,
	CASH_FLOW_GROUPINGS,
	type CashFlowGrouping,
	type CashFlowReport,
} from "@/lib/contracts/cash-flow";
import { reportSavingsRate } from "@/lib/contracts/report-comparison";
import { formatReportPercent } from "@/lib/contracts/report-presentation";
import { useCashFlow } from "@/lib/hooks/use-reports";
import { cn } from "@/lib/utils";

export function CashFlow({
	budgetId,
	currency,
	period,
	filters,
	filtered,
	comparison,
	mode,
	cashFlowGrouping,
	onIncludeSpendFromGoal,
}: ReportProps) {
	const { data, error } = useCashFlow(
		budgetId,
		period,
		filters,
		cashFlowGrouping,
		comparison,
	);
	const money = useReportAmount(currency);
	if (error) return <ReportError error={error} />;
	if (!data) return <ReportLoading />;
	if (data.totalFlow === 0)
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

	return (
		<ReportBody range={data}>
			<div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_17rem]">
				<ReportChart title="Cash flow">
					<CashFlowSankey
						report={data}
						headings={{
							first: `Income by ${mode === "forecast" ? "Category" : "Payee"}`,
							last: `Spending by ${CASH_FLOW_GROUPING_LABELS[cashFlowGrouping]}`,
						}}
						money={money}
					/>
				</ReportChart>
				<ConservationRail report={data} currency={currency} money={money} />
			</div>
		</ReportBody>
	);
}

/** Picks what the spending side shows a band for. */
export function CashFlowGroupingSelect({
	value,
	onChange,
}: {
	value: CashFlowGrouping;
	onChange: (grouping: CashFlowGrouping) => void;
}) {
	const id = useId();
	return (
		<div className="flex items-center gap-2 text-sm">
			{/* Phones have no room for it beside the select. */}
			<label htmlFor={id} className="text-muted-foreground max-sm:sr-only">
				Group spending by
			</label>
			<select
				id={id}
				value={value}
				onChange={(event) => onChange(event.target.value as CashFlowGrouping)}
				className="h-8 rounded-lg border border-input bg-background px-2 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
			>
				{CASH_FLOW_GROUPINGS.map((option) => (
					<option key={option} value={option}>
						{CASH_FLOW_GROUPING_LABELS[option]}
					</option>
				))}
			</select>
		</div>
	);
}

/** How the two sides balance, and the Savings Rate they give. */
function ConservationRail({
	report,
	currency,
	money,
}: {
	report: CashFlowReport;
	currency: string;
	money: (amount: number) => string;
}) {
	const headingId = useId();
	const { totalIncome, totalExpenses, deficit, surplus, totalFlow } = report;
	const lines = [
		{ label: "Total Income", amount: totalIncome },
		...(deficit > 0
			? [
					{
						label: "+ Deficit Bridge",
						amount: deficit,
						className: "text-destructive",
					},
				]
			: []),
		{ label: "Total Expenses", amount: totalExpenses, className: "border-t" },
		...(surplus > 0
			? [
					{
						label: "+ Net Savings",
						amount: surplus,
						className: "text-emerald-700 dark:text-emerald-300",
					},
				]
			: []),
		{
			label: "Balanced Pool",
			amount: totalFlow,
			className: "border-t font-semibold",
		},
	];
	return (
		<section aria-labelledby={headingId} className="min-w-0 space-y-4">
			<div className="rounded-xl border bg-card p-4">
				<h2 id={headingId} className="mb-2 font-semibold">
					Flow Conservation
				</h2>
				<dl className="text-sm tabular-nums">
					{lines.map(({ label, amount, className }) => (
						<div
							key={label}
							className={cn(
								"flex flex-wrap justify-between gap-x-3 py-1.5",
								className,
							)}
						>
							<dt>{label}</dt>
							<dd className="ml-auto wrap-anywhere">{money(amount)}</dd>
						</div>
					))}
				</dl>
			</div>
			<ReportStats
				comparison={report.comparison}
				currency={currency}
				stats={[
					{
						label: "Savings Rate",
						measure: { rate: reportSavingsRate, better: "higher" },
						value:
							report.savingsRate === null
								? "—"
								: formatReportPercent(report.savingsRate),
					},
				]}
			/>
		</section>
	);
}
