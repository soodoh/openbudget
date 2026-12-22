import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import {
	formatReportChangePercent,
	formatReportMonth,
	useReportAmount,
} from "@/components/reports/report-layout";
import { buttonVariants } from "@/components/ui/button";
import type { DashboardNetWorthPayload } from "@/lib/contracts/dashboard";
import { REPORT_TYPE_LABELS } from "@/lib/contracts/report-types";
import { useHideAmounts } from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";
import { useSignedAmount } from "./use-signed-amount";

type Point = DashboardNetWorthPayload["points"][number];

const pointLabel = ({ month, isToday }: Point) =>
	isToday ? "Today" : formatReportMonth(month);

export function NetWorthTrendBand({
	payload,
	budgetId,
	currency,
}: {
	payload: DashboardNetWorthPayload;
	budgetId: string;
	currency: string;
}): React.ReactElement {
	const money = useReportAmount(currency);
	const signed = useSignedAmount(currency);
	const hideAmounts = useHideAmounts();
	const { change } = payload;
	const delta = signed(change.amount);

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div>
					<p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
						Net Worth
					</p>
					<p className="font-mono text-2xl font-bold tabular-nums">
						{money(payload.netWorth)}
					</p>
					<p className={cn("text-xs font-medium tabular-nums", delta.tone)}>
						{delta.text}
						{!hideAmounts && change.ratio !== null
							? ` (${formatReportChangePercent(change.ratio)})`
							: ""}{" "}
						since end of {formatReportMonth(change.sinceMonth)}
					</p>
				</div>
				<Link
					to="/budgets/$budgetId/reports"
					params={{ budgetId }}
					search={{ report: "net_worth" }}
					className={buttonVariants({ variant: "outline", size: "sm" })}
				>
					{REPORT_TYPE_LABELS.net_worth} report <ArrowRight />
				</Link>
			</div>

			<NetWorthSparkline points={payload.points} money={money} />

			{payload.families.length > 0 && (
				<div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
					{payload.families.map((family) => (
						<div
							key={family.family}
							className="rounded-lg border border-border bg-muted/40 p-2.5 text-xs"
						>
							<p className="text-[11px] text-muted-foreground">
								{family.label}
							</p>
							<p
								className={cn(
									"mt-0.5 font-mono font-semibold tabular-nums",
									!hideAmounts && family.netWorth < 0
										? "text-rose-600 dark:text-rose-400"
										: "text-foreground",
								)}
							>
								{money(family.netWorth)}
							</p>
						</div>
					))}
				</div>
			)}
		</div>
	);
}

/** A line over the months, scaled from their lowest Net Worth to their highest. */
function NetWorthSparkline({
	points,
	money,
}: {
	points: Point[];
	money: (amount: number) => string;
}) {
	const first = points[0];
	const last = points[points.length - 1];
	const amounts = points.map((point) => point.netWorth);
	const highest = Math.max(...amounts);
	const lowest = Math.min(...amounts);
	// Percentages of the plot. Each point sits in the middle of its own column.
	const x = (index: number) => ((index + 0.5) * 100) / points.length;
	const y = (value: number) =>
		highest === lowest ? 50 : ((highest - value) * 100) / (highest - lowest);

	return (
		<div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
			<div
				className={cn(
					"flex flex-col py-1 text-right tabular-nums",
					highest === lowest ? "justify-center" : "justify-between",
				)}
			>
				<span>{money(highest)}</span>
				{highest !== lowest && <span>{money(lowest)}</span>}
			</div>
			<div className="py-1">
				<div className="relative h-16">
					<svg
						role="img"
						aria-label={`Net Worth, ${pointLabel(first)} to ${pointLabel(last)}: ${money(first.netWorth)} to ${money(last.netWorth)}`}
						viewBox="0 0 100 100"
						preserveAspectRatio="none"
						className="absolute inset-0 size-full overflow-visible text-primary"
					>
						<polyline
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
							strokeLinejoin="round"
							vectorEffect="non-scaling-stroke"
							points={points
								.map((point, index) => `${x(index)},${y(point.netWorth)}`)
								.join(" ")}
						/>
					</svg>
					{points.map((point, index) => {
						const label = `${pointLabel(point)}: ${money(point.netWorth)}`;
						return (
							<div
								key={point.month}
								role="img"
								aria-label={label}
								title={label}
								className="absolute inset-y-0 hover:bg-foreground/5"
								style={{
									left: `${(index * 100) / points.length}%`,
									width: `${100 / points.length}%`,
								}}
							>
								<span
									className="absolute left-1/2 size-2 -translate-1/2 rounded-full bg-primary ring-2 ring-card"
									style={{ top: `${y(point.netWorth)}%` }}
								/>
							</div>
						);
					})}
				</div>
			</div>
			<div className="col-start-2 flex justify-between gap-2">
				<span>{pointLabel(first)}</span>
				<span>{pointLabel(last)}</span>
			</div>
		</div>
	);
}
