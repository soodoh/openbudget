import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type {
	ForecastBuiltInFocusedView,
	ForecastCalendarHorizon,
	ForecastLayout,
	Minor,
	Month,
} from "@/lib/contracts/common";
import type { ForecastFocusedViewSelection } from "@/lib/contracts/focused-views";
import type { ForecastPlanTarget } from "@/lib/contracts/forecast";
import { useAmountEditsLocked } from "@/lib/hide-amounts";
import { useFocusedViews } from "@/lib/hooks/use-focused-views";
import {
	useForecastCalendar,
	useForecastMonth,
	useForecastStructure,
	useSetForecastLayout,
	useSetForecastPlanned,
} from "@/lib/hooks/use-forecast";
import { BudgetError } from "./budget-error";
import { ForecastCommandRibbon } from "./forecast-command-ribbon";
import { ForecastMoveRolloverDialog } from "./forecast-dialogs";
import {
	computeFlexAllocation,
	computeMonthPacing,
	type FlexBucketFilter,
	filterForecastCalendarRows,
	filterForecastMonthRows,
	sumForecastCalendarTotals,
} from "./forecast-focused-views";
import { ForecastMonthlyLedger } from "./forecast-monthly-ledger";
import { ForecastYearlyCalendarView } from "./forecast-yearly-calendar";
import { getCurrentMonth } from "./month-navigator";

export function ForecastBudgetView({
	budgetId,
	readOnly,
	initialMonth,
	currency: propCurrency,
}: {
	budgetId: string;
	readOnly: boolean;
	initialMonth?: Month;
	currency?: string;
}) {
	const amountLocked = useAmountEditsLocked(readOnly);
	const [month, setMonth] = useState<Month>(
		() => initialMonth ?? getCurrentMonth(),
	);
	const [year, setYear] = useState<number>(() =>
		Number((initialMonth ?? getCurrentMonth()).slice(0, 4)),
	);
	const [horizon, setHorizon] = useState<ForecastCalendarHorizon>("monthly");
	const [view, setView] = useState<ForecastFocusedViewSelection>("all");
	const [bucketFilter, setBucketFilter] = useState<FlexBucketFilter>("all");
	const [search, setSearch] = useState("");
	const [moveDialogTarget, setMoveDialogTarget] = useState<
		ForecastPlanTarget | "any" | null
	>(null);
	const [error, setError] = useState<string | null>(null);
	const showError = useCallback(
		(failure: Error) => setError(failure.message),
		[],
	);

	if (amountLocked && moveDialogTarget !== null) {
		setMoveDialogTarget(null);
	}

	const monthQuery = useForecastMonth(budgetId, month);
	const structureQuery = useForecastStructure(budgetId, month);
	const calendarQuery = useForecastCalendar(
		budgetId,
		year,
		horizon === "yearly",
	);
	const focusedViews = useFocusedViews(budgetId, true);
	const setLayout = useSetForecastLayout(budgetId);
	const setPlanned = useSetForecastPlanned(budgetId);

	const savedViews = focusedViews.data;
	let viewFilter: ForecastBuiltInFocusedView | ReadonlySet<string>;
	if (typeof view === "string") {
		viewFilter = view;
	} else {
		const saved = savedViews?.find(({ id }) => id === view.savedViewId);
		if (!saved && focusedViews.isSuccess) {
			setView("all");
		}
		viewFilter = new Set(saved?.categoryIds);
	}

	const monthData = monthQuery.data;
	const structureData = structureQuery.data;
	const calendarData = calendarQuery.data;

	const currency = structureData?.currency ?? propCurrency ?? "USD";
	const today = structureData?.today ?? `${month}-01`;
	const groups = structureData?.groups ?? [];
	const rolloverSettings = structureData?.rolloverSettings ?? {};
	const layout: ForecastLayout =
		(horizon === "yearly" ? calendarData?.layout : monthData?.layout) ??
		monthData?.layout ??
		"flex";

	async function handleSavePlanned(input: {
		target: ForecastPlanTarget;
		month: Month;
		amount: Minor;
		applyToFuture: boolean;
	}): Promise<boolean> {
		try {
			await setPlanned.mutateAsync(input);
			return true;
		} catch (failure) {
			showError(
				failure instanceof Error
					? failure
					: new Error("Failed to save Planned amount."),
			);
			return false;
		}
	}

	function handleLayoutChange(nextLayout: ForecastLayout) {
		setBucketFilter("all");
		setLayout.mutate({ layout: nextLayout }, { onError: showError });
	}

	function handleMonthChange(nextMonth: Month) {
		setMonth(nextMonth);
		setYear(Number(nextMonth.slice(0, 4)));
		setError(null);
	}

	function handleHorizonChange(nextHorizon: ForecastCalendarHorizon) {
		if (nextHorizon === "yearly") {
			setYear(Number(month.slice(0, 4)));
		}
		setHorizon(nextHorizon);
	}

	const isInitialPending = monthQuery.isPending || structureQuery.isPending;
	const loadError = monthQuery.error ?? structureQuery.error;

	if (!monthData || !structureData) {
		if (isInitialPending) {
			return (
				<div className="space-y-4">
					<Skeleton className="h-36 w-full" />
					<Skeleton className="h-72 w-full" />
				</div>
			);
		}
		return (
			<div className="space-y-2">
				<p role="alert">
					{loadError?.message ?? "Could not load the Forecast budget."}
				</p>
				<Button
					variant="outline"
					onClick={() => {
						void monthQuery.refetch();
						void structureQuery.refetch();
						if (horizon === "yearly") void calendarQuery.refetch();
					}}
				>
					Try Again
				</Button>
			</div>
		);
	}

	const allMonthRows = [...monthData.rows, ...monthData.hiddenActiveCategories];
	const activeRolloverRows = allMonthRows.filter((row) => row.rolloverActive);

	const allocation =
		monthData.layout === "flex"
			? computeFlexAllocation(allMonthRows, monthData.totals)
			: null;
	const pacing = computeMonthPacing(month, today);

	const filteredMonth = filterForecastMonthRows({
		rows: monthData.rows,
		flexRows: structureData.flexRows ?? [],
		hiddenRows: monthData.hiddenActiveCategories,
		hiddenFlexRows:
			monthData.layout === "flex" ? (structureData.hiddenFlexRows ?? []) : [],
		groups,
		view: viewFilter,
		bucketFilter: monthData.layout === "flex" ? bucketFilter : "all",
		search,
	});

	const referenceCalendarMonth =
		month.slice(0, 4) === String(year)
			? month
			: calendarData?.currentMonth.slice(0, 4) === String(year)
				? calendarData.currentMonth
				: year < Number(today.slice(0, 4))
					? `${String(year).padStart(4, "0")}-12`
					: `${String(year).padStart(4, "0")}-01`;

	const filteredCalendarRows = calendarData
		? filterForecastCalendarRows({
				rows: calendarData.rows,
				groups,
				view: viewFilter,
				referenceMonth: referenceCalendarMonth,
				search,
			})
		: [];
	const filteredCalendarHiddenRows = calendarData
		? filterForecastCalendarRows({
				rows: calendarData.hiddenActiveCategories,
				groups,
				view: viewFilter,
				referenceMonth: referenceCalendarMonth,
				search,
			})
		: [];

	const yearlyTotals =
		calendarData && calendarData.year === year
			? sumForecastCalendarTotals(calendarData.months)
			: null;
	const ribbonTotals = horizon === "yearly" ? yearlyTotals : monthData.totals;

	return (
		<div className="min-w-0 space-y-4">
			{error && (
				<BudgetError message={error} onDismiss={() => setError(null)} />
			)}

			{focusedViews.isError && (
				<div className="flex items-center gap-2 text-sm">
					<p role="alert">Saved Focused Views could not be loaded.</p>
					<Button
						size="xs"
						variant="outline"
						onClick={() => void focusedViews.refetch()}
						disabled={focusedViews.isFetching}
					>
						Retry saved Focused Views
					</Button>
				</div>
			)}

			<ForecastCommandRibbon
				budgetId={budgetId}
				month={month}
				onMonthChange={handleMonthChange}
				year={year}
				onYearChange={setYear}
				horizon={horizon}
				onHorizonChange={handleHorizonChange}
				layout={layout}
				layoutPending={setLayout.isPending}
				onLayoutChange={handleLayoutChange}
				totals={ribbonTotals}
				currency={currency}
				allocation={allocation}
				bucketFilter={bucketFilter}
				onBucketFilterChange={setBucketFilter}
				view={view}
				onViewChange={setView}
				savedViews={savedViews}
				groups={groups}
				search={search}
				onSearchChange={setSearch}
				activeRolloverRowCount={activeRolloverRows.length}
				readOnly={readOnly}
				onOpenMoveRollover={() => setMoveDialogTarget("any")}
				onError={showError}
			/>

			{horizon === "yearly" ? (
				calendarData ? (
					<ForecastYearlyCalendarView
						budgetId={budgetId}
						calendar={calendarData}
						visibleRows={filteredCalendarRows}
						visibleHiddenRows={filteredCalendarHiddenRows}
						groups={groups}
						currency={currency}
						planSavePending={setPlanned.isPending}
						readOnly={readOnly}
						onSavePlanned={handleSavePlanned}
					/>
				) : calendarQuery.isPending ? (
					<Skeleton className="h-72 w-full" />
				) : (
					<div className="space-y-2">
						<p role="alert">
							{calendarQuery.error?.message ??
								"Could not load the Yearly Budget Calendar."}
						</p>
						<Button
							variant="outline"
							onClick={() => void calendarQuery.refetch()}
						>
							Try Again
						</Button>
					</div>
				)
			) : (
				<ForecastMonthlyLedger
					budgetId={budgetId}
					month={month}
					layout={monthData.layout}
					currency={currency}
					pacing={pacing}
					rows={filteredMonth.rows}
					flexSubRows={filteredMonth.flexRows}
					hiddenActiveCategories={filteredMonth.hiddenRows}
					uncategorized={monthData.uncategorized}
					groups={groups}
					rolloverSettings={rolloverSettings}
					filtered={filteredMonth.filtered}
					hasFocusedViewFilter={view !== "all"}
					activeRolloverRowCount={activeRolloverRows.length}
					planSavePending={setPlanned.isPending}
					readOnly={readOnly}
					onSavePlanned={handleSavePlanned}
					onOpenMoveRollover={(fromTarget) => setMoveDialogTarget(fromTarget)}
					onError={showError}
				/>
			)}

			{!amountLocked && (
				<ForecastMoveRolloverDialog
					budgetId={budgetId}
					open={moveDialogTarget !== null}
					onOpenChange={(open) => {
						if (!open) setMoveDialogTarget(null);
					}}
					month={month}
					currency={currency}
					readOnly={readOnly}
					activeRolloverRows={activeRolloverRows}
					defaultFromTarget={
						moveDialogTarget !== null && moveDialogTarget !== "any"
							? moveDialogTarget
							: undefined
					}
					onError={showError}
				/>
			)}
		</div>
	);
}
