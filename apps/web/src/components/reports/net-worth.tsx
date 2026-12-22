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
	ReportTable,
	useReportAmount,
} from "@/components/reports/report-layout";
import {
	DASHBOARD_ACCOUNT_FAMILIES,
	DASHBOARD_ACCOUNT_FAMILY_LABELS,
} from "@/lib/contracts/common";
import type { NetWorthPoint } from "@/lib/contracts/planning";
import { useNetWorth } from "@/lib/hooks/use-reports";
import { cn } from "@/lib/utils";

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

const pointLabel = ({ month, isToday }: NetWorthPoint) =>
	isToday ? "Today" : formatReportMonth(month);

/** What a point drills down to: the entries dated in its month. */
function pointFigure(point: NetWorthPoint, place: "chart" | "table") {
	return {
		id: `net-worth-${place}-${point.month}`,
		title: `Net Worth, ${pointLabel(point)}`,
		target: { role: "net_worth", month: point.month } as const,
	};
}

export function NetWorth({
	budgetId,
	currency,
	period,
	filters,
	filtered,
	comparison,
}: ReportProps) {
	const { data, error } = useNetWorth(budgetId, period, filters, comparison);
	const money = useReportAmount(currency);
	if (error) return <ReportError error={error} />;
	if (!data) return <ReportLoading />;
	const latest = data.points.at(-1);
	if (!latest)
		return (
			<ReportBody range={data}>
				<ReportEmpty>
					No month ends in this date range, and it doesn't include today.
				</ReportEmpty>
			</ReportBody>
		);
	if (!data.points.some((point) => point.assets || point.liabilities))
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
				comparison={data.comparison}
				currency={currency}
				balances
				stats={trendSeries.map(({ label, key }) => ({
					label: `Latest ${label}`,
					measure: {
						figure: (figures: Record<typeof key, number>) => figures[key],
						better: key === "liabilities" ? "lower" : "higher",
					},
					value: money(latest[key]),
				}))}
			/>
			<ReportChart title="Net worth over time">
				<NetWorthTrend points={data.points} money={money} />
			</ReportChart>
			<ReportTable
				title="Monthly net worth details"
				columns={["Month", ...trendSeries.map(({ label }) => label)]}
				rows={data.points.map((point) => ({
					key: point.month,
					cells: [
						pointLabel(point),
						money(point.assets),
						money(point.liabilities),
						<ReportFigure key="netWorth" {...pointFigure(point, "table")}>
							{money(point.netWorth)}
						</ReportFigure>,
					],
				}))}
			/>
			<FamilyTable
				title="Assets by account family"
				side="assets"
				points={data.points}
				money={money}
			/>
			<FamilyTable
				title="Liabilities by account family"
				side="liabilities"
				points={data.points}
				money={money}
			/>
		</ReportBody>
	);
}

/** One side of each point, by the families that have any of it. */
function FamilyTable({
	title,
	side,
	points,
	money,
}: {
	title: string;
	side: "assets" | "liabilities";
	points: NetWorthPoint[];
	money: (amount: number) => string;
}) {
	const amountOf = (point: NetWorthPoint, family: string) =>
		point.families.find((entry) => entry.family === family)?.[side] ?? 0;
	const families = DASHBOARD_ACCOUNT_FAMILIES.filter((family) =>
		points.some((point) => amountOf(point, family) !== 0),
	);
	if (families.length === 0) return null;
	return (
		<section className="space-y-2">
			<h2 className="text-sm font-medium">{title}</h2>
			<ReportTable
				title={title}
				columns={[
					"Month",
					...families.map((family) => DASHBOARD_ACCOUNT_FAMILY_LABELS[family]),
				]}
				rows={points.map((point) => ({
					key: point.month,
					cells: [
						pointLabel(point),
						...families.map((family) => money(amountOf(point, family))),
					],
				}))}
			/>
		</section>
	);
}

/** Round amounts from at or below `min` to at or above `max`, highest first. */
function axisTicks(min: number, max: number): number[] {
	const rough = Math.max(1, (max - min) / 4);
	const magnitude = 10 ** Math.floor(Math.log10(rough));
	const step =
		magnitude * ([1, 2, 5].find((factor) => factor * magnitude >= rough) ?? 10);
	const lowest = Math.floor(min / step);
	const highest = Math.ceil(max / step);
	return Array.from(
		{ length: highest - lowest + 1 },
		(_, index) => (highest - index) * step,
	);
}

function NetWorthTrend({
	points,
	money,
}: {
	points: NetWorthPoint[];
	money: (amount: number) => string;
}) {
	const ticks = axisTicks(
		Math.min(0, ...points.map((point) => point.netWorth)),
		Math.max(
			0,
			...points.flatMap((point) => [point.assets, point.liabilities]),
		),
	);
	const [highest] = ticks;
	const lowest = ticks[ticks.length - 1];
	// Percentages of the plot. Each point sits in the middle of its own column.
	const x = (index: number) => ((index + 0.5) * 100) / points.length;
	const y = (value: number) => ((highest - value) * 100) / (highest - lowest);

	return (
		<div data-testid="net-worth-chart" className="space-y-2">
			<div
				aria-hidden="true"
				className="flex flex-wrap gap-4 text-xs text-muted-foreground"
			>
				{trendSeries.map(({ label, color }) => (
					<span key={label} className="flex items-center gap-1.5">
						<span className={`size-2.5 rounded-full bg-current ${color}`} />
						{label}
					</span>
				))}
			</div>
			<div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-2 pt-2 text-xs text-muted-foreground">
				{/* The tables below give these amounts to assistive technology. */}
				<div
					aria-hidden="true"
					data-testid="net-worth-axis"
					className="flex flex-col justify-between text-right tabular-nums"
				>
					{ticks.map((tick) => (
						<span key={tick} className="flex h-0 items-center justify-end">
							{money(tick)}
						</span>
					))}
				</div>
				<div className="relative h-40 sm:h-56">
					<svg
						aria-hidden="true"
						viewBox="0 0 100 100"
						preserveAspectRatio="none"
						className="absolute inset-0 size-full overflow-visible"
					>
						{ticks.map((tick) => (
							<line
								key={tick}
								x1="0"
								x2="100"
								y1={y(tick)}
								y2={y(tick)}
								className={
									tick === 0 ? "stroke-muted-foreground" : "stroke-border"
								}
								vectorEffect="non-scaling-stroke"
							/>
						))}
						{trendSeries.map((series) => (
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
						))}
					</svg>
					{points.map((point, index) => {
						const figure = pointFigure(point, "chart");
						return (
							<div
								key={point.month}
								className="group absolute inset-y-0"
								style={{
									left: `${(index * 100) / points.length}%`,
									width: `${100 / points.length}%`,
								}}
							>
								{trendSeries.map(({ key, color }) => (
									<span
										key={key}
										aria-hidden="true"
										className={cn(
											"absolute left-1/2 size-2 -translate-1/2 rounded-full bg-current",
											color,
											// Many points crowd the lines, so theirs show on hover.
											points.length > 24 &&
												"opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
										)}
										style={{ top: `${y(point[key])}%` }}
									/>
								))}
								<ReportFigure
									{...figure}
									aria-label={`${figure.title}: ${money(point.netWorth)}`}
									className="absolute inset-0 hover:bg-foreground/5 aria-[current=true]:bg-foreground/10"
									tooltip={<PointTooltip point={point} money={money} />}
								/>
							</div>
						);
					})}
				</div>
				{points.length <= 4 ? (
					<div aria-hidden="true" className="col-start-2 flex text-center">
						{points.map((point) => (
							<span key={point.month} className="flex-1">
								{pointLabel(point)}
							</span>
						))}
					</div>
				) : (
					<div
						aria-hidden="true"
						className="col-start-2 flex justify-between gap-2"
					>
						<span>{pointLabel(points[0])}</span>
						<span>{pointLabel(points[points.length - 1])}</span>
					</div>
				)}
			</div>
		</div>
	);
}

function PointTooltip({
	point,
	money,
}: {
	point: NetWorthPoint;
	money: (amount: number) => string;
}) {
	const row = (label: string, amount: number) => (
		<div key={label} className="flex justify-between gap-4">
			<dt>{label}</dt>
			<dd>{money(amount)}</dd>
		</div>
	);
	return (
		<div data-testid="net-worth-tooltip" className="tabular-nums">
			<p className="font-semibold">{pointLabel(point)}</p>
			<dl>{trendSeries.map(({ label, key }) => row(label, point[key]))}</dl>
			<dl className="mt-1 border-t border-background/30 pt-1">
				{point.families.map(({ family, assets, liabilities }) =>
					row(DASHBOARD_ACCOUNT_FAMILY_LABELS[family], assets - liabilities),
				)}
			</dl>
		</div>
	);
}
