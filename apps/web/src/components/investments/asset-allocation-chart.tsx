import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { InvestmentAssetClass } from "@/lib/contracts/common";
import type { AssetAllocationSlice } from "@/lib/contracts/investments";
import {
	AMOUNT_MASK,
	useFormatAmount,
	useHideAmounts,
} from "@/lib/hide-amounts";

const ASSET_CLASS_STROKE_COLORS: Record<InvestmentAssetClass, string> = {
	us_equity: "stroke-blue-600 dark:stroke-blue-400",
	intl_equity: "stroke-teal-600 dark:stroke-teal-400",
	fixed_income: "stroke-emerald-600 dark:stroke-emerald-400",
	cash_equiv: "stroke-slate-500 dark:stroke-slate-400",
	crypto: "stroke-amber-500 dark:stroke-amber-400",
	real_estate: "stroke-purple-600 dark:stroke-purple-400",
	commodity: "stroke-orange-500 dark:stroke-orange-400",
	other: "stroke-pink-500 dark:stroke-pink-400",
};

export const ASSET_CLASS_SWATCH_COLORS: Record<InvestmentAssetClass, string> = {
	us_equity: "bg-blue-600 dark:bg-blue-400",
	intl_equity: "bg-teal-600 dark:bg-teal-400",
	fixed_income: "bg-emerald-600 dark:bg-emerald-400",
	cash_equiv: "bg-slate-500 dark:bg-slate-400",
	crypto: "bg-amber-500 dark:bg-amber-400",
	real_estate: "bg-purple-600 dark:bg-purple-400",
	commodity: "bg-orange-500 dark:bg-orange-400",
	other: "bg-pink-500 dark:bg-pink-400",
};

/** A slice's tooltip and accessible label, masked under Hide Amounts. */
export function useAllocationSliceLabel(currency: string) {
	const hideAmounts = useHideAmounts();
	const formatAmount = useFormatAmount();
	return (slice: AssetAllocationSlice): string =>
		hideAmounts
			? `${slice.label}: ${AMOUNT_MASK}`
			: `${slice.label}: ${formatAmount(slice.marketValue, currency)} (${slice.percentage}%)`;
}

const RADIUS = 54;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

interface AssetAllocationChartProps {
	allocation: AssetAllocationSlice[];
	currency: string;
	title?: string;
}

export function AssetAllocationChart({
	allocation,
	currency,
	title = "Asset Allocation",
}: AssetAllocationChartProps) {
	const hideAmounts = useHideAmounts();
	const formatAmount = useFormatAmount();
	const [hoveredClass, setHoveredClass] = useState<InvestmentAssetClass | null>(
		null,
	);

	const totalValue = allocation.reduce(
		(sum, slice) => sum + slice.marketValue,
		0,
	);

	const formatTooltipText = useAllocationSliceLabel(currency);

	const hoveredSlice = hoveredClass
		? allocation.find((slice) => slice.assetClass === hoveredClass)
		: undefined;

	let cumulativeFraction = 0;
	const segments = allocation.map((slice) => {
		const fraction = totalValue > 0 ? slice.marketValue / totalValue : 0;
		const dashLength = fraction * CIRCUMFERENCE;
		const dashOffset = -cumulativeFraction * CIRCUMFERENCE;
		cumulativeFraction += fraction;
		return {
			slice,
			dashLength,
			dashOffset,
			tooltip: formatTooltipText(slice),
		};
	});

	return (
		<Card data-testid="asset-allocation-card">
			<CardHeader className="pb-2">
				<CardTitle className="text-base">{title}</CardTitle>
			</CardHeader>
			<CardContent>
				{allocation.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						Add priced holdings to see your asset allocation breakdown.
					</p>
				) : (
					<div className="flex flex-col gap-6 sm:flex-row sm:items-center">
						<div className="relative mx-auto flex size-40 shrink-0 items-center justify-center sm:mx-0">
							<svg
								viewBox="0 0 140 140"
								className="size-full -rotate-90"
								role="img"
								aria-label="Asset allocation breakdown chart"
								data-testid="asset-allocation-svg"
							>
								<circle
									cx="70"
									cy="70"
									r={RADIUS}
									fill="none"
									strokeWidth="20"
									className="stroke-muted"
								/>
								{segments.map(({ slice, dashLength, dashOffset, tooltip }) => (
									// biome-ignore lint/a11y/noStaticElementInteractions: SVG donut slices support pointer hover; keyboard focus is provided via the legend buttons.
									<circle
										key={slice.assetClass}
										cx="70"
										cy="70"
										r={RADIUS}
										fill="none"
										pointerEvents="stroke"
										strokeWidth={
											hoveredClass === slice.assetClass ? "23" : "20"
										}
										strokeDasharray={`${dashLength} ${CIRCUMFERENCE}`}
										strokeDashoffset={dashOffset}
										className={`cursor-pointer transition-all ${ASSET_CLASS_STROKE_COLORS[slice.assetClass]}`}
										data-testid={`allocation-segment-${slice.assetClass}`}
										aria-label={tooltip}
										onMouseEnter={() => setHoveredClass(slice.assetClass)}
										onMouseLeave={() => setHoveredClass(null)}
									>
										<title>{tooltip}</title>
									</circle>
								))}
							</svg>
							<div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
								<span className="text-[11px] text-muted-foreground">
									{hoveredSlice ? hoveredSlice.label : "Holdings"}
								</span>
								<span
									className="font-mono text-xs font-semibold tabular-nums"
									data-testid="allocation-center-value"
								>
									{hoveredSlice
										? hideAmounts
											? AMOUNT_MASK
											: `${hoveredSlice.percentage}%`
										: formatAmount(totalValue, currency)}
								</span>
							</div>
						</div>

						<div className="min-w-0 flex-1 space-y-2">
							{hoveredSlice && (
								<p
									role="status"
									data-testid="allocation-tooltip"
									className="rounded-md bg-muted px-2.5 py-1 text-xs font-medium"
								>
									{formatTooltipText(hoveredSlice)}
								</p>
							)}
							<ul className="space-y-1" aria-label="Asset class breakdown">
								{allocation.map((slice) => (
									<li key={slice.assetClass}>
										<button
											type="button"
											data-testid={`allocation-legend-${slice.assetClass}`}
											aria-label={formatTooltipText(slice)}
											className="flex w-full items-center justify-between gap-3 rounded px-1.5 py-1 text-left text-sm hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
											onMouseEnter={() => setHoveredClass(slice.assetClass)}
											onMouseLeave={() => setHoveredClass(null)}
											onFocus={() => setHoveredClass(slice.assetClass)}
											onBlur={() => setHoveredClass(null)}
										>
											<span className="flex min-w-0 items-center gap-2">
												<span
													aria-hidden="true"
													className={`size-2.5 shrink-0 rounded-full ${ASSET_CLASS_SWATCH_COLORS[slice.assetClass]}`}
												/>
												<span className="truncate">{slice.label}</span>
											</span>
											<span className="flex shrink-0 items-center gap-3 font-mono text-xs tabular-nums">
												<span className="text-muted-foreground">
													{hideAmounts ? AMOUNT_MASK : `${slice.percentage}%`}
												</span>
												<span className="font-medium">
													{formatAmount(slice.marketValue, currency)}
												</span>
											</span>
										</button>
									</li>
								))}
							</ul>
						</div>
					</div>
				)}
			</CardContent>
		</Card>
	);
}
