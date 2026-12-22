import type { Minor } from "@/lib/contracts/common";
import {
	AMOUNT_MASK,
	useFormatAmount,
	useHideAmounts,
} from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";

interface UnrealizedGainLossProps {
	gain: Minor | null;
	percent: string | null;
	currency: string;
	layout?: "inline" | "stacked" | "kpi";
	className?: string;
	testId?: string;
}

export function formatSignedPercent(
	gain: Minor,
	percent: string | null,
): string | null {
	if (percent === null) return null;
	const prefix = gain > 0 && !percent.startsWith("-") ? "+" : "";
	return `${prefix}${percent}%`;
}

export function UnrealizedGainLoss({
	gain,
	percent,
	currency,
	layout = "stacked",
	className,
	testId,
}: UnrealizedGainLossProps) {
	const hideAmounts = useHideAmounts();
	const formatAmount = useFormatAmount();

	if (gain === null) {
		return (
			<span className="text-muted-foreground" data-testid={testId}>
				—
			</span>
		);
	}

	const colorClass = hideAmounts
		? ""
		: gain > 0
			? "text-emerald-600 dark:text-emerald-400"
			: gain < 0
				? "text-destructive"
				: "text-muted-foreground";
	const formattedAmount = hideAmounts
		? AMOUNT_MASK
		: `${gain > 0 ? "+" : ""}${formatAmount(gain, currency)}`;
	const formattedPercent = hideAmounts
		? AMOUNT_MASK
		: formatSignedPercent(gain, percent);

	if (layout === "kpi") {
		return (
			<>
				<p
					className={cn(
						"font-mono text-lg font-semibold tabular-nums",
						colorClass,
						className,
					)}
					data-testid={testId}
				>
					{formattedAmount}
				</p>
				<p className="font-mono text-[11px] text-muted-foreground tabular-nums">
					{formattedPercent ?? "—"}
				</p>
			</>
		);
	}

	if (layout === "inline") {
		return (
			<span
				className={cn("font-medium", colorClass, className)}
				data-testid={testId}
			>
				{hideAmounts
					? AMOUNT_MASK
					: `${formattedAmount}${formattedPercent ? ` (${formattedPercent})` : ""}`}
			</span>
		);
	}

	return (
		<div
			className={cn(
				"flex flex-col items-end font-medium",
				colorClass,
				className,
			)}
			data-testid={testId}
		>
			<span>{formattedAmount}</span>
			{!hideAmounts && formattedPercent && (
				<span className="text-[11px]">{formattedPercent}</span>
			)}
		</div>
	);
}
