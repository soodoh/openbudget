import { useState } from "react";
import {
	type Day,
	type Minor,
	type Month,
	monthFromDay,
} from "@/lib/contracts/common";
import type { SaveUpGoalProjection } from "@/lib/contracts/goals";
import { useFormatAmount } from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";

const MONTH_NAMES = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
] as const;

export function formatGoalMonth(month: Month): string {
	const year = month.slice(0, 4);
	const idx = Number(month.slice(5)) - 1;
	return `${MONTH_NAMES[idx] ?? month.slice(5)} ${year}`;
}

export function GoalProjectionChart({
	goalName,
	targetAmount,
	targetDate,
	projection,
	currency,
}: {
	goalName: string;
	targetAmount: Minor;
	targetDate: Day | null;
	projection: SaveUpGoalProjection;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	const [activeIndex, setActiveIndex] = useState<number | null>(null);

	const curve = projection.projectionCurve.map((pt, idx) => ({
		...pt,
		pointId: `pt-${idx}-${pt.month}`,
		idx,
	}));
	const width = 440;
	const height = 140;
	const padL = 78;
	const padR = 16;
	const padT = 16;
	const padB = 26;
	const plotW = width - padL - padR;
	const plotH = height - padT - padB;

	const maxCurveBalance = curve.reduce(
		(max, pt) => Math.max(max, pt.balance),
		0,
	);
	const maxVal = Math.max(
		targetAmount * 1.12,
		projection.projectedAtTarget * 1.08,
		maxCurveBalance * 1.08,
		100,
	);
	const lastOffset = curve.at(-1)?.monthOffset ?? 0;

	function toX(index: number, monthOffset: number): number {
		if (lastOffset <= 0) {
			return padL + (index / Math.max(1, curve.length - 1)) * plotW;
		}
		return padL + (monthOffset / lastOffset) * plotW;
	}

	function toY(value: Minor): number {
		return padT + (1 - Math.max(0, value) / maxVal) * plotH;
	}

	const path = curve
		.map(
			(pt) =>
				`${pt.idx === 0 ? "M" : "L"}${toX(pt.idx, pt.monthOffset).toFixed(1)},${toY(pt.balance).toFixed(1)}`,
		)
		.join(" ");

	const targetY = toY(targetAmount);
	const inspectedIndex = activeIndex ?? curve.length - 1;
	const inspectedPoint = curve[inspectedIndex];
	const endPoint = curve.at(-1);

	return (
		<div className="space-y-2">
			<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
				<span className="font-medium text-muted-foreground">
					Compounding Projection Curve
				</span>
				{inspectedPoint && (
					<span
						data-testid="projection-tooltip"
						className="tabular-nums text-muted-foreground"
					>
						{formatGoalMonth(inspectedPoint.month)}:{" "}
						<strong className="text-foreground">
							{formatAmount(inspectedPoint.balance, currency)}
						</strong>
					</span>
				)}
			</div>

			<svg
				viewBox={`0 0 ${width} ${height}`}
				className="h-auto w-full select-none overflow-visible"
				role="img"
				aria-label={`${goalName} compounding projection curve toward target ${formatAmount(targetAmount, currency)}`}
			>
				{/* Target line */}
				<line
					x1={padL}
					x2={width - padR}
					y1={targetY}
					y2={targetY}
					className="stroke-muted-foreground/60"
					strokeWidth={1.25}
					strokeDasharray="4 3"
				/>
				<text
					x={padL - 8}
					y={targetY + 3}
					textAnchor="end"
					className="fill-muted-foreground text-[10px] tabular-nums"
				>
					{formatAmount(targetAmount, currency)}
				</text>

				{/* Baseline */}
				<line
					x1={padL}
					x2={width - padR}
					y1={padT + plotH}
					y2={padT + plotH}
					className="stroke-border"
					strokeWidth={1}
				/>

				{/* Projection path */}
				<path
					d={path}
					fill="none"
					className="stroke-emerald-600 dark:stroke-emerald-400"
					strokeWidth={2.5}
					strokeLinecap="round"
					strokeLinejoin="round"
				/>

				{/* 7 curve points */}
				{curve.map((pt) => {
					const cx = toX(pt.idx, pt.monthOffset);
					const cy = toY(pt.balance);
					const isActive = pt.idx === inspectedIndex;
					const pointLabel = `${formatGoalMonth(pt.month)}: ${formatAmount(pt.balance, currency)}`;
					return (
						<circle
							key={pt.pointId}
							cx={cx}
							cy={cy}
							r={
								isActive
									? 4.5
									: pt.idx === 0 || pt.idx === curve.length - 1
										? 3.5
										: 2.5
							}
							className={
								isActive
									? "fill-emerald-600 stroke-background stroke-2 dark:fill-emerald-400"
									: "fill-emerald-600/80 dark:fill-emerald-400/80"
							}
						>
							<title>{pointLabel}</title>
						</circle>
					);
				})}

				{/* X-axis labels */}
				<text
					x={padL}
					y={height - 6}
					className="fill-muted-foreground text-[10px]"
				>
					Now
				</text>
				{endPoint && (
					<text
						x={width - padR}
						y={height - 6}
						textAnchor="end"
						className="fill-muted-foreground text-[10px]"
					>
						{/* A past target has a zero-month horizon, so its curve ends at the current month. */}
						{targetDate !== null
							? `Target: ${formatGoalMonth(monthFromDay(targetDate))}`
							: `Horizon: ${formatGoalMonth(endPoint.month)}`}
					</text>
				)}
			</svg>

			{/* Accessible milestone scrubber buttons */}
			<fieldset className="flex flex-wrap items-center justify-between gap-1 border-0 p-0">
				<legend className="sr-only">Projection milestones</legend>
				{curve.map((pt) => {
					const isActive = pt.idx === inspectedIndex;
					const label = `${formatGoalMonth(pt.month)}: ${formatAmount(pt.balance, currency)}`;
					return (
						<button
							key={pt.pointId}
							type="button"
							title={label}
							aria-label={label}
							aria-pressed={isActive}
							onMouseEnter={() => setActiveIndex(pt.idx)}
							onFocus={() => setActiveIndex(pt.idx)}
							onClick={() => setActiveIndex(pt.idx)}
							className={cn(
								"rounded px-1.5 py-0.5 text-[10px] tabular-nums transition-colors",
								isActive
									? "bg-emerald-500/15 font-semibold text-emerald-700 dark:text-emerald-300"
									: "text-muted-foreground hover:bg-muted",
							)}
						>
							{pt.idx === 0 ? "Now" : `M${pt.monthOffset}`}
						</button>
					);
				})}
			</fieldset>
		</div>
	);
}
