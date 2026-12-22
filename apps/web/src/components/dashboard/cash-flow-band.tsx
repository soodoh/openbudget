import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import {
	formatReportMonth,
	useReportAmount,
} from "@/components/reports/report-layout";
import { buttonVariants } from "@/components/ui/button";
import type { DashboardCashFlowPayload } from "@/lib/contracts/dashboard";
import { formatReportPercent } from "@/lib/contracts/report-presentation";
import { REPORT_TYPE_LABELS } from "@/lib/contracts/report-types";
import { cn } from "@/lib/utils";
import { useSignedAmount } from "./use-signed-amount";

const series = [
	{ key: "income", label: "Income", color: "bg-primary" },
	{ key: "expenses", label: "Expenses", color: "bg-chart-3" },
] as const;

export function CashFlowBand({
	payload,
	budgetId,
	currency,
}: {
	payload: DashboardCashFlowPayload;
	budgetId: string;
	currency: string;
}): React.ReactElement {
	const money = useReportAmount(currency);
	const signed = useSignedAmount(currency);
	const net = signed(payload.net);
	const stats = [
		...series.map(({ key, label }) => ({ label, value: money(payload[key]) })),
		{
			label: "Savings Rate",
			value:
				payload.savingsRate === null
					? "—"
					: formatReportPercent(payload.savingsRate),
		},
	];

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div>
					<p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
						Net Cash Flow · {formatReportMonth(payload.month)}
					</p>
					<p
						className={cn(
							"font-mono text-2xl font-bold tabular-nums",
							net.tone,
						)}
					>
						{net.text}
					</p>
				</div>
				<Link
					to="/budgets/$budgetId/reports"
					params={{ budgetId }}
					search={{ report: "income_expense" }}
					className={buttonVariants({ variant: "outline", size: "sm" })}
				>
					{REPORT_TYPE_LABELS.income_expense} report <ArrowRight />
				</Link>
			</div>

			<div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
				{stats.map(({ label, value }) => (
					<div
						key={label}
						className="rounded-lg border border-border bg-muted/40 p-2.5 text-xs"
					>
						<p className="text-[11px] text-muted-foreground">{label}</p>
						<p className="mt-0.5 font-mono font-semibold tabular-nums">
							{value}
						</p>
					</div>
				))}
			</div>

			<CashFlowChart months={payload.months} money={money} />
		</div>
	);
}

/** Income beside expenses for each month, against the largest of them. */
function CashFlowChart({
	months,
	money,
}: {
	months: DashboardCashFlowPayload["months"];
	money: (amount: number) => string;
}) {
	const largest = Math.max(
		0,
		...months.flatMap(({ income, expenses }) => [income, expenses]),
	);
	if (largest === 0) {
		return (
			<p className="text-xs text-muted-foreground">
				No income or expenses to chart for these months.
			</p>
		);
	}
	// A net refund has no bar; its label still gives the amount.
	const height = (amount: number) =>
		`${(Math.max(0, amount) / largest) * 100}%`;

	return (
		<div className="space-y-2 text-[11px] text-muted-foreground">
			<div aria-hidden="true" className="flex flex-wrap gap-4">
				{series.map(({ label, color }) => (
					<span key={label} className="flex items-center gap-1.5">
						<span className={cn("size-2.5 rounded-sm", color)} />
						{label}
					</span>
				))}
			</div>
			<div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 pt-1">
				<div className="flex h-24 flex-col justify-between text-right tabular-nums">
					<span className="flex h-0 items-center justify-end">
						{money(largest)}
					</span>
					<span className="flex h-0 items-center justify-end">{money(0)}</span>
				</div>
				<div className="@container flex">
					{months.map((row) => (
						<div key={row.month} className="min-w-0 flex-1 space-y-1">
							<div className="flex h-24 justify-center gap-0.5 border-b border-border px-0.5">
								{series.map(({ key, label, color }) => {
									const name = `${label}, ${formatReportMonth(row.month)}: ${money(row[key])}`;
									return (
										<div
											key={key}
											role="img"
											aria-label={name}
											title={name}
											className="flex h-full w-full max-w-6 items-end hover:bg-foreground/5"
										>
											<div
												className={cn("w-full rounded-t-sm", color)}
												style={{ height: height(row[key]) }}
											/>
										</div>
									);
								})}
							</div>
							{/* Month over year until a column fits both, with room to spare. */}
							<p className="mx-auto w-min text-center leading-tight @sm:w-auto">
								{formatReportMonth(row.month)}
							</p>
						</div>
					))}
				</div>
			</div>
		</div>
	);
}
