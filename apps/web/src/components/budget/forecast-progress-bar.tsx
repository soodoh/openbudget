import { RefreshCw } from "lucide-react";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import type { Minor } from "@/lib/contracts/common";
import type { ForecastMonthRow } from "@/lib/contracts/forecast";
import { useFormatAmount, useHideAmounts } from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";
import type { MonthPacing } from "./forecast-focused-views";
import { formatSignedForecastAmount } from "./forecast-planned-popover";

function inMonthRolloverMove(
	row: Pick<
		ForecastMonthRow,
		| "groupKind"
		| "planned"
		| "actual"
		| "remaining"
		| "rolloverActive"
		| "rolloverCarry"
	>,
): Minor {
	if (row.groupKind !== "expense" || !row.rolloverActive) return 0;
	return row.remaining - (row.rolloverCarry + row.planned - row.actual);
}

export function buildForecastFormulaBreakdown({
	row,
	currency,
	formatAmount,
	hideAmounts,
}: {
	row: Pick<
		ForecastMonthRow,
		| "groupKind"
		| "planned"
		| "actual"
		| "remaining"
		| "rolloverActive"
		| "rolloverCarry"
	>;
	currency: string;
	formatAmount: (minor: Minor, currency: string) => string;
	hideAmounts: boolean;
}): string {
	if (row.groupKind === "income") {
		return `Received ${formatAmount(row.actual, currency)} of ${formatAmount(row.planned, currency)} expected`;
	}
	if (row.rolloverActive) {
		const moved = inMonthRolloverMove(row);
		const movedPart =
			hideAmounts || moved !== 0
				? ` + Move Rollover (${formatSignedForecastAmount(moved, currency, formatAmount, hideAmounts)})`
				: "";
		return `Prior Rollover (${formatSignedForecastAmount(row.rolloverCarry, currency, formatAmount, hideAmounts)}) + Planned (${formatAmount(row.planned, currency)})${movedPart} − Actual (${formatAmount(row.actual, currency)}) = Remaining (${formatAmount(row.remaining, currency)})`;
	}
	return `Planned (${formatAmount(row.planned, currency)}) − Actual (${formatAmount(row.actual, currency)}) = Remaining (${formatAmount(row.remaining, currency)})`;
}

export function ForecastRolloverPill({
	row,
	currency,
}: {
	row: Pick<
		ForecastMonthRow,
		| "name"
		| "groupKind"
		| "planned"
		| "actual"
		| "remaining"
		| "rolloverActive"
		| "rolloverCarry"
	>;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	if (!row.rolloverActive) return null;

	const signedCarry = formatSignedForecastAmount(
		row.rolloverCarry,
		currency,
		formatAmount,
		hideAmounts,
	);
	const formula = buildForecastFormulaBreakdown({
		row,
		currency,
		formatAmount,
		hideAmounts,
	});

	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<button
						type="button"
						aria-label={`${row.name} Rollover: ${signedCarry}`}
						onClick={(event) => event.stopPropagation()}
						className={cn(
							"inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring",
							!hideAmounts && row.rolloverCarry < 0
								? "bg-red-500/10 text-red-700 dark:text-red-300"
								: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
						)}
					>
						<RefreshCw className="size-2.5" aria-hidden="true" />
						<span>{signedCarry}</span>
					</button>
				}
			/>
			<TooltipContent className="max-w-xs text-xs">{formula}</TooltipContent>
		</Tooltip>
	);
}

export function ForecastRowFooterBar({
	row,
	currency,
	pacing,
}: {
	row: Pick<
		ForecastMonthRow,
		| "name"
		| "groupKind"
		| "flexBucket"
		| "planned"
		| "actual"
		| "remaining"
		| "rolloverActive"
		| "rolloverCarry"
	>;
	currency: string;
	pacing: MonthPacing;
}) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();

	const moved = inMonthRolloverMove(row);
	const effectiveRollover = row.rolloverActive ? row.rolloverCarry + moved : 0;
	const plannedCapacity =
		row.groupKind === "income" ? row.planned : effectiveRollover + row.planned;
	const isOverspent = row.groupKind === "expense" && row.remaining < 0;
	const isNegativeCarry = row.rolloverActive && effectiveRollover < 0;

	let fillPercent = 0;
	if (row.groupKind === "income") {
		fillPercent =
			row.planned > 0
				? Math.min(100, Math.max(0, (row.actual / row.planned) * 100))
				: 0;
	} else if (plannedCapacity <= 0) {
		fillPercent = row.actual > 0 || isNegativeCarry ? 100 : 0;
	} else {
		fillPercent = Math.min(
			100,
			Math.max(0, (row.actual / plannedCapacity) * 100),
		);
	}

	const rolloverSharePercent =
		!hideAmounts &&
		row.groupKind === "expense" &&
		row.rolloverActive &&
		effectiveRollover > 0 &&
		plannedCapacity > 0
			? Math.min(100, (effectiveRollover / plannedCapacity) * 100)
			: 0;

	const isFixed = row.flexBucket === "fixed";
	const aheadOfPace =
		row.groupKind === "expense" &&
		!isFixed &&
		pacing.isCurrentMonth &&
		!isOverspent &&
		plannedCapacity > 0 &&
		row.actual / plannedCapacity > pacing.ratio + 0.08;

	const barColor = hideAmounts
		? "bg-muted-foreground/40"
		: row.groupKind === "income"
			? fillPercent >= 100
				? "bg-emerald-500"
				: "bg-sky-500"
			: isOverspent
				? "bg-red-500"
				: aheadOfPace
					? "bg-amber-500"
					: "bg-emerald-500";

	const formula = buildForecastFormulaBreakdown({
		row,
		currency,
		formatAmount,
		hideAmounts,
	});
	const showPacingTick = pacing.isCurrentMonth && row.groupKind === "expense";

	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<div
						role="progressbar"
						// biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard focus opens the formula breakdown tooltip on rows without a Rollover pill.
						tabIndex={0}
						aria-label={`${row.name}: ${formula}`}
						aria-valuemin={0}
						aria-valuemax={100}
						aria-valuenow={hideAmounts ? 0 : Math.round(fillPercent)}
						className="relative h-1.5 w-full overflow-visible rounded-full bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
					>
						{rolloverSharePercent > 0 && (
							<div
								aria-hidden="true"
								className="absolute inset-y-0 right-0 rounded-r-full bg-indigo-500/20"
								style={{ width: `${rolloverSharePercent}%` }}
							/>
						)}
						<div
							aria-hidden="true"
							className={cn(
								"h-full rounded-full transition-all duration-200",
								barColor,
							)}
							style={{ width: `${hideAmounts ? 0 : fillPercent}%` }}
						/>
						{showPacingTick && (
							<div
								data-slot="pacing-tick"
								aria-hidden="true"
								className="pointer-events-none absolute -top-0.5 -bottom-0.5 w-0.5 rounded-full bg-foreground/75"
								style={{ left: `${pacing.ratio * 100}%` }}
							/>
						)}
					</div>
				}
			/>
			<TooltipContent className="max-w-xs text-xs">
				<p>{formula}</p>
				{showPacingTick && (
					<p className="mt-1 text-[11px] opacity-80">
						{`Pacing tick: Day ${pacing.currentDay} of ${pacing.daysInMonth} (${Math.round(pacing.ratio * 100)}% through month)`}
					</p>
				)}
			</TooltipContent>
		</Tooltip>
	);
}
