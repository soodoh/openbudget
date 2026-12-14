import { AlertTriangle, ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	BUDGETING_SCOPE_LABELS,
	CATEGORY_GROUP_KIND_LABELS,
	FLEX_BUCKET_LABELS,
	type ForecastLayout,
	type Minor,
	type Month,
	UNCATEGORIZED_TRANSACTION_LABELS,
} from "@/lib/contracts/common";
import {
	type ForecastMonthRow,
	type ForecastPlanTarget,
	type ForecastStructureGroup,
	forecastPlanTargetKey,
	type RolloverSettings,
} from "@/lib/contracts/forecast";
import { useFormatAmount, useHideAmounts } from "@/lib/hide-amounts";
import { useSetBudgetingScope } from "@/lib/hooks/use-forecast";
import { cn } from "@/lib/utils";
import { ForecastTransactionDrilldown } from "./forecast-dialogs";
import { formatShortMonth, type MonthPacing } from "./forecast-focused-views";
import {
	ForecastPlannedPopover,
	formatSignedForecastAmount,
} from "./forecast-planned-popover";
import {
	ForecastRolloverPill,
	ForecastRowFooterBar,
} from "./forecast-progress-bar";
import { ForecastRowAccordion } from "./forecast-row-accordion";

export function ForecastMonthlyLedger({
	budgetId,
	month,
	layout,
	currency,
	pacing,
	rows,
	flexSubRows,
	hiddenActiveCategories,
	uncategorized,
	groups,
	rolloverSettings,
	filtered,
	hasFocusedViewFilter,
	activeRolloverRowCount,
	planSavePending,
	readOnly,
	onSavePlanned,
	onOpenMoveRollover,
	onError,
}: {
	budgetId: string;
	month: Month;
	layout: ForecastLayout;
	currency: string;
	pacing: MonthPacing;
	rows: readonly ForecastMonthRow[];
	flexSubRows: readonly ForecastMonthRow[];
	hiddenActiveCategories: readonly ForecastMonthRow[];
	uncategorized: { inflow: Minor; outflow: Minor };
	groups: readonly ForecastStructureGroup[];
	rolloverSettings: Readonly<Record<string, RolloverSettings>>;
	filtered: boolean;
	hasFocusedViewFilter: boolean;
	activeRolloverRowCount: number;
	planSavePending: boolean;
	readOnly: boolean;
	onSavePlanned: (input: {
		target: ForecastPlanTarget;
		month: Month;
		amount: Minor;
		applyToFuture: boolean;
	}) => Promise<boolean>;
	onOpenMoveRollover: (fromTarget: ForecastPlanTarget) => void;
	onError: (error: Error) => void;
}) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	const setBudgetingScope = useSetBudgetingScope(budgetId);
	const [expandedKey, setExpandedKey] = useState<string | null>(null);
	const [hiddenOpen, setHiddenOpen] = useState(false);
	const [uncategorizedOpen, setUncategorizedOpen] = useState(false);

	function toggleExpanded(key: string) {
		setExpandedKey((prev) => (prev === key ? null : key));
	}

	const incomeRows = rows.filter((row) => row.groupKind === "income");
	const expenseRows = rows.filter((row) => row.groupKind === "expense");
	const hasUncategorized =
		uncategorized.inflow > 0 || uncategorized.outflow > 0;

	return (
		<section aria-label="Forecast Command Ledger" className="space-y-3">
			{hasUncategorized && (
				<section
					aria-label="Uncategorized activity"
					className="rounded-xl border border-amber-300 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex flex-wrap items-center gap-2">
							<AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
							<span>
								<strong>{`${UNCATEGORIZED_TRANSACTION_LABELS.forecast} activity in ${formatShortMonth(month, true)}:`}</strong>
								{hideAmounts ? (
									<span className="ml-1.5 tabular-nums">
										{formatAmount(0, currency)}
									</span>
								) : (
									<>
										{uncategorized.outflow > 0 && (
											<span className="ml-1.5 tabular-nums">
												{`Outflows ${formatAmount(uncategorized.outflow, currency)}`}
											</span>
										)}
										{uncategorized.inflow > 0 && (
											<span className="ml-1.5 tabular-nums">
												{`Inflows ${formatAmount(uncategorized.inflow, currency)}`}
											</span>
										)}
									</>
								)}
								<span className="ml-1.5 text-amber-900/80 dark:text-amber-200/80">
									(included in Actual Cash Flow)
								</span>
							</span>
						</div>
						<Button
							type="button"
							size="xs"
							variant="outline"
							onClick={() => setUncategorizedOpen((prev) => !prev)}
						>
							{uncategorizedOpen ? "Hide Uncategorized" : "View Uncategorized"}
						</Button>
					</div>
					{uncategorizedOpen && (
						<div className="mt-2.5 border-t border-amber-300/60 pt-2.5 dark:border-amber-800/60">
							<ForecastTransactionDrilldown
								budgetId={budgetId}
								month={month}
								currency={currency}
								categoryIds={[]}
								uncategorizedOnly
							/>
						</div>
					)}
				</section>
			)}

			<div className="overflow-hidden rounded-xl border bg-card">
				{/* Desktop 4-column header */}
				<div className="hidden grid-cols-[minmax(200px,1.8fr)_repeat(3,minmax(100px,130px))] gap-3 border-b bg-muted/40 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground md:grid">
					<span>Category</span>
					<span className="text-right">Planned</span>
					<span className="text-right">Actual</span>
					<span className="text-right">Remaining</span>
				</div>

				{rows.length === 0 && hiddenActiveCategories.length === 0 ? (
					<p className="px-4 py-6 text-center text-sm text-muted-foreground">
						{filtered
							? hasFocusedViewFilter
								? "No categories match this Focused View."
								: "No categories match your filters."
							: "No planned rows in this budget yet."}
					</p>
				) : (
					<>
						{incomeRows.length > 0 && (
							<div>
								<LedgerSectionHeader
									title={CATEGORY_GROUP_KIND_LABELS.income}
									planned={incomeRows.reduce((s, r) => s + r.planned, 0)}
									actual={incomeRows.reduce((s, r) => s + r.actual, 0)}
									remaining={incomeRows.reduce((s, r) => s + r.remaining, 0)}
									currency={currency}
									tone="income"
								/>
								{incomeRows.map((row) => {
									const rowKey = forecastPlanTargetKey(row.target);
									return (
										<ForecastPlannedRow
											key={rowKey}
											budgetId={budgetId}
											row={row}
											month={month}
											layout={layout}
											currency={currency}
											pacing={pacing}
											expanded={expandedKey === rowKey}
											onToggleExpand={() => toggleExpanded(rowKey)}
											groups={groups}
											rolloverSettings={rolloverSettings}
											activeRolloverRowCount={activeRolloverRowCount}
											planSavePending={planSavePending}
											readOnly={readOnly}
											onSavePlanned={onSavePlanned}
											onOpenMoveRollover={onOpenMoveRollover}
											onError={onError}
										/>
									);
								})}
							</div>
						)}

						{layout === "flex" ? (
							<>
								{(["fixed", "non_monthly"] as const).map((bucket) => {
									const bucketRows = expenseRows.filter(
										(row) => row.flexBucket === bucket,
									);
									if (bucketRows.length === 0) return null;
									return (
										<div key={bucket}>
											<LedgerSectionHeader
												title={FLEX_BUCKET_LABELS[bucket]}
												planned={bucketRows.reduce((s, r) => s + r.planned, 0)}
												actual={bucketRows.reduce((s, r) => s + r.actual, 0)}
												remaining={bucketRows.reduce(
													(s, r) => s + r.remaining,
													0,
												)}
												currency={currency}
											/>
											{bucketRows.map((row) => {
												const rowKey = forecastPlanTargetKey(row.target);
												return (
													<ForecastPlannedRow
														key={rowKey}
														budgetId={budgetId}
														row={row}
														month={month}
														layout={layout}
														currency={currency}
														pacing={pacing}
														expanded={expandedKey === rowKey}
														onToggleExpand={() => toggleExpanded(rowKey)}
														groups={groups}
														rolloverSettings={rolloverSettings}
														activeRolloverRowCount={activeRolloverRowCount}
														planSavePending={planSavePending}
														readOnly={readOnly}
														onSavePlanned={onSavePlanned}
														onOpenMoveRollover={onOpenMoveRollover}
														onError={onError}
													/>
												);
											})}
										</div>
									);
								})}

								{expenseRows
									.filter((row) => row.target.kind === "flex_budget")
									.map((flexRow) => {
										const flexKey = forecastPlanTargetKey(flexRow.target);
										return (
											<div key={flexKey}>
												<LedgerSectionHeader
													title={FLEX_BUCKET_LABELS.flex}
													planned={flexRow.planned}
													actual={flexRow.actual}
													remaining={flexRow.remaining}
													currency={currency}
												/>
												<ForecastPlannedRow
													budgetId={budgetId}
													row={flexRow}
													month={month}
													layout={layout}
													currency={currency}
													pacing={pacing}
													expanded={expandedKey === flexKey}
													onToggleExpand={() => toggleExpanded(flexKey)}
													groups={groups}
													rolloverSettings={rolloverSettings}
													activeRolloverRowCount={activeRolloverRowCount}
													planSavePending={planSavePending}
													readOnly={readOnly}
													onSavePlanned={onSavePlanned}
													onOpenMoveRollover={onOpenMoveRollover}
													onError={onError}
													highlightFlexBudget
												/>
												{flexSubRows.map((subRow) => {
													const subKey = forecastPlanTargetKey(subRow.target);
													const share =
														!hideAmounts && flexRow.actual > 0
															? Math.min(
																	100,
																	Math.max(
																		0,
																		Math.round(
																			(subRow.actual / flexRow.actual) * 100,
																		),
																	),
																)
															: 0;
													const expanded = expandedKey === subKey;
													return (
														<div
															key={subKey}
															className="border-b border-border/50 last:border-b-0"
														>
															{/* biome-ignore lint/a11y/noStaticElementInteractions: clicking unused row space is equivalent to the row toggle button. */}
															{/* biome-ignore lint/a11y/useKeyWithClickEvents: the row toggle button provides keyboard expansion. */}
															<div
																onClick={(event) => {
																	if (
																		event.target instanceof Element &&
																		!event.target.closest("button, input, a")
																	) {
																		toggleExpanded(subKey);
																	}
																}}
																className={cn(
																	"cursor-pointer px-4 py-2.5 text-sm transition-colors hover:bg-muted/30",
																	expanded && "bg-muted/40",
																)}
															>
																<div className="grid grid-cols-1 gap-1.5 md:grid-cols-[minmax(200px,1.8fr)_repeat(3,minmax(100px,130px))] md:items-center md:gap-3">
																	<div className="flex min-w-0 flex-wrap items-center gap-1.5 pl-3">
																		{expanded ? (
																			<ChevronDown
																				className="size-3.5 shrink-0 text-muted-foreground"
																				aria-hidden="true"
																			/>
																		) : (
																			<ChevronRight
																				className="size-3.5 shrink-0 text-muted-foreground"
																				aria-hidden="true"
																			/>
																		)}
																		<button
																			type="button"
																			aria-expanded={expanded}
																			onClick={(event) => {
																				event.stopPropagation();
																				toggleExpanded(subKey);
																			}}
																			className="truncate text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
																		>
																			{subRow.name}
																		</button>
																		{subRow.target.kind ===
																			"category_group" && (
																			<Badge
																				variant="secondary"
																				className="h-4 px-1.5 text-[10px]"
																			>
																				{BUDGETING_SCOPE_LABELS.by_group}
																			</Badge>
																		)}
																	</div>
																	<span className="hidden text-right text-xs text-muted-foreground md:block">
																		In Flex
																	</span>
																	<div className="flex items-center justify-between text-xs md:block md:text-right md:text-sm">
																		<span className="text-muted-foreground md:hidden">
																			Actual
																		</span>
																		<span className="font-medium tabular-nums">
																			{formatAmount(subRow.actual, currency)}
																		</span>
																	</div>
																	<span className="hidden text-right text-xs tabular-nums text-muted-foreground md:block">
																		{hideAmounts ? "—" : `${share}% of Flex`}
																	</span>
																</div>
																<div className="mt-1.5 pl-3">
																	<div className="h-1 w-full overflow-hidden rounded-full bg-muted">
																		<div
																			aria-hidden="true"
																			className="h-full rounded-full bg-sky-500/70 transition-all"
																			style={{ width: `${share}%` }}
																		/>
																	</div>
																</div>
															</div>
															{expanded && (
																<ForecastRowAccordion
																	budgetId={budgetId}
																	row={subRow}
																	month={month}
																	currency={currency}
																	layout={layout}
																	groups={groups}
																	rolloverSettings={rolloverSettings}
																	isPlannedRowInActiveLayout={false}
																	activeRolloverRowCount={
																		activeRolloverRowCount
																	}
																	readOnly={readOnly}
																	onOpenMoveRollover={onOpenMoveRollover}
																	onError={onError}
																/>
															)}
														</div>
													);
												})}
											</div>
										);
									})}
							</>
						) : (
							/* Category Layout: grouped by expense Category Group */
							(() => {
								const groupedExpenses = new Map<string, ForecastMonthRow[]>();
								for (const row of expenseRows) {
									const gid = row.groupId ?? "ungrouped";
									const list = groupedExpenses.get(gid);
									if (list) list.push(row);
									else groupedExpenses.set(gid, [row]);
								}
								return Array.from(groupedExpenses.entries()).map(
									([groupId, groupRows]) => {
										const structureGroup = groups.find((g) => g.id === groupId);
										const isByGroup =
											groupRows.length === 1 &&
											groupRows[0].target.kind === "category_group";
										if (isByGroup) {
											const groupRow = groupRows[0];
											const rowKey = forecastPlanTargetKey(groupRow.target);
											return (
												<ForecastPlannedRow
													key={rowKey}
													budgetId={budgetId}
													row={groupRow}
													month={month}
													layout={layout}
													currency={currency}
													pacing={pacing}
													expanded={expandedKey === rowKey}
													onToggleExpand={() => toggleExpanded(rowKey)}
													groups={groups}
													rolloverSettings={rolloverSettings}
													activeRolloverRowCount={activeRolloverRowCount}
													planSavePending={planSavePending}
													readOnly={readOnly}
													onSavePlanned={onSavePlanned}
													onOpenMoveRollover={onOpenMoveRollover}
													onError={onError}
													showBucketBadge
												/>
											);
										}
										const groupTitle =
											structureGroup?.name ??
											groupRows[0]?.groupName ??
											CATEGORY_GROUP_KIND_LABELS.expense;
										return (
											<div key={groupId}>
												<LedgerSectionHeader
													title={groupTitle}
													planned={groupRows.reduce((s, r) => s + r.planned, 0)}
													actual={groupRows.reduce((s, r) => s + r.actual, 0)}
													remaining={groupRows.reduce(
														(s, r) => s + r.remaining,
														0,
													)}
													currency={currency}
													action={
														structureGroup?.kind === "expense" && (
															<Button
																type="button"
																size="xs"
																variant="ghost"
																disabled={
																	readOnly || setBudgetingScope.isPending
																}
																aria-label={`Switch ${groupTitle} to ${BUDGETING_SCOPE_LABELS.by_group}`}
																onClick={() =>
																	setBudgetingScope.mutate(
																		{
																			groupId: structureGroup.id,
																			scope: "by_group",
																		},
																		{ onError },
																	)
																}
																className="h-5 px-1.5 text-[10px]"
															>
																{`Switch to ${BUDGETING_SCOPE_LABELS.by_group}`}
															</Button>
														)
													}
												/>
												{groupRows.map((row) => {
													const rowKey = forecastPlanTargetKey(row.target);
													return (
														<ForecastPlannedRow
															key={rowKey}
															budgetId={budgetId}
															row={row}
															month={month}
															layout={layout}
															currency={currency}
															pacing={pacing}
															expanded={expandedKey === rowKey}
															onToggleExpand={() => toggleExpanded(rowKey)}
															groups={groups}
															rolloverSettings={rolloverSettings}
															activeRolloverRowCount={activeRolloverRowCount}
															planSavePending={planSavePending}
															readOnly={readOnly}
															onSavePlanned={onSavePlanned}
															onOpenMoveRollover={onOpenMoveRollover}
															onError={onError}
															showBucketBadge
														/>
													);
												})}
											</div>
										);
									},
								);
							})()
						)}
					</>
				)}

				{/* Collapsible Hidden Categories Footer */}
				{hiddenActiveCategories.length > 0 && (
					<section
						aria-label="Hidden Categories"
						className="border-t bg-muted/20"
					>
						<button
							type="button"
							aria-expanded={hiddenOpen}
							onClick={() => setHiddenOpen((prev) => !prev)}
							className="flex w-full items-center justify-between px-4 py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40"
						>
							<span className="flex items-center gap-1.5">
								{hiddenOpen ? (
									<ChevronDown className="size-3.5" aria-hidden="true" />
								) : (
									<ChevronRight className="size-3.5" aria-hidden="true" />
								)}
								<span>
									{`Hidden Categories (${hiddenActiveCategories.length} active in ${formatShortMonth(month, true)})`}
								</span>
							</span>
							<span>Counted in totals</span>
						</button>
						{hiddenOpen && (
							<div className="divide-y border-t border-border/50">
								{hiddenActiveCategories.map((hiddenRow) => {
									const key = forecastPlanTargetKey(hiddenRow.target);
									const isFlexCovered =
										layout === "flex" &&
										hiddenRow.groupKind === "expense" &&
										hiddenRow.flexBucket === "flex";
									return (
										<div
											key={key}
											className="grid grid-cols-1 gap-1.5 px-4 py-2 text-xs text-muted-foreground md:grid-cols-[minmax(200px,1.8fr)_repeat(3,minmax(100px,130px))] md:items-center md:gap-3"
										>
											<div className="flex items-center gap-1.5 italic">
												<span>{hiddenRow.name}</span>
												{!isFlexCovered && hiddenRow.rolloverActive && (
													<span>
														{`(Rollover ${formatSignedForecastAmount(hiddenRow.rolloverCarry, currency, formatAmount, hideAmounts)})`}
													</span>
												)}
											</div>
											<div className="grid grid-cols-3 items-center gap-2 md:contents">
												<div className="md:text-right">
													<span className="block text-[10px] text-muted-foreground md:hidden">
														Planned
													</span>
													<span className="tabular-nums">
														{isFlexCovered
															? "In Flex"
															: formatAmount(hiddenRow.planned, currency)}
													</span>
												</div>
												<div className="text-right">
													<span className="block text-[10px] text-muted-foreground md:hidden">
														Actual
													</span>
													<span className="tabular-nums">
														{formatAmount(hiddenRow.actual, currency)}
													</span>
												</div>
												<div className="text-right">
													<span className="block text-[10px] text-muted-foreground md:hidden">
														Remaining
													</span>
													<span className="tabular-nums">
														{isFlexCovered
															? "In Flex"
															: formatAmount(hiddenRow.remaining, currency)}
													</span>
												</div>
											</div>
										</div>
									);
								})}
							</div>
						)}
					</section>
				)}
			</div>
		</section>
	);
}

function LedgerSectionHeader({
	title,
	planned,
	actual,
	remaining,
	currency,
	tone,
	action,
}: {
	title: string;
	planned: Minor;
	actual: Minor;
	remaining: Minor;
	currency: string;
	tone?: "income";
	action?: React.ReactNode;
}) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	return (
		<div
			className={cn(
				"grid grid-cols-1 gap-1 border-b px-4 py-1.5 text-xs font-semibold md:grid-cols-[minmax(200px,1.8fr)_repeat(3,minmax(100px,130px))] md:items-center md:gap-3",
				tone === "income"
					? "bg-emerald-500/8 text-emerald-800 dark:text-emerald-300"
					: "bg-muted/35",
			)}
		>
			<div className="flex flex-wrap items-center gap-2">
				<span>{title}</span>
				{action}
			</div>
			<span className="hidden text-right tabular-nums md:block">
				{formatAmount(planned, currency)}
			</span>
			<span className="hidden text-right tabular-nums md:block">
				{formatAmount(actual, currency)}
			</span>
			<span
				className={cn(
					"hidden text-right tabular-nums md:block",
					!hideAmounts &&
						remaining < 0 &&
						tone !== "income" &&
						"text-red-600 dark:text-red-400",
				)}
			>
				{formatAmount(remaining, currency)}
			</span>
		</div>
	);
}

function ForecastPlannedRow({
	budgetId,
	row,
	month,
	layout,
	currency,
	pacing,
	expanded,
	onToggleExpand,
	groups,
	rolloverSettings,
	activeRolloverRowCount,
	planSavePending,
	readOnly,
	onSavePlanned,
	onOpenMoveRollover,
	onError,
	highlightFlexBudget = false,
	showBucketBadge = false,
}: {
	budgetId: string;
	row: ForecastMonthRow;
	month: Month;
	layout: ForecastLayout;
	currency: string;
	pacing: MonthPacing;
	expanded: boolean;
	onToggleExpand: () => void;
	groups: readonly ForecastStructureGroup[];
	rolloverSettings: Readonly<Record<string, RolloverSettings>>;
	activeRolloverRowCount: number;
	planSavePending: boolean;
	readOnly: boolean;
	onSavePlanned: (input: {
		target: ForecastPlanTarget;
		month: Month;
		amount: Minor;
		applyToFuture: boolean;
	}) => Promise<boolean>;
	onOpenMoveRollover: (fromTarget: ForecastPlanTarget) => void;
	onError: (error: Error) => void;
	highlightFlexBudget?: boolean;
	showBucketBadge?: boolean;
}) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();

	return (
		<div
			className={cn(
				"border-b border-border/50 last:border-b-0",
				highlightFlexBudget && "bg-sky-500/8",
			)}
		>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: clicking unused row space is equivalent to the row toggle button. */}
			{/* biome-ignore lint/a11y/useKeyWithClickEvents: the row toggle button provides keyboard expansion. */}
			<div
				onClick={(event) => {
					if (
						event.target instanceof Element &&
						!event.target.closest("button, input, a")
					) {
						onToggleExpand();
					}
				}}
				className={cn(
					"cursor-pointer space-y-2 px-4 py-2.5 text-sm transition-colors hover:bg-muted/30",
					expanded && "bg-muted/40",
				)}
			>
				<div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(200px,1.8fr)_repeat(3,minmax(100px,130px))] md:items-center md:gap-3">
					<div className="flex min-w-0 flex-wrap items-center gap-1.5">
						{expanded ? (
							<ChevronDown
								className="size-3.5 shrink-0 text-muted-foreground"
								aria-hidden="true"
							/>
						) : (
							<ChevronRight
								className="size-3.5 shrink-0 text-muted-foreground"
								aria-hidden="true"
							/>
						)}
						<button
							type="button"
							aria-expanded={expanded}
							onClick={(event) => {
								event.stopPropagation();
								onToggleExpand();
							}}
							className="truncate text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						>
							{row.name}
						</button>
						{highlightFlexBudget && (
							<Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
								Lump Sum
							</Badge>
						)}
						{row.target.kind === "category_group" && (
							<Badge
								variant="secondary"
								className="h-4 bg-violet-500/15 px-1.5 text-[10px] text-violet-700 dark:text-violet-300"
							>
								{BUDGETING_SCOPE_LABELS.by_group}
							</Badge>
						)}
						{showBucketBadge && row.flexBucket && (
							<Badge variant="outline" className="h-4 px-1.5 text-[10px]">
								{FLEX_BUCKET_LABELS[row.flexBucket]}
							</Badge>
						)}
						{!hideAmounts && row.planned === 0 && row.actual !== 0 && (
							<Badge
								variant="outline"
								className="h-4 border-amber-300 px-1.5 text-[10px] text-amber-700 dark:text-amber-300"
							>
								{`${formatAmount(0, currency)} Planned`}
							</Badge>
						)}
						<ForecastRolloverPill row={row} currency={currency} />
					</div>

					{/* Mobile stacked metrics + Desktop 3 numeric columns */}
					<div className="grid grid-cols-3 items-center gap-2 md:contents">
						<div>
							<span className="block text-[10px] text-muted-foreground md:hidden">
								Planned
							</span>
							<ForecastPlannedPopover
								budgetId={budgetId}
								target={row.target}
								label={row.name}
								month={month}
								currency={currency}
								currentPlanned={row.planned}
								readOnly={readOnly}
								pending={planSavePending}
								onSave={onSavePlanned}
							/>
						</div>
						<div className="text-right">
							<span className="block text-[10px] text-muted-foreground md:hidden">
								Actual
							</span>
							<span className="tabular-nums text-muted-foreground">
								{formatAmount(row.actual, currency)}
							</span>
						</div>
						<div className="text-right">
							<span className="block text-[10px] text-muted-foreground md:hidden">
								Remaining
							</span>
							<span
								className={cn(
									"font-semibold tabular-nums",
									hideAmounts
										? "text-foreground"
										: row.groupKind === "income"
											? "text-muted-foreground"
											: row.remaining < 0
												? "text-red-600 dark:text-red-400"
												: row.remaining > 0
													? "text-emerald-700 dark:text-emerald-400"
													: "text-muted-foreground",
								)}
							>
								{formatAmount(row.remaining, currency)}
							</span>
						</div>
					</div>
				</div>

				{/* Full-row footer Rollover-aware progress bar with current-day pacing tick */}
				<ForecastRowFooterBar row={row} currency={currency} pacing={pacing} />
			</div>

			{expanded && (
				<ForecastRowAccordion
					budgetId={budgetId}
					row={row}
					month={month}
					currency={currency}
					layout={layout}
					groups={groups}
					rolloverSettings={rolloverSettings}
					isPlannedRowInActiveLayout
					activeRolloverRowCount={activeRolloverRowCount}
					readOnly={readOnly}
					onOpenMoveRollover={onOpenMoveRollover}
					onError={onError}
				/>
			)}
		</div>
	);
}
