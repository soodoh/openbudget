import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import {
	ASSET_CLASS_SWATCH_COLORS,
	useAllocationSliceLabel,
} from "@/components/investments/asset-allocation-chart";
import { UnrealizedGainLoss } from "@/components/investments/unrealized-gain-loss";
import { buttonVariants } from "@/components/ui/button";
import type { DashboardInvestmentsSummaryPayload } from "@/lib/contracts/dashboard";
import {
	AMOUNT_MASK,
	useFormatAmount,
	useHideAmounts,
} from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";

export function InvestmentsSummaryBand({
	payload,
	budgetId,
	currency,
}: {
	payload: DashboardInvestmentsSummaryPayload;
	budgetId: string;
	currency: string;
}): React.ReactElement {
	const formatAmount = useFormatAmount();

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div>
					<p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
						Total Portfolio Value
					</p>
					<p className="font-mono text-2xl font-bold tabular-nums">
						{formatAmount(payload.totalValue, currency)}
					</p>
					<p className="text-xs text-muted-foreground">
						{payload.openAccountCount} open{" "}
						{payload.openAccountCount === 1 ? "account" : "accounts"}
					</p>
				</div>
				<Link
					to="/budgets/$budgetId/investments"
					params={{ budgetId }}
					className={buttonVariants({ variant: "outline", size: "sm" })}
				>
					All Investments <ArrowRight />
				</Link>
			</div>

			<p className="text-xs">
				<span className="text-muted-foreground">Unrealized gain/loss </span>
				<UnrealizedGainLoss
					gain={payload.totalUnrealizedGainLoss}
					percent={payload.totalUnrealizedGainLossPercent}
					currency={currency}
					layout="inline"
					className="font-mono tabular-nums"
				/>
			</p>

			<AllocationBar allocation={payload.allocation} currency={currency} />
		</div>
	);
}

/** The asset classes of the priced Holdings, as one bar with its legend. */
function AllocationBar({
	allocation,
	currency,
}: {
	allocation: DashboardInvestmentsSummaryPayload["allocation"];
	currency: string;
}) {
	const hideAmounts = useHideAmounts();
	const sliceLabel = useAllocationSliceLabel(currency);

	if (allocation.length === 0) {
		return (
			<p className="text-xs text-muted-foreground">
				No priced holdings to chart.
			</p>
		);
	}

	return (
		<div className="space-y-2">
			<div className="flex h-3 overflow-hidden rounded-full bg-muted">
				{allocation.map((slice) => (
					<div
						key={slice.assetClass}
						role="img"
						aria-label={sliceLabel(slice)}
						title={sliceLabel(slice)}
						className={cn(
							"h-full",
							ASSET_CLASS_SWATCH_COLORS[slice.assetClass],
						)}
						style={{ width: `${slice.percentage}%` }}
					/>
				))}
			</div>
			<ul
				aria-label="Asset class legend"
				className="flex flex-wrap gap-x-4 gap-y-1 text-[11px]"
			>
				{allocation.map((slice) => (
					<li key={slice.assetClass} className="flex items-center gap-1.5">
						<span
							aria-hidden="true"
							className={cn(
								"size-2.5 rounded-sm",
								ASSET_CLASS_SWATCH_COLORS[slice.assetClass],
							)}
						/>
						<span>{slice.label}</span>
						<span className="font-mono text-muted-foreground tabular-nums">
							{hideAmounts ? AMOUNT_MASK : `${slice.percentage}%`}
						</span>
					</li>
				))}
			</ul>
		</div>
	);
}
