import { ArrowRightLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	FLEX_BUCKET_LABELS,
	FLEX_BUCKETS,
	FORECAST_BUILT_IN_FOCUSED_VIEW_LABELS,
	FORECAST_BUILT_IN_FOCUSED_VIEWS,
	FORECAST_CALENDAR_HORIZON_LABELS,
	FORECAST_CALENDAR_HORIZONS,
	FORECAST_LAYOUT_LABELS,
	FORECAST_LAYOUTS,
	type ForecastCalendarHorizon,
	type ForecastLayout,
	type Month,
} from "@/lib/contracts/common";
import type {
	ForecastFocusedViewSelection,
	SavedFocusedView,
} from "@/lib/contracts/focused-views";
import type {
	ForecastMonthTotals,
	ForecastStructureGroup,
} from "@/lib/contracts/forecast";
import {
	AMOUNT_MASK,
	useAmountEditsLocked,
	useFormatAmount,
	useHideAmounts,
} from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";
import { FocusedViewManager } from "./focused-view-manager";
import { ForecastQuickFillMenu } from "./forecast-dialogs";
import type {
	FlexAllocationSummary,
	FlexBucketFilter,
} from "./forecast-focused-views";
import { formatSignedForecastAmount } from "./forecast-planned-popover";
import { MonthNavigator } from "./month-navigator";

const BUCKET_DOT_CLASSES = {
	fixed: "bg-slate-600 dark:bg-slate-400",
	non_monthly: "bg-indigo-500",
	flex: "bg-sky-500",
} as const;

export function ForecastCommandRibbon({
	budgetId,
	month,
	onMonthChange,
	year,
	onYearChange,
	horizon,
	onHorizonChange,
	layout,
	layoutPending,
	onLayoutChange,
	totals,
	currency,
	allocation,
	bucketFilter,
	onBucketFilterChange,
	view,
	onViewChange,
	savedViews,
	groups,
	search,
	onSearchChange,
	activeRolloverRowCount,
	readOnly,
	onOpenMoveRollover,
	onError,
}: {
	budgetId: string;
	month: Month;
	onMonthChange: (month: Month) => void;
	year: number;
	onYearChange: (year: number) => void;
	horizon: ForecastCalendarHorizon;
	onHorizonChange: (horizon: ForecastCalendarHorizon) => void;
	layout: ForecastLayout;
	layoutPending: boolean;
	onLayoutChange: (layout: ForecastLayout) => void;
	totals: ForecastMonthTotals;
	currency: string;
	allocation: FlexAllocationSummary | null;
	bucketFilter: FlexBucketFilter;
	onBucketFilterChange: (filter: FlexBucketFilter) => void;
	view: ForecastFocusedViewSelection;
	onViewChange: (view: ForecastFocusedViewSelection) => void;
	savedViews?: SavedFocusedView[];
	groups: readonly ForecastStructureGroup[];
	search: string;
	onSearchChange: (search: string) => void;
	activeRolloverRowCount: number;
	readOnly: boolean;
	onOpenMoveRollover: () => void;
	onError: (error: Error) => void;
}) {
	const amountLocked = useAmountEditsLocked(readOnly);
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();

	const viewOptions: {
		key: string;
		label: string;
		active: boolean;
		value: ForecastFocusedViewSelection;
	}[] = [
		...FORECAST_BUILT_IN_FOCUSED_VIEWS.map((id) => ({
			key: id,
			label: FORECAST_BUILT_IN_FOCUSED_VIEW_LABELS[id],
			active: view === id,
			value: id,
		})),
		...(savedViews ?? []).map(({ id, name }) => ({
			key: id,
			label: name,
			active: typeof view !== "string" && view.savedViewId === id,
			value: { savedViewId: id },
		})),
	];

	return (
		<section
			aria-label="Forecast Command Ribbon"
			className="sticky top-0 z-20 space-y-3 rounded-xl border bg-card/95 p-3.5 shadow-xs backdrop-blur"
		>
			<div className="flex flex-wrap items-center justify-between gap-2.5">
				<div className="flex flex-wrap items-center gap-2">
					{horizon === "monthly" ? (
						<MonthNavigator month={month} onMonthChange={onMonthChange} />
					) : (
						<div className="inline-flex items-center gap-1">
							<Button
								type="button"
								variant="ghost"
								size="icon-sm"
								disabled={year <= 1}
								aria-label="Previous year"
								onClick={() => onYearChange(year - 1)}
							>
								<ChevronLeft />
							</Button>
							<span className="min-w-20 text-center text-sm font-semibold tabular-nums">
								{`${year}`}
							</span>
							<Button
								type="button"
								variant="ghost"
								size="icon-sm"
								disabled={year >= 9999}
								aria-label="Next year"
								onClick={() => onYearChange(year + 1)}
							>
								<ChevronRight />
							</Button>
						</div>
					)}

					<fieldset
						aria-label="Budget Calendar horizon"
						className="inline-flex rounded-lg border bg-muted/50 p-0.5 text-xs"
					>
						{FORECAST_CALENDAR_HORIZONS.map((item) => {
							const active = horizon === item;
							return (
								<button
									key={item}
									type="button"
									aria-pressed={active}
									onClick={() => onHorizonChange(item)}
									className={cn(
										"rounded-md px-2.5 py-1 font-medium transition-colors",
										active
											? "bg-background text-foreground shadow-xs"
											: "text-muted-foreground hover:text-foreground",
									)}
								>
									{FORECAST_CALENDAR_HORIZON_LABELS[item]}
								</button>
							);
						})}
					</fieldset>

					<fieldset
						aria-label="Forecast Layout switcher"
						className="inline-flex rounded-lg border bg-muted/50 p-0.5 text-xs"
					>
						{FORECAST_LAYOUTS.map((item) => {
							const active = layout === item;
							return (
								<button
									key={item}
									type="button"
									aria-pressed={active}
									disabled={readOnly || layoutPending}
									onClick={() => {
										if (!active) onLayoutChange(item);
									}}
									className={cn(
										"rounded-md px-2.5 py-1 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
										active
											? "bg-background text-foreground shadow-xs"
											: "text-muted-foreground hover:text-foreground",
									)}
								>
									{FORECAST_LAYOUT_LABELS[item]}
								</button>
							);
						})}
					</fieldset>
				</div>

				{horizon === "monthly" && (
					<div className="flex flex-wrap items-center gap-2">
						<ForecastQuickFillMenu
							budgetId={budgetId}
							month={month}
							currency={currency}
							readOnly={readOnly}
							onError={onError}
						/>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={amountLocked || activeRolloverRowCount < 2}
							onClick={onOpenMoveRollover}
							className="gap-1.5"
						>
							<ArrowRightLeft className="size-3.5" aria-hidden="true" />
							<span>Move Rollover</span>
						</Button>
					</div>
				)}
			</div>

			<div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
				<KpiTile
					label="Expected Income"
					value={formatAmount(totals.expectedIncome, currency)}
					subLabel={`Actual: ${formatAmount(totals.actualIncome, currency)}`}
				/>
				<KpiTile
					label="Planned Expenses"
					prefix="−"
					value={formatAmount(totals.plannedExpenses, currency)}
					subLabel={`Actual: ${formatAmount(totals.actualExpenses, currency)}`}
				/>
				<KpiTile
					label="Planned Goals"
					prefix="−"
					value={formatAmount(totals.plannedGoals, currency)}
					subLabel="Reserved for Goals"
				/>
				<KpiTile
					label="Left to Budget"
					prefix="="
					value={formatAmount(totals.leftToBudget, currency)}
					subLabel="Expected − Planned"
					tone={
						hideAmounts
							? "neutral"
							: totals.leftToBudget < 0
								? "danger"
								: "good"
					}
				/>
				<KpiTile
					label="Actual Cash Flow"
					value={formatSignedForecastAmount(
						totals.actualCashFlow,
						currency,
						formatAmount,
						hideAmounts,
					)}
					subLabel="Actual Income − Expenses"
				/>
			</div>

			{layout === "flex" && horizon === "monthly" && allocation && (
				<section
					aria-label="Flex Allocation Bar"
					className="space-y-1.5 pt-0.5"
				>
					<div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
						{hideAmounts ? (
							<div
								className="h-full w-full bg-muted-foreground/30"
								title={`Allocation: ${AMOUNT_MASK}`}
							/>
						) : (
							<>
								<div
									style={{
										width: `${allocation.buckets.fixed.barWidthPercent}%`,
									}}
									className="bg-slate-600 transition-all dark:bg-slate-400"
									title={`${FLEX_BUCKET_LABELS.fixed}: ${allocation.buckets.fixed.percent}% (${formatAmount(allocation.buckets.fixed.planned, currency)})`}
								/>
								<div
									style={{
										width: `${allocation.buckets.non_monthly.barWidthPercent}%`,
									}}
									className="bg-indigo-500 transition-all"
									title={`${FLEX_BUCKET_LABELS.non_monthly}: ${allocation.buckets.non_monthly.percent}% (${formatAmount(allocation.buckets.non_monthly.planned, currency)})`}
								/>
								<div
									style={{
										width: `${allocation.buckets.flex.barWidthPercent}%`,
									}}
									className="bg-sky-500 transition-all"
									title={`${FLEX_BUCKET_LABELS.flex}: ${allocation.buckets.flex.percent}% (${formatAmount(allocation.buckets.flex.planned, currency)})`}
								/>
								<div
									style={{ width: `${allocation.goalsBarWidthPercent}%` }}
									className="bg-emerald-500 transition-all"
									title={`Planned Goals: ${allocation.goalsPercent}% (${formatAmount(totals.plannedGoals, currency)})`}
								/>
								{allocation.leftToBudgetBarWidthPercent > 0 && (
									<div
										style={{
											width: `${allocation.leftToBudgetBarWidthPercent}%`,
										}}
										className="bg-emerald-500/20"
										title={`Left to Budget: ${allocation.leftToBudgetPercent}% (${formatAmount(totals.leftToBudget, currency)})`}
									/>
								)}
							</>
						)}
					</div>
					<div className="flex flex-wrap items-center gap-1.5 text-xs">
						<button
							type="button"
							aria-pressed={bucketFilter === "all"}
							onClick={() => onBucketFilterChange("all")}
							className={cn(
								"inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 transition-colors",
								bucketFilter === "all"
									? "border-primary bg-primary text-primary-foreground"
									: "bg-background hover:bg-muted",
							)}
						>
							<span>All Buckets</span>
						</button>
						{FLEX_BUCKETS.map((bucket) => {
							const info = allocation.buckets[bucket];
							const active = bucketFilter === bucket;
							const label = hideAmounts
								? `${FLEX_BUCKET_LABELS[bucket]} (${AMOUNT_MASK} left)`
								: `${FLEX_BUCKET_LABELS[bucket]} ${info.percent}% (${formatAmount(info.remaining, currency)} left)`;
							return (
								<button
									key={bucket}
									type="button"
									aria-pressed={active}
									onClick={() => onBucketFilterChange(bucket)}
									className={cn(
										"inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 transition-colors",
										active
											? "border-primary bg-primary text-primary-foreground"
											: "bg-background hover:bg-muted",
									)}
								>
									<span
										aria-hidden="true"
										className={cn(
											"size-2 rounded-full",
											BUCKET_DOT_CLASSES[bucket],
										)}
									/>
									<span className="tabular-nums">{label}</span>
								</button>
							);
						})}
					</div>
				</section>
			)}

			<div className="flex flex-wrap items-center gap-2 pt-0.5">
				<fieldset
					aria-label="Focused Views"
					className="flex flex-wrap items-center gap-1"
				>
					{viewOptions.map((option) => (
						<Button
							key={option.key}
							type="button"
							variant={option.active ? "secondary" : "outline"}
							size="sm"
							className="rounded-full"
							aria-pressed={option.active}
							onClick={() => onViewChange(option.value)}
						>
							{option.label}
						</Button>
					))}
					<FocusedViewManager
						budgetId={budgetId}
						groups={groups}
						views={savedViews}
						readOnly={readOnly}
					/>
				</fieldset>
				<Input
					type="search"
					aria-label="Search categories"
					placeholder="Search categories"
					value={search}
					onChange={(event) => onSearchChange(event.target.value)}
					className="h-8 min-w-36 flex-1 sm:max-w-xs"
				/>
			</div>
		</section>
	);
}

function KpiTile({
	label,
	prefix,
	value,
	subLabel,
	tone = "neutral",
}: {
	label: string;
	prefix?: string;
	value: string;
	subLabel: string;
	tone?: "neutral" | "good" | "danger";
}) {
	return (
		<div
			className={cn(
				"rounded-lg border px-3 py-2",
				tone === "good" &&
					"border-emerald-200 bg-emerald-50/70 dark:border-emerald-900 dark:bg-emerald-950/40",
				tone === "danger" &&
					"border-red-200 bg-red-50/70 dark:border-red-900 dark:bg-red-950/40",
			)}
		>
			<div className="text-[11px] font-medium text-muted-foreground">
				{prefix ? `${prefix} ${label}` : label}
			</div>
			<div className="text-base font-bold tabular-nums">{value}</div>
			<div className="text-[11px] text-muted-foreground tabular-nums">
				{subLabel}
			</div>
		</div>
	);
}
