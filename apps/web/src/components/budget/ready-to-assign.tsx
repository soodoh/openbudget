import { AlertTriangle, ChevronDown } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { ReadyToAssignBreakdown } from "@/lib/contracts/budget";
import { useFormatAmount, useHideAmounts } from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";

const breakdownLabels = {
	inflows: "Inflows",
	leftoverFromPriorMonth: "Leftover from Prior Month",
	assignedThisMonth: "Assigned This Month",
	assignedInFuture: "Assigned in Future",
	priorCashOverspent: "Prior Cash Overspending",
	stealingFromFuture: "Stealing from Future",
} satisfies Record<keyof ReadyToAssignBreakdown, string>;

export function ReadyToAssign({
	amount,
	currency,
	breakdown,
	readOnly,
	onCoverOverspending,
}: {
	amount: number;
	currency: string;
	breakdown: ReadyToAssignBreakdown;
	readOnly: boolean;
	onCoverOverspending: () => void;
}) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	return (
		<div className="space-y-2">
			<details
				className={cn(
					"group rounded-lg border px-4 py-3",
					hideAmounts || amount === 0
						? "bg-muted/40 text-foreground"
						: amount < 0
							? "border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200"
							: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200",
				)}
			>
				<summary className="flex cursor-pointer list-none items-center justify-between gap-2">
					<span>
						<span className="block text-xs font-medium uppercase tracking-wide">
							{hideAmounts || amount > 0
								? "Ready to Assign"
								: amount === 0
									? "All Money Assigned"
									: "Ready to Assign · Overspent"}
						</span>
						<span className="block text-2xl font-bold tabular-nums">
							{formatAmount(amount, currency)}
						</span>
					</span>
					<ChevronDown
						aria-hidden="true"
						className="size-4 group-open:rotate-180"
					/>
				</summary>
				<dl
					aria-label="Ready to Assign breakdown"
					className="mt-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-current/15 pt-3 text-sm"
				>
					{(
						Object.keys(breakdownLabels) as (keyof ReadyToAssignBreakdown)[]
					).map((key) => (
						<div className="contents" key={key}>
							<dt>{breakdownLabels[key]}</dt>
							<dd className="text-right tabular-nums">
								{formatAmount(breakdown[key], currency)}
							</dd>
						</div>
					))}
				</dl>
			</details>
			{!hideAmounts && amount < 0 && (
				<Button
					size="sm"
					variant="outline"
					disabled={readOnly}
					onClick={onCoverOverspending}
				>
					Cover Overspending
				</Button>
			)}
			{breakdown.stealingFromFuture > 0 && (
				<Alert className="border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/50">
					<AlertTriangle className="text-amber-700 dark:text-amber-300" />
					<AlertDescription className="text-amber-900 dark:text-amber-200">
						This month is using{" "}
						{formatAmount(breakdown.stealingFromFuture, currency)} assigned in
						the future.
					</AlertDescription>
				</Alert>
			)}
		</div>
	);
}
