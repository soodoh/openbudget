import type { CSSProperties } from "react";
import { formatReportMonth } from "@/components/reports/report-layout";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import type { Month } from "@/lib/contracts/common";
import type { SpendingTrendsSeries } from "@/lib/contracts/planning";
import { cn } from "@/lib/utils";

/** The `--series-*` tokens, whose order keeps neighbors apart. */
const SERIES_COLORS = 8;
const stripe = "color-mix(in oklab, var(--card) 60%, transparent)";
/** A second cue beside color, so neighbors also differ in texture. */
const TEXTURES = [
	undefined,
	`repeating-linear-gradient(45deg, transparent 0 4px, ${stripe} 4px 6px)`,
	`repeating-linear-gradient(-45deg, transparent 0 4px, ${stripe} 4px 6px)`,
	`repeating-linear-gradient(0deg, transparent 0 3px, ${stripe} 3px 5px)`,
];

/**
 * How one series is filled. Color and texture together repeat only after 32
 * series. Uncategorized (`null`) is gray.
 */
export function seriesFill(colorIndex: number | null): CSSProperties {
	if (colorIndex === null) {
		return { backgroundColor: "var(--muted-foreground)" };
	}
	const cycle = Math.floor(colorIndex / SERIES_COLORS);
	return {
		backgroundColor: `var(--series-${(colorIndex % SERIES_COLORS) + 1})`,
		backgroundImage: TEXTURES[(colorIndex + cycle) % TEXTURES.length],
	};
}

export const seriesKey = ({ id }: { id: string | null }) =>
	id ?? "uncategorized";
export const seriesName = ({ name }: { name: string | null }) =>
	name ?? "Uncategorized";

const TICKS = 4;

/** Round axis values from zero that reach `max`, in minor units. */
function axisTicks(max: number): number[] {
	if (max === 0) return [0];
	const rough = max / TICKS;
	const magnitude = 10 ** Math.floor(Math.log10(rough));
	const step = Math.max(
		1,
		magnitude * ([1, 2, 5, 10].find((n) => n * magnitude >= rough) ?? 10),
	);
	const count = Math.ceil(max / step);
	return Array.from({ length: count + 1 }, (_, index) => index * step);
}

/**
 * One stacked bar per month. A series that nets negative in a month has no
 * segment there, because a stack can't show a negative part.
 */
export function SpendingTrendsChart({
	months,
	series,
	money,
	segment,
}: {
	months: Month[];
	series: SpendingTrendsSeries[];
	money: (amount: number) => string;
	/** What a segment does when selected. */
	segment: (
		item: SpendingTrendsSeries,
		month: Month,
	) => {
		id: string;
		"aria-description": string;
		"aria-current"?: boolean;
		className?: string;
		onClick: () => void;
	};
}) {
	const stacks = months.map((month, index) => {
		const parts = series.flatMap((item) => {
			const amount = item.amounts[index] ?? 0;
			return amount > 0 ? [{ item, amount }] : [];
		});
		return {
			month,
			parts,
			height: parts.reduce((sum, { amount }) => sum + amount, 0),
		};
	});
	const ticks = axisTicks(Math.max(0, ...stacks.map(({ height }) => height)));
	// Nothing to stack leaves only the zero tick, and any scale will do.
	const top = ticks.at(-1) || 1;

	return (
		<div className="flex gap-2">
			<div
				aria-hidden="true"
				data-testid="spending-trends-axis"
				className="mt-2 flex h-48 shrink-0 flex-col-reverse justify-between text-right text-xs text-muted-foreground tabular-nums"
			>
				{ticks.map((tick) => (
					<span key={tick} className="flex h-0 items-center justify-end">
						{money(tick)}
					</span>
				))}
			</div>
			<div
				data-testid="spending-trends-plot"
				className="min-w-0 flex-1 overflow-x-auto pt-2"
			>
				<div className="relative flex w-max min-w-full">
					<div
						aria-hidden="true"
						className="pointer-events-none absolute inset-x-0 top-0 flex h-48 flex-col-reverse justify-between"
					>
						{ticks.map((tick) => (
							<div key={tick} className="h-0 border-t" />
						))}
					</div>
					{stacks.map(({ month, parts, height }) => (
						<div key={month} className="min-w-16 flex-1 text-center">
							<div className="relative flex h-48 items-end justify-center">
								<div
									className="flex w-6 flex-col-reverse"
									style={{ height: `${(height / top) * 100}%` }}
								>
									{parts.map(({ item, amount }) => {
										const label = `${formatReportMonth(month)}: ${money(amount)}`;
										const { className, ...props } = segment(item, month);
										return (
											<Tooltip key={seriesKey(item)}>
												<TooltipTrigger
													{...props}
													aria-label={`${seriesName(item)}, ${label}`}
													className={cn(
														"relative min-h-px w-full cursor-pointer outline-offset-2 last:rounded-t-sm focus-visible:outline-2 focus-visible:outline-ring",
														// The separator is drawn inside the segment, so it
														// never takes height from a short stack.
														"after:absolute after:inset-x-0 after:top-0 after:h-[min(2px,25%)] after:bg-card last:after:hidden",
														className,
													)}
													style={{
														...seriesFill(item.colorIndex),
														flex: `${amount} 1 0`,
													}}
												/>
												<TooltipContent>
													{seriesName(item)} · {label}
												</TooltipContent>
											</Tooltip>
										);
									})}
								</div>
							</div>
							<p className="py-1 text-xs whitespace-nowrap text-muted-foreground">
								{formatReportMonth(month)}
							</p>
						</div>
					))}
				</div>
			</div>
		</div>
	);
}
