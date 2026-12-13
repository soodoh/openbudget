import { AlertTriangle, ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Popover,
	PopoverContent,
	PopoverTitle,
	PopoverTrigger,
} from "@/components/ui/popover";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import {
	BUDGETING_SCOPE_LABELS,
	FLEX_BUCKET_LABELS,
	FORECAST_ANNUAL_TOTAL_MODE_LABELS,
	type ForecastAnnualTotalMode,
	type Minor,
	type Month,
	UNCATEGORIZED_TRANSACTION_LABELS,
} from "@/lib/contracts/common";
import {
	type ForecastCalendarCell,
	type ForecastCalendarRow,
	type ForecastPlanTarget,
	type ForecastStructureGroup,
	type ForecastYearlyCalendar,
	forecastPlanTargetKey,
} from "@/lib/contracts/forecast";
import { useFormatAmount, useHideAmounts } from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";
import { ForecastTransactionDrilldown } from "./forecast-dialogs";
import {
	categoryIdsForTarget,
	formatShortMonth,
} from "./forecast-focused-views";
import {
	ForecastPlannedPopover,
	formatSignedForecastAmount,
} from "./forecast-planned-popover";

export function ForecastYearlyCalendarView({
	budgetId,
	calendar,
	visibleRows,
	groups,
	currency,
	planSavePending,
	readOnly,
	onSavePlanned,
}: {
	budgetId: string;
	calendar: ForecastYearlyCalendar;
	visibleRows: readonly ForecastCalendarRow[];
	groups: readonly ForecastStructureGroup[];
	currency: string;
	planSavePending: boolean;
	readOnly: boolean;
	onSavePlanned: (input: {
		target: ForecastPlanTarget;
		month: Month;
		amount: Minor;
		applyToFuture: boolean;
	}) => Promise<boolean>;
}) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	const [annualMode, setAnnualMode] =
		useState<ForecastAnnualTotalMode>("projected_actual");
	const [showPastVariance, setShowPastVariance] = useState(false);
	const [showSummaryDetails, setShowSummaryDetails] = useState(false);
	const [showHiddenRows, setShowHiddenRows] = useState(false);

	const uncategorizedMonths = calendar.months.filter(
		({ uncategorized }) =>
			uncategorized.inflow > 0 || uncategorized.outflow > 0,
	);

	const annualLeftToBudget = calendar.months.reduce(
		(sum, m) => sum + m.totals.leftToBudget,
		0,
	);
	const annualExpectedIncome = calendar.months.reduce(
		(sum, m) => sum + m.totals.expectedIncome,
		0,
	);
	const annualPlannedExpenses = calendar.months.reduce(
		(sum, m) => sum + m.totals.plannedExpenses,
		0,
	);
	const annualPlannedGoals = calendar.months.reduce(
		(sum, m) => sum + m.totals.plannedGoals,
		0,
	);
	const annualActualCashFlow = calendar.months.reduce(
		(sum, m) => sum + m.totals.actualCashFlow,
		0,
	);

	return (
		<section aria-label="Yearly Budget Calendar" className="space-y-3">
			{uncategorizedMonths.length > 0 && (
				<section
					aria-label="Uncategorized yearly activity"
					className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50/70 px-4 py-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
				>
					<AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
					<span>
						<strong>{`${UNCATEGORIZED_TRANSACTION_LABELS.forecast} activity in ${calendar.year}:`}</strong>{" "}
						{uncategorizedMonths
							.map(({ month, uncategorized }) => {
								const parts: string[] = [];
								if (uncategorized.outflow > 0) {
									parts.push(
										`-${formatAmount(uncategorized.outflow, currency)}`,
									);
								}
								if (uncategorized.inflow > 0) {
									parts.push(
										`+${formatAmount(uncategorized.inflow, currency)}`,
									);
								}
								return `${formatShortMonth(month)} (${hideAmounts ? formatAmount(0, currency) : parts.join(" / ")})`;
							})
							.join(", ")}
					</span>
				</section>
			)}

			<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
				<span className="text-muted-foreground">
					Past months show Actual (click to inspect transactions). Current and
					future months edit Planned inline.
				</span>
				<div className="flex flex-wrap items-center gap-2">
					<Button
						type="button"
						size="xs"
						variant={showPastVariance ? "secondary" : "outline"}
						aria-pressed={showPastVariance}
						onClick={() => setShowPastVariance((prev) => !prev)}
					>
						Past Variance
					</Button>
					<Button
						type="button"
						size="xs"
						variant="outline"
						onClick={() =>
							setAnnualMode((prev) =>
								prev === "projected_actual"
									? "full_year_planned"
									: "projected_actual",
							)
						}
					>
						{`Annual Total: ${FORECAST_ANNUAL_TOTAL_MODE_LABELS[annualMode]}`}
					</Button>
				</div>
			</div>

			<div className="isolate max-h-[72dvh] overflow-auto rounded-xl border bg-card">
				<table className="w-full border-collapse text-xs">
					<thead className="sticky top-0 z-30 bg-card shadow-2xs">
						<tr className="border-b bg-muted/60 font-semibold text-muted-foreground">
							<th
								scope="col"
								className="sticky left-0 z-40 min-w-[180px] border-r bg-muted px-3 py-2 text-left sm:min-w-[210px]"
							>
								Category
							</th>
							{calendar.months.map(({ month }) => (
								<th
									key={month}
									scope="col"
									className={cn(
										"min-w-[92px] px-2 py-2 text-right",
										month === calendar.currentMonth &&
											"bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
									)}
								>
									{formatShortMonth(month)}
								</th>
							))}
							<th
								scope="col"
								className="sticky right-0 z-40 min-w-[116px] border-l bg-muted px-3 py-2 text-right"
							>
								<div>{`${calendar.year} Total`}</div>
								<div className="text-[10px] font-normal">
									{FORECAST_ANNUAL_TOTAL_MODE_LABELS[annualMode]}
								</div>
							</th>
						</tr>

						{/* Sticky Top Monthly Summary Header leading with Left to Budget */}
						<tr className="border-b bg-emerald-500/5 font-bold">
							<th
								scope="row"
								className="sticky left-0 z-40 border-r bg-card px-3 py-1.5 text-left"
							>
								<button
									type="button"
									aria-expanded={showSummaryDetails}
									onClick={() => setShowSummaryDetails((prev) => !prev)}
									className="inline-flex items-center gap-1 text-left font-bold hover:underline"
								>
									{showSummaryDetails ? (
										<ChevronDown className="size-3.5" aria-hidden="true" />
									) : (
										<ChevronRight className="size-3.5" aria-hidden="true" />
									)}
									<span>Left to Budget</span>
								</button>
							</th>
							{calendar.months.map(({ month, totals }) => (
								<td
									key={month}
									className={cn(
										"px-2 py-1.5 text-right tabular-nums",
										!hideAmounts &&
											(totals.leftToBudget < 0
												? "text-red-600 dark:text-red-400"
												: "text-emerald-700 dark:text-emerald-400"),
									)}
								>
									{formatAmount(totals.leftToBudget, currency)}
								</td>
							))}
							<td className="sticky right-0 z-40 border-l bg-card px-3 py-1.5 text-right tabular-nums">
								{formatAmount(annualLeftToBudget, currency)}
							</td>
						</tr>

						{showSummaryDetails && (
							<>
								<SummaryHeaderRow
									label="Expected Income"
									months={calendar.months.map((m) => ({
										month: m.month,
										value: m.totals.expectedIncome,
									}))}
									annual={annualExpectedIncome}
									currency={currency}
								/>
								<SummaryHeaderRow
									label="Planned Expenses"
									months={calendar.months.map((m) => ({
										month: m.month,
										value: m.totals.plannedExpenses,
									}))}
									annual={annualPlannedExpenses}
									currency={currency}
								/>
								<SummaryHeaderRow
									label="Planned Goals"
									months={calendar.months.map((m) => ({
										month: m.month,
										value: m.totals.plannedGoals,
									}))}
									annual={annualPlannedGoals}
									currency={currency}
								/>
								<SummaryHeaderRow
									label="Actual Cash Flow"
									months={calendar.months.map((m) => ({
										month: m.month,
										value: m.totals.actualCashFlow,
									}))}
									annual={annualActualCashFlow}
									currency={currency}
									signed
								/>
							</>
						)}
					</thead>

					<tbody>
						{visibleRows.length === 0 ? (
							<tr>
								<td
									colSpan={14}
									className="px-4 py-6 text-center text-sm text-muted-foreground"
								>
									No categories match your filters.
								</td>
							</tr>
						) : (
							visibleRows.map((row) => (
								<YearlyCalendarRowItem
									key={forecastPlanTargetKey(row.target)}
									budgetId={budgetId}
									row={row}
									calendar={calendar}
									groups={groups}
									currency={currency}
									annualMode={annualMode}
									showPastVariance={showPastVariance}
									planSavePending={planSavePending}
									readOnly={readOnly}
									onSavePlanned={onSavePlanned}
								/>
							))
						)}

						{calendar.hiddenActiveCategories.length > 0 && (
							<>
								<tr className="border-t bg-muted/25">
									<td
										colSpan={14}
										className="sticky left-0 px-3 py-1.5 font-medium text-muted-foreground"
									>
										<button
											type="button"
											aria-expanded={showHiddenRows}
											onClick={() => setShowHiddenRows((prev) => !prev)}
											className="inline-flex items-center gap-1.5 hover:underline"
										>
											{showHiddenRows ? (
												<ChevronDown className="size-3.5" aria-hidden="true" />
											) : (
												<ChevronRight className="size-3.5" aria-hidden="true" />
											)}
											<span>
												{`Hidden Categories (${calendar.hiddenActiveCategories.length} active in ${calendar.year})`}
											</span>
										</button>
									</td>
								</tr>
								{showHiddenRows &&
									calendar.hiddenActiveCategories.map((hiddenRow) => (
										<YearlyCalendarRowItem
											key={`hidden:${forecastPlanTargetKey(hiddenRow.target)}`}
											budgetId={budgetId}
											row={hiddenRow}
											calendar={calendar}
											groups={groups}
											currency={currency}
											annualMode={annualMode}
											showPastVariance={showPastVariance}
											planSavePending={planSavePending}
											readOnly={readOnly}
											onSavePlanned={onSavePlanned}
											isHiddenRow
										/>
									))}
							</>
						)}
					</tbody>
				</table>
			</div>
		</section>
	);
}

function SummaryHeaderRow({
	label,
	months,
	annual,
	currency,
	signed = false,
}: {
	label: string;
	months: readonly { month: Month; value: Minor }[];
	annual: Minor;
	currency: string;
	signed?: boolean;
}) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	const renderVal = (val: Minor) =>
		signed
			? formatSignedForecastAmount(val, currency, formatAmount, hideAmounts)
			: formatAmount(val, currency);

	return (
		<tr className="border-b bg-muted/20 font-medium text-muted-foreground">
			<th
				scope="row"
				className="sticky left-0 z-40 border-r bg-card px-3 py-1 pl-6 text-left font-medium"
			>
				{label}
			</th>
			{months.map(({ month, value }) => (
				<td key={month} className="px-2 py-1 text-right tabular-nums">
					{renderVal(value)}
				</td>
			))}
			<td className="sticky right-0 z-40 border-l bg-card px-3 py-1 text-right tabular-nums">
				{renderVal(annual)}
			</td>
		</tr>
	);
}

function YearlyCalendarRowItem({
	budgetId,
	row,
	calendar,
	groups,
	currency,
	annualMode,
	showPastVariance,
	planSavePending,
	readOnly,
	onSavePlanned,
	isHiddenRow = false,
}: {
	budgetId: string;
	row: ForecastCalendarRow;
	calendar: ForecastYearlyCalendar;
	groups: readonly ForecastStructureGroup[];
	currency: string;
	annualMode: ForecastAnnualTotalMode;
	showPastVariance: boolean;
	planSavePending: boolean;
	readOnly: boolean;
	onSavePlanned: (input: {
		target: ForecastPlanTarget;
		month: Month;
		amount: Minor;
		applyToFuture: boolean;
	}) => Promise<boolean>;
	isHiddenRow?: boolean;
}) {
	const formatAmount = useFormatAmount();
	const annualTotal =
		annualMode === "projected_actual"
			? row.annualProjectedActual
			: row.annualFullYearPlanned;

	const subTag =
		row.groupKind === "income"
			? "Income"
			: row.target.kind === "flex_budget"
				? "Lump Sum"
				: row.target.kind === "category_group"
					? row.flexBucket
						? `${FLEX_BUCKET_LABELS[row.flexBucket]} · ${BUDGETING_SCOPE_LABELS.by_group}`
						: BUDGETING_SCOPE_LABELS.by_group
					: calendar.layout === "flex" && row.flexBucket
						? FLEX_BUCKET_LABELS[row.flexBucket]
						: (row.groupName ?? "");

	const drilldownCategoryIds = categoryIdsForTarget(row.target, groups);

	return (
		<tr
			className={cn(
				"border-b border-border/50 hover:bg-muted/20",
				isHiddenRow && "italic text-muted-foreground",
			)}
		>
			<th
				scope="row"
				className="sticky left-0 z-20 border-r bg-card px-3 py-1.5 text-left font-medium"
			>
				<div className="truncate">{row.name}</div>
				{subTag && (
					<div className="truncate text-[10px] font-normal text-muted-foreground">
						{subTag}
					</div>
				)}
			</th>

			{calendar.months.map(({ month }, index) => {
				const cell = row.months[index];
				const isPast = month < calendar.currentMonth;
				const isCurrent = month === calendar.currentMonth;

				if (!cell) {
					return (
						<td
							key={month}
							className={cn(
								"px-1.5 py-1 text-right text-muted-foreground/50 tabular-nums",
								isPast && "bg-muted/15",
							)}
						>
							—
						</td>
					);
				}

				return (
					<td
						key={month}
						className={cn(
							"px-1.5 py-1 text-right align-top tabular-nums",
							isPast && "bg-muted/15",
							isCurrent && "bg-indigo-500/5",
						)}
					>
						{isPast ? (
							<PastMonthCalendarCell
								budgetId={budgetId}
								rowName={row.name}
								groupKind={row.groupKind}
								cell={cell}
								currency={currency}
								showPastVariance={showPastVariance}
								categoryIds={drilldownCategoryIds}
							/>
						) : (
							<div className="space-y-0.5">
								{isHiddenRow ? (
									<div className="px-1.5 py-0.5 font-medium">
										{formatAmount(cell.planned, currency)}
									</div>
								) : (
									<ForecastPlannedPopover
										budgetId={budgetId}
										target={row.target}
										label={row.name}
										month={month}
										currency={currency}
										currentPlanned={cell.planned}
										readOnly={readOnly}
										pending={planSavePending}
										includeMonthInAriaLabel
										compact
										onSave={onSavePlanned}
									/>
								)}
								{isCurrent && (
									<div className="px-1.5 text-[10px] text-muted-foreground">
										{`${formatAmount(cell.actual, currency)} act`}
									</div>
								)}
							</div>
						)}
					</td>
				);
			})}

			<td className="sticky right-0 z-20 border-l bg-card px-3 py-1.5 text-right font-semibold tabular-nums">
				{formatAmount(annualTotal, currency)}
			</td>
		</tr>
	);
}

function PastMonthCalendarCell({
	budgetId,
	rowName,
	groupKind,
	cell,
	currency,
	showPastVariance,
	categoryIds,
}: {
	budgetId: string;
	rowName: string;
	groupKind: "income" | "expense";
	cell: ForecastCalendarCell;
	currency: string;
	showPastVariance: boolean;
	categoryIds: readonly string[];
}) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	const [open, setOpen] = useState(false);

	const variance =
		groupKind === "income"
			? cell.actual - cell.planned
			: cell.planned - cell.actual;
	const signedVariance = formatSignedForecastAmount(
		variance,
		currency,
		formatAmount,
		hideAmounts,
	);
	const monthLabel = formatShortMonth(cell.month, true);
	const tooltipText = `Actual ${formatAmount(cell.actual, currency)} vs Planned ${formatAmount(cell.planned, currency)} (${signedVariance})`;

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<Tooltip>
				<TooltipTrigger
					render={
						<PopoverTrigger
							render={
								<button
									type="button"
									aria-label={`View ${rowName} transactions for ${monthLabel}: ${formatAmount(cell.actual, currency)}`}
									className="w-full rounded px-1.5 py-0.5 text-right transition-colors hover:bg-muted/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
								>
									<span className="block font-medium">
										{formatAmount(cell.actual, currency)}
									</span>
									{showPastVariance && variance !== 0 && (
										<span
											className={cn(
												"block text-[10px]",
												!hideAmounts &&
													(variance < 0
														? "text-red-600 dark:text-red-400"
														: "text-emerald-600 dark:text-emerald-400"),
											)}
										>
											{signedVariance}
										</span>
									)}
								</button>
							}
						/>
					}
				/>
				<TooltipContent className="text-xs">{tooltipText}</TooltipContent>
			</Tooltip>
			<PopoverContent align="center" className="w-80 p-3">
				<PopoverTitle className="mb-2 text-xs font-semibold">
					{`${rowName} · ${monthLabel} Transactions`}
				</PopoverTitle>
				{open && (
					<ForecastTransactionDrilldown
						budgetId={budgetId}
						month={cell.month}
						currency={currency}
						categoryIds={categoryIds}
					/>
				)}
			</PopoverContent>
		</Popover>
	);
}
