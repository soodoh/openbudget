import { useId, useState } from "react";
import { formatMonthLabel } from "@/components/loans/loan-date-format";
import {
	DEBT_PAYOFF_STRATEGY_LABELS,
	type DebtPayoffStrategy,
	type Minor,
	type Month,
} from "@/lib/contracts/common";
import { useFormatAmount } from "@/lib/hide-amounts";
import type {
	AmortizationRun,
	MultiDebtComparisonResult,
} from "@/lib/planning/loan-planner";

export function SingleLoanAmortizationChart({
	startingPrincipalMinor,
	startMonth,
	baseline,
	simulated,
	currency,
}: {
	startingPrincipalMinor: Minor;
	startMonth: Month;
	baseline: AmortizationRun;
	simulated: AmortizationRun;
	currency: string;
}) {
	const gradientId = useId();
	const formatAmount = useFormatAmount();
	const [hoverMonth, setHoverMonth] = useState<number | null>(null);

	const maxMonths = Math.max(1, baseline.months, simulated.months);
	const maxBalance = Math.max(1, startingPrincipalMinor);

	const width = 680;
	const height = 220;
	const padL = 78;
	const padR = 18;
	const padT = 16;
	const padB = 28;
	const plotW = width - padL - padR;
	const plotH = height - padT - padB;

	const xOf = (m: number) => padL + (m / maxMonths) * plotW;
	const yOf = (bal: number) =>
		padT +
		plotH -
		(Math.max(0, Math.min(maxBalance, bal)) / maxBalance) * plotH;

	const balanceAt = (run: AmortizationRun, monthOffset: number): Minor => {
		if (monthOffset <= 0) return startingPrincipalMinor;
		if (run.rows.length === 0) return startingPrincipalMinor;
		if (monthOffset > run.rows.length) {
			return run.rows[run.rows.length - 1]?.endingBalanceMinor ?? 0;
		}
		return run.rows[monthOffset - 1]?.endingBalanceMinor ?? 0;
	};

	const monthAt = (monthOffset: number): Month => {
		if (monthOffset <= 0) return startMonth;
		return (
			baseline.rows[monthOffset - 1]?.month ??
			simulated.rows[monthOffset - 1]?.month ??
			startMonth
		);
	};

	const step = Math.max(1, Math.ceil(maxMonths / 120));
	const sampleOffsets: number[] = [0];
	for (let m = step; m < maxMonths; m += step) {
		sampleOffsets.push(m);
	}
	if (sampleOffsets[sampleOffsets.length - 1] !== maxMonths) {
		sampleOffsets.push(maxMonths);
	}

	const baselinePath = sampleOffsets
		.map(
			(m, idx) =>
				`${idx === 0 ? "M" : "L"} ${xOf(m).toFixed(1)} ${yOf(balanceAt(baseline, m)).toFixed(1)}`,
		)
		.join(" ");

	const simOffsets = sampleOffsets.filter(
		(m) => m <= Math.max(1, simulated.months),
	);
	if (
		simulated.months > 0 &&
		simOffsets[simOffsets.length - 1] !== simulated.months
	) {
		simOffsets.push(simulated.months);
	}
	const simulatedPath = simOffsets
		.map(
			(m, idx) =>
				`${idx === 0 ? "M" : "L"} ${xOf(m).toFixed(1)} ${yOf(balanceAt(simulated, m)).toFixed(1)}`,
		)
		.join(" ");
	const lastSimMonth = simOffsets[simOffsets.length - 1] ?? 0;
	const areaPath = `${simulatedPath} L ${xOf(lastSimMonth).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${xOf(0).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

	const inspectedMonth = hoverMonth ?? Math.min(12, maxMonths);
	const inspectedBaseline = balanceAt(baseline, inspectedMonth);
	const inspectedSimulated = balanceAt(simulated, inspectedMonth);

	function handlePointerMove(e: React.PointerEvent<SVGSVGElement>) {
		const rect = e.currentTarget.getBoundingClientRect();
		if (rect.width <= 0) return;
		const svgX = ((e.clientX - rect.left) / rect.width) * width;
		const ratio = Math.max(0, Math.min(1, (svgX - padL) / plotW));
		setHoverMonth(Math.round(ratio * maxMonths));
	}

	return (
		<div className="space-y-2" data-testid="single-loan-chart">
			<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
				<div className="flex items-center gap-4">
					<span className="inline-flex items-center gap-1.5">
						<span className="h-0.5 w-4 border-t-2 border-dashed border-muted-foreground" />
						Baseline Minimums
					</span>
					<span className="inline-flex items-center gap-1.5 font-medium text-foreground">
						<span className="h-2 w-2 rounded-full bg-emerald-500" />
						Simulated What-If
					</span>
				</div>
				<div
					className="rounded-md bg-muted/60 px-2.5 py-1 font-mono text-[11px] text-foreground"
					data-testid="single-loan-chart-readout"
				>
					Month {inspectedMonth} ({formatMonthLabel(monthAt(inspectedMonth))}) ·
					Baseline {formatAmount(inspectedBaseline, currency)} · Simulated{" "}
					{formatAmount(inspectedSimulated, currency)}
				</div>
			</div>

			<svg
				viewBox={`0 0 ${width} ${height}`}
				role="img"
				aria-label="Baseline versus simulated remaining loan principal balance over time"
				className="h-52 w-full touch-none select-none overflow-visible"
				onPointerMove={handlePointerMove}
				onPointerLeave={() => setHoverMonth(null)}
			>
				<defs>
					<linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
						<stop offset="0%" stopColor="rgb(16 185 129)" stopOpacity="0.24" />
						<stop
							offset="100%"
							stopColor="rgb(16 185 129)"
							stopOpacity="0.02"
						/>
					</linearGradient>
				</defs>

				{[0, 0.5, 1].map((tick) => {
					const val = Math.round(maxBalance * tick);
					const y = yOf(val);
					return (
						<g key={tick}>
							<line
								x1={padL}
								x2={width - padR}
								y1={y}
								y2={y}
								className="stroke-border"
								strokeDasharray="3 3"
							/>
							<text
								x={padL - 8}
								y={y + 4}
								textAnchor="end"
								className="fill-muted-foreground font-mono text-[10px]"
							>
								{formatAmount(val, currency)}
							</text>
						</g>
					);
				})}

				<path d={areaPath} fill={`url(#${gradientId})`} />
				<path
					d={baselinePath}
					fill="none"
					className="stroke-muted-foreground"
					strokeWidth={1.75}
					strokeDasharray="5 4"
				/>
				<path
					d={simulatedPath}
					fill="none"
					stroke="rgb(16 185 129)"
					strokeWidth={2.5}
				/>

				<line
					x1={xOf(inspectedMonth)}
					x2={xOf(inspectedMonth)}
					y1={padT}
					y2={padT + plotH}
					className="stroke-foreground/30"
					strokeDasharray="2 2"
				/>
				<circle
					cx={xOf(inspectedMonth)}
					cy={yOf(inspectedSimulated)}
					r={4}
					fill="rgb(16 185 129)"
				/>

				<text
					x={padL}
					y={height - 6}
					className="fill-muted-foreground text-[10px]"
				>
					{formatMonthLabel(startMonth)}
				</text>
				<text
					x={width - padR}
					y={height - 6}
					textAnchor="end"
					className="fill-muted-foreground text-[10px]"
				>
					Month {maxMonths}
				</text>
			</svg>
		</div>
	);
}

export function MultiDebtStrategyChart({
	comparison,
	highlightedStrategy,
	scrubMonthOffset,
	onScrubMonthChange,
	currency,
}: {
	comparison: MultiDebtComparisonResult;
	highlightedStrategy: Exclude<DebtPayoffStrategy, "minimums">;
	scrubMonthOffset: number;
	onScrubMonthChange: (monthOffset: number) => void;
	currency: string;
}) {
	const formatAmount = useFormatAmount();

	const maxMonths = Math.max(
		1,
		comparison.minimums.totalMonths,
		comparison.avalanche.totalMonths,
		comparison.snowball.totalMonths,
	);
	const maxBalance = Math.max(1, comparison.totalStartingBalanceMinor);

	const width = 680;
	const height = 230;
	const padL = 78;
	const padR = 18;
	const padT = 16;
	const padB = 28;
	const plotW = width - padL - padR;
	const plotH = height - padT - padB;

	const xOf = (m: number) => padL + (m / maxMonths) * plotW;
	const yOf = (bal: number) =>
		padT +
		plotH -
		(Math.max(0, Math.min(maxBalance, bal)) / maxBalance) * plotH;

	const totalAt = (
		snapshots: MultiDebtComparisonResult["minimums"]["snapshots"],
		m: number,
	): Minor => {
		if (snapshots.length === 0) return 0;
		if (m >= snapshots.length) {
			return snapshots[snapshots.length - 1]?.totalRemainingMinor ?? 0;
		}
		return snapshots[m]?.totalRemainingMinor ?? 0;
	};

	const step = Math.max(1, Math.ceil(maxMonths / 120));
	const buildPath = (
		snapshots: MultiDebtComparisonResult["minimums"]["snapshots"],
		endMonths: number,
	) => {
		const pts: number[] = [0];
		const limit = Math.max(1, endMonths);
		for (let m = step; m < limit; m += step) pts.push(m);
		if (pts[pts.length - 1] !== limit) pts.push(limit);
		return pts
			.map(
				(m, idx) =>
					`${idx === 0 ? "M" : "L"} ${xOf(m).toFixed(1)} ${yOf(totalAt(snapshots, m)).toFixed(1)}`,
			)
			.join(" ");
	};

	const minimumsPath = buildPath(
		comparison.minimums.snapshots,
		comparison.minimums.totalMonths,
	);
	const avalanchePath = buildPath(
		comparison.avalanche.snapshots,
		comparison.avalanche.totalMonths,
	);
	const snowballPath = buildPath(
		comparison.snowball.snapshots,
		comparison.snowball.totalMonths,
	);

	const clampedScrub = Math.max(0, Math.min(maxMonths, scrubMonthOffset));

	function handlePointerClickOrDrag(e: React.PointerEvent<SVGSVGElement>) {
		if (e.buttons !== 1 && e.type !== "pointerdown") return;
		const rect = e.currentTarget.getBoundingClientRect();
		if (rect.width <= 0) return;
		const svgX = ((e.clientX - rect.left) / rect.width) * width;
		const ratio = Math.max(0, Math.min(1, (svgX - padL) / plotW));
		onScrubMonthChange(Math.round(ratio * maxMonths));
	}

	return (
		<div className="space-y-2" data-testid="strategy-arena-chart">
			<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
				<div className="flex flex-wrap items-center gap-4">
					<span className="inline-flex items-center gap-1.5">
						<span className="h-0.5 w-4 border-t-2 border-dashed border-muted-foreground" />
						{DEBT_PAYOFF_STRATEGY_LABELS.minimums}
					</span>
					<span className="inline-flex items-center gap-1.5 font-medium text-foreground">
						<span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
						{DEBT_PAYOFF_STRATEGY_LABELS.avalanche}
					</span>
					<span className="inline-flex items-center gap-1.5 font-medium text-foreground">
						<span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
						{DEBT_PAYOFF_STRATEGY_LABELS.snowball}
					</span>
				</div>
				<span className="font-mono text-[11px]">
					Scrubbed Month {clampedScrub} · Avalanche{" "}
					{formatAmount(
						totalAt(comparison.avalanche.snapshots, clampedScrub),
						currency,
					)}{" "}
					· Snowball{" "}
					{formatAmount(
						totalAt(comparison.snowball.snapshots, clampedScrub),
						currency,
					)}
				</span>
			</div>

			<svg
				viewBox={`0 0 ${width} ${height}`}
				role="img"
				aria-label="Multi-debt payoff comparison chart for Minimums Only, Debt Avalanche, and Debt Snowball"
				className="h-56 w-full cursor-ew-resize touch-none select-none overflow-visible"
				onPointerDown={handlePointerClickOrDrag}
				onPointerMove={handlePointerClickOrDrag}
			>
				{[0, 0.5, 1].map((tick) => {
					const val = Math.round(maxBalance * tick);
					const y = yOf(val);
					return (
						<g key={tick}>
							<line
								x1={padL}
								x2={width - padR}
								y1={y}
								y2={y}
								className="stroke-border"
								strokeDasharray="3 3"
							/>
							<text
								x={padL - 8}
								y={y + 4}
								textAnchor="end"
								className="fill-muted-foreground font-mono text-[10px]"
							>
								{formatAmount(val, currency)}
							</text>
						</g>
					);
				})}

				<path
					d={minimumsPath}
					fill="none"
					className="stroke-muted-foreground/70"
					strokeWidth={1.75}
					strokeDasharray="5 4"
				/>
				<path
					d={snowballPath}
					fill="none"
					stroke="rgb(245 158 11)"
					strokeWidth={highlightedStrategy === "snowball" ? 3 : 2}
					strokeOpacity={highlightedStrategy === "snowball" ? 1 : 0.75}
				/>
				<path
					d={avalanchePath}
					fill="none"
					stroke="rgb(16 185 129)"
					strokeWidth={highlightedStrategy === "avalanche" ? 3 : 2}
					strokeOpacity={highlightedStrategy === "avalanche" ? 1 : 0.75}
				/>

				<line
					x1={xOf(clampedScrub)}
					x2={xOf(clampedScrub)}
					y1={padT}
					y2={padT + plotH}
					className="stroke-primary"
					strokeWidth={1.75}
					strokeDasharray="3 2"
				/>
				<circle
					cx={xOf(clampedScrub)}
					cy={yOf(totalAt(comparison.avalanche.snapshots, clampedScrub))}
					r={4}
					fill="rgb(16 185 129)"
				/>
				<circle
					cx={xOf(clampedScrub)}
					cy={yOf(totalAt(comparison.snowball.snapshots, clampedScrub))}
					r={4}
					fill="rgb(245 158 11)"
				/>

				<text
					x={padL}
					y={height - 6}
					className="fill-muted-foreground text-[10px]"
				>
					Start
				</text>
				<text
					x={width - padR}
					y={height - 6}
					textAnchor="end"
					className="fill-muted-foreground text-[10px]"
				>
					Month {maxMonths}
				</text>
			</svg>
		</div>
	);
}
