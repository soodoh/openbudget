import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { FORECAST_LAYOUT_LABELS } from "@/lib/contracts/common";
import type {
	DashboardBudgetSnapshotForecast,
	DashboardBudgetSnapshotPayload,
	DashboardBudgetSnapshotZeroBased,
} from "@/lib/contracts/dashboard";
import { useFormatAmount, useHideAmounts } from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";

function clampPercent(value: number): number {
	return Math.min(100, Math.max(0, Math.round(value)));
}

function spentPercent(actual: number, budgetPool: number): number {
	if (budgetPool > 0) return clampPercent((actual / budgetPool) * 100);
	return actual > 0 ? 100 : 0;
}

function ZeroBasedSnapshotBody({
	payload,
	budgetId,
	currency,
}: {
	payload: DashboardBudgetSnapshotZeroBased;
	budgetId: string;
	currency: string;
}): React.ReactElement {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	const { targets } = payload;

	const rtaTone = hideAmounts
		? "text-foreground"
		: payload.readyToAssign < 0
			? "text-rose-600 dark:text-rose-400"
			: payload.readyToAssign > 0
				? "text-emerald-600 dark:text-emerald-400"
				: "text-foreground";

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div>
					<p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
						Ready to Assign
					</p>
					<p
						className={cn("font-mono text-2xl font-bold tabular-nums", rtaTone)}
					>
						{formatAmount(payload.readyToAssign, currency)}
					</p>
				</div>
				<Link
					to="/budgets/$budgetId/budget"
					params={{ budgetId }}
					className={buttonVariants({ variant: "outline", size: "sm" })}
				>
					Open Budget <ArrowRight />
				</Link>
			</div>

			<div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
				<div
					className={cn(
						"rounded-lg border p-2.5 text-xs",
						payload.overspentCount > 0
							? "border-rose-500/30 bg-rose-500/10"
							: "border-border bg-muted/40",
					)}
				>
					<p className="text-[11px] text-muted-foreground">Overspent</p>
					<p
						className={cn(
							"mt-0.5 font-semibold",
							payload.overspentCount > 0
								? "text-rose-700 dark:text-rose-300"
								: "text-foreground",
						)}
					>
						{payload.overspentCount}{" "}
						{payload.overspentCount === 1 ? "category" : "categories"}
					</p>
				</div>

				<div
					className={cn(
						"rounded-lg border p-2.5 text-xs",
						payload.underfundedCount > 0
							? "border-amber-500/30 bg-amber-500/10"
							: "border-border bg-muted/40",
					)}
				>
					<p className="text-[11px] text-muted-foreground">Underfunded</p>
					<p
						className={cn(
							"mt-0.5 font-semibold",
							payload.underfundedCount > 0
								? "text-amber-700 dark:text-amber-300"
								: "text-foreground",
						)}
					>
						{payload.underfundedCount}{" "}
						{payload.underfundedCount === 1 ? "category" : "categories"}
					</p>
					{payload.totalUnderfunded > 0 && (
						<p className="mt-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
							{formatAmount(payload.totalUnderfunded, currency)} needed
						</p>
					)}
				</div>

				<div className="rounded-lg border border-border bg-muted/40 p-2.5 text-xs">
					<p className="text-[11px] text-muted-foreground">Targets Summary</p>
					<p className="mt-0.5 font-mono font-semibold tabular-nums">
						{targets.activeCount === 0
							? "No targets"
							: hideAmounts
								? "••%"
								: `${targets.progressPercent}%`}
					</p>
					{targets.activeCount > 0 && (
						<p className="mt-0.5 text-[11px] text-muted-foreground">
							{targets.fundedCount} of {targets.activeCount} funded
						</p>
					)}
				</div>
			</div>

			{targets.totalCount > 0 && (
				<div className="space-y-1.5">
					<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
						<span className="font-medium">Targets Summary Progress</span>
						<span className="font-mono text-muted-foreground tabular-nums">
							{formatAmount(targets.fundedTotal, currency)} /{" "}
							{formatAmount(targets.activeTargetTotal, currency)}
						</span>
					</div>
					<div
						role="progressbar"
						aria-label="Targets Summary progress"
						aria-valuemin={0}
						aria-valuemax={100}
						aria-valuenow={hideAmounts ? undefined : targets.progressPercent}
						aria-valuetext={
							hideAmounts
								? `${formatAmount(targets.fundedTotal, currency)} of ${formatAmount(targets.activeTargetTotal, currency)}`
								: `${targets.progressPercent}% (${formatAmount(targets.fundedTotal, currency)} of ${formatAmount(targets.activeTargetTotal, currency)})`
						}
						className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
					>
						{!hideAmounts && (
							<div
								className="h-full rounded-full bg-emerald-500 transition-[width]"
								style={{ width: `${clampPercent(targets.progressPercent)}%` }}
							/>
						)}
					</div>
					<div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
						<span>
							{targets.snoozedCount > 0
								? `${targets.snoozedCount} snoozed (${formatAmount(targets.snoozedSubtotal, currency)})`
								: `${targets.fundedCount} of ${targets.activeCount} targets funded`}
						</span>
						{targets.referenceMonthlyIncome !== null && (
							<span className="tabular-nums">
								Reference Monthly Income:{" "}
								{formatAmount(targets.referenceMonthlyIncome, currency)}
							</span>
						)}
					</div>
				</div>
			)}
		</div>
	);
}

function ForecastSnapshotBody({
	payload,
	budgetId,
	currency,
}: {
	payload: DashboardBudgetSnapshotForecast;
	budgetId: string;
	currency: string;
}): React.ReactElement {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();

	const leftToBudgetTone = hideAmounts
		? "text-foreground"
		: payload.leftToBudget < 0
			? "text-rose-600 dark:text-rose-400"
			: "text-blue-600 dark:text-blue-400";

	const flex = payload.flex;
	const category = payload.category;

	const flexBudgetPool = flex
		? flex.planned + (flex.rolloverActive ? flex.rolloverCarry : 0)
		: 0;
	const flexSpentPercent = flex ? spentPercent(flex.actual, flexBudgetPool) : 0;
	const flexPacingLabel = flex
		? `Today: Day ${flex.pacing.dayOfMonth} of ${flex.pacing.daysInMonth}`
		: "";

	const categoryBudgetPool = category
		? category.expensePlanned + category.expenseRolloverCarry
		: 0;
	const categorySpentPercent = category
		? spentPercent(category.expenseActual, categoryBudgetPool)
		: 0;

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div>
					<div className="flex flex-wrap items-center gap-2">
						<p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
							Left to Budget
						</p>
						<Badge variant="outline" className="text-[11px]">
							{FORECAST_LAYOUT_LABELS[payload.layout]}
						</Badge>
					</div>
					<p
						className={cn(
							"font-mono text-2xl font-bold tabular-nums",
							leftToBudgetTone,
						)}
					>
						{formatAmount(payload.leftToBudget, currency)}
					</p>
				</div>
				<Link
					to="/budgets/$budgetId/budget"
					params={{ budgetId }}
					className={buttonVariants({ variant: "outline", size: "sm" })}
				>
					Open Budget <ArrowRight />
				</Link>
			</div>

			<div className="grid grid-cols-2 gap-2 text-xs">
				<div className="rounded-lg border border-border bg-muted/40 p-2.5">
					<p className="text-[11px] text-muted-foreground">Expected Income</p>
					<p className="mt-0.5 font-mono font-semibold tabular-nums">
						{formatAmount(payload.expectedIncome, currency)}
					</p>
				</div>
				<div className="rounded-lg border border-border bg-muted/40 p-2.5">
					<p className="text-[11px] text-muted-foreground">Planned Expenses</p>
					<p className="mt-0.5 font-mono font-semibold tabular-nums">
						{formatAmount(payload.plannedExpenses, currency)}
					</p>
				</div>
			</div>

			{flex && (
				<div className="space-y-1.5">
					<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
						<span className="font-medium">Flex Budget</span>
						<span className="font-mono text-muted-foreground tabular-nums">
							{formatAmount(flex.actual, currency)} /{" "}
							{formatAmount(flexBudgetPool, currency)}
						</span>
					</div>
					<div className="relative h-2.5 w-full">
						<div
							role="progressbar"
							aria-label="Flex Budget progress"
							aria-valuemin={0}
							aria-valuemax={100}
							aria-valuenow={hideAmounts ? undefined : flexSpentPercent}
							aria-valuetext={`${formatAmount(flex.actual, currency)} of ${formatAmount(flexBudgetPool, currency)}`}
							className="h-full w-full overflow-hidden rounded-full bg-muted"
						>
							{!hideAmounts && (
								<div
									className={cn(
										"h-full rounded-full transition-[width]",
										flex.remaining < 0 ? "bg-rose-500" : "bg-blue-500",
									)}
									style={{ width: `${flexSpentPercent}%` }}
								/>
							)}
						</div>
						<div
							role="img"
							data-pacing-day={flex.pacing.dayOfMonth}
							aria-label={flexPacingLabel}
							title={flexPacingLabel}
							className="absolute -top-0.5 h-3.5 w-0.5 rounded-full bg-foreground"
							style={{
								left: `${clampPercent(flex.pacing.monthProgressPercent)}%`,
							}}
						/>
					</div>
					<div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
						<span className="tabular-nums">
							Fixed: {formatAmount(flex.fixedPlanned, currency)}
							{flex.nonMonthlyPlanned > 0
								? ` · Non-Monthly: ${formatAmount(flex.nonMonthlyPlanned, currency)}`
								: ""}
							{flex.rolloverActive && flex.rolloverCarry !== 0
								? ` · Rollover: ${formatAmount(flex.rolloverCarry, currency)}`
								: ""}
						</span>
						<span
							className={cn(
								"font-medium tabular-nums",
								hideAmounts
									? "text-muted-foreground"
									: flex.remaining < 0
										? "text-rose-600 dark:text-rose-400"
										: "text-emerald-600 dark:text-emerald-400",
							)}
						>
							{hideAmounts
								? `${formatAmount(flex.remaining, currency)} Flex remaining`
								: flex.remaining < 0
									? `${formatAmount(Math.abs(flex.remaining), currency)} over Flex Budget`
									: `${formatAmount(flex.remaining, currency)} Flex remaining`}
						</span>
					</div>
				</div>
			)}

			{category && (
				<div className="space-y-1.5">
					<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
						<span className="font-medium">Category Spending</span>
						<span className="font-mono text-muted-foreground tabular-nums">
							{formatAmount(category.expenseActual, currency)} /{" "}
							{formatAmount(categoryBudgetPool, currency)}
						</span>
					</div>
					<div
						role="progressbar"
						aria-label="Category spending progress"
						aria-valuemin={0}
						aria-valuemax={100}
						aria-valuenow={hideAmounts ? undefined : categorySpentPercent}
						aria-valuetext={`${formatAmount(category.expenseActual, currency)} of ${formatAmount(categoryBudgetPool, currency)}`}
						className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
					>
						{!hideAmounts && (
							<div
								className={cn(
									"h-full rounded-full transition-[width]",
									category.expenseRemaining < 0 ? "bg-rose-500" : "bg-blue-500",
								)}
								style={{ width: `${categorySpentPercent}%` }}
							/>
						)}
					</div>
					<div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
						<span className="tabular-nums">
							{category.onTrackCount} of {category.totalCategoryCount} on track
							{category.overBudgetCount > 0
								? ` · ${category.overBudgetCount} over budget`
								: ""}
							{category.expenseRolloverCarry !== 0
								? ` · Rollover: ${formatAmount(category.expenseRolloverCarry, currency)}`
								: ""}
						</span>
						<span className="font-medium tabular-nums">
							{hideAmounts
								? `${formatAmount(category.expenseRemaining, currency)} remaining`
								: category.expenseRemaining < 0
									? `${formatAmount(Math.abs(category.expenseRemaining), currency)} over budget`
									: `${formatAmount(category.expenseRemaining, currency)} remaining`}
						</span>
					</div>
				</div>
			)}
		</div>
	);
}

export function BudgetSnapshotBand({
	payload,
	budgetId,
	currency,
}: {
	payload: DashboardBudgetSnapshotPayload;
	budgetId: string;
	currency: string;
}): React.ReactElement {
	if (payload.mode === "zero_based") {
		return (
			<ZeroBasedSnapshotBody
				payload={payload}
				budgetId={budgetId}
				currency={currency}
			/>
		);
	}
	return (
		<ForecastSnapshotBody
			payload={payload}
			budgetId={budgetId}
			currency={currency}
		/>
	);
}
