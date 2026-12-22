import {
	formatReportMonth,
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
import type { NetWorthPoint } from "@/lib/contracts/planning";
import { useNetWorth } from "@/lib/hooks/use-reports";

const trendSeries = [
	{ label: "Assets", key: "assets", color: "text-chart-2" },
	{
		label: "Liabilities",
		key: "liabilities",
		color: "text-chart-3",
		dash: "7 5",
	},
	{ label: "Net Worth", key: "netWorth", color: "text-primary" },
] as const;

export function NetWorth({
	budgetId,
	currency,
	period,
	filters,
	filtered,
}: ReportProps) {
	const { data, error } = useNetWorth(budgetId, period, filters);
	const money = useReportAmount(currency);
	if (error) return <ReportError error={error} />;
	if (!data) return <ReportLoading />;
	const latest = data.points.at(-1);
	if (
		!latest ||
		!data.points.some((point) => point.assets || point.liabilities)
	)
		return (
			<ReportBody range={data}>
				<ReportEmpty>
					{filtered
						? "No account balances match the filters in this date range."
						: "No account balances in this date range."}
				</ReportEmpty>
			</ReportBody>
		);

	return (
		<ReportBody range={data}>
			<ReportStats
				stats={trendSeries.map(({ label, key }) => ({
					label: `Latest ${label}`,
					value: money(latest[key]),
				}))}
			/>
			<ReportChart title="Net worth over time">
				<NetWorthTrend points={data.points} />
			</ReportChart>
			<ReportTable
				title="Monthly net worth details"
				columns={["Month", ...trendSeries.map(({ label }) => label)]}
				rows={data.points.map((point) => ({
					key: point.month,
					cells: [
						formatReportMonth(point.month),
						...trendSeries.map(({ key }) => money(point[key])),
					],
				}))}
			/>
		</ReportBody>
	);
}

function NetWorthTrend({ points }: { points: NetWorthPoint[] }) {
	const { min, max } = points.reduce(
		(bounds, point) => ({
			min: Math.min(bounds.min, point.netWorth),
			max: Math.max(bounds.max, point.assets, point.liabilities),
		}),
		{ min: 0, max: 0 },
	);
	const x = (index: number) =>
		points.length === 1 ? 300 : 12 + (index * 576) / (points.length - 1);
	const y = (value: number) => 144 - ((value - min) * 132) / (max - min);
	const first = points.at(0);
	const last = points.at(-1);

	return (
		<div aria-hidden="true" className="space-y-2">
			<div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
				{trendSeries.map(({ label, color }) => (
					<span key={label} className="flex items-center gap-1.5">
						<span className={`size-2.5 rounded-full bg-current ${color}`} />
						{label}
					</span>
				))}
			</div>
			<svg
				aria-hidden="true"
				viewBox="0 0 600 156"
				preserveAspectRatio="none"
				className="h-40 w-full sm:h-56"
			>
				<line
					x1="12"
					x2="588"
					y1={y(0)}
					y2={y(0)}
					className="stroke-border"
					vectorEffect="non-scaling-stroke"
				/>
				{trendSeries.map((series) =>
					points.length === 1 ? (
						<circle
							key={series.key}
							className={series.color}
							cx={x(0)}
							cy={y(points[0][series.key])}
							r="4"
							fill="currentColor"
						/>
					) : (
						<polyline
							key={series.key}
							className={series.color}
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
							strokeDasharray={"dash" in series ? series.dash : undefined}
							strokeLinejoin="round"
							vectorEffect="non-scaling-stroke"
							points={points
								.map((point, index) => `${x(index)},${y(point[series.key])}`)
								.join(" ")}
						/>
					),
				)}
			</svg>
			<div className="flex justify-between text-xs text-muted-foreground">
				{first && <span>{formatReportMonth(first.month)}</span>}
				{last && last !== first && <span>{formatReportMonth(last.month)}</span>}
			</div>
		</div>
	);
}
