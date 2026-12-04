/**
 * THROWAWAY PROTOTYPE — VARIANT C: "Flex-First Cockpit & Slide-Over Workbench"
 * Structural archetype: Hero Flex Budget pacing card with daily safe-to-spend burn rate;
 * asymmetric 2-column Flex workspace separating Fixed/Non-Monthly from Flex Spending Breakdown;
 * explicit two-button split-commit inline editor ("Save May only" vs "Apply to May & future");
 * slide-over detail Sheet instead of permanent sidebar; and quarter-filterable 12-Month heatmap matrix.
 */
import {
	AlertTriangle,
	ArrowRightLeft,
	CalendarDays,
	ChevronDown,
	ChevronRight,
	Flame,
	Layers,
	LayoutGrid,
	Pencil,
	RefreshCw,
	SlidersHorizontal,
	Target,
	TrendingUp,
} from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "@/components/ui/sheet";
import { formatMinorForInput } from "@/lib/currency";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { cn } from "@/lib/utils";
import {
	CURRENT_DAY_OF_MONTH,
	CURRENT_MONTH,
	type ComputedForecastView,
	type ComputedMonthCell,
	DAYS_IN_CURRENT_MONTH,
	FLEX_BUCKET_LABELS,
	type FlexBucket,
	type ForecastActions,
	type ForecastCategory,
	type ForecastCategoryGroup,
	type ForecastState,
	getFutureOverwriteMonths,
	MONTH_SHORT_LABELS,
	MONTHS_2026,
	type MonthKey,
	type PlannedTarget,
} from "./prototype-forecast-data";
import {
	ForecastMonthNav,
	formatAmount,
	formatSignedAmount,
	MoveRolloverDialog,
	QuickFillPopover,
	RolloverProgressBar,
} from "./prototype-forecast-shared";

interface VariantProps {
	state: ForecastState;
	computed: ComputedForecastView;
	actions: ForecastActions;
}

type DrawerTarget =
	| { kind: "category"; id: string }
	| { kind: "group"; id: string }
	| { kind: "flex_budget" }
	| null;

/**
 * Variant C signature: Explicit two-button split-commit editor.
 * Zero checkboxes and zero sticky global modes: every edit explicitly offers
 * "Save <Month> only" vs "Apply to <Month> & future" with inline overwrite count.
 */
function SplitCommitEditorC({
	label,
	amount,
	month,
	currency,
	hideAmounts,
	plannedByMonth,
	onCommit,
	size = "default",
}: {
	label: string;
	amount: number;
	month: MonthKey;
	currency: string;
	hideAmounts: boolean;
	plannedByMonth: Record<MonthKey, number>;
	onCommit: (nextAmount: number, applyToFuture: boolean) => void;
	size?: "hero" | "default" | "compact";
}) {
	const [open, setOpen] = useState(false);
	const [draft, setDraft] = useState("");
	const [invalid, setInvalid] = useState(false);

	const overwriteMonths = getFutureOverwriteMonths(plannedByMonth, month);

	function handleOpen(next: boolean) {
		if (next) {
			setDraft(formatMinorForInput(amount, currency));
			setInvalid(false);
		}
		setOpen(next);
	}

	function commit(applyToFuture: boolean) {
		const parsed = evaluateMinorExpression(draft, currency);
		if (parsed === null || parsed < 0) {
			setInvalid(true);
			return;
		}
		onCommit(parsed, applyToFuture);
		setOpen(false);
	}

	return (
		<Popover open={open} onOpenChange={handleOpen}>
			<PopoverTrigger
				render={
					<button
						type="button"
						disabled={hideAmounts}
						onClick={(e) => e.stopPropagation()}
						className={cn(
							"inline-flex items-center gap-1 rounded-md border border-transparent font-semibold tabular-nums transition-colors hover:border-border hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60",
							size === "hero" && "px-2 py-1 text-base",
							size === "default" && "px-2 py-0.5 text-sm",
							size === "compact" && "px-1.5 py-0.5 text-xs",
						)}
					>
						<span>{formatAmount(amount, currency, hideAmounts)}</span>
						{size === "hero" && (
							<Pencil className="size-3.5 text-muted-foreground" />
						)}
					</button>
				}
			/>
			<PopoverContent
				align="end"
				className="w-80 p-3"
				onClick={(e) => e.stopPropagation()}
			>
				<div className="space-y-2.5">
					<div className="flex items-center justify-between text-xs">
						<span className="font-semibold">{label}</span>
						<span className="text-muted-foreground">
							{MONTH_SHORT_LABELS[month]} 2026
						</span>
					</div>
					<Input
						autoFocus
						value={draft}
						onChange={(e) => {
							setDraft(e.target.value);
							setInvalid(false);
						}}
						onKeyDown={(e) => {
							if (e.key === "Enter") {
								e.preventDefault();
								commit(false);
							}
						}}
						placeholder="Amount or math (e.g. 1450+100)"
						aria-invalid={invalid}
						className="h-8 text-right tabular-nums"
					/>
					{invalid && (
						<p className="text-[11px] text-destructive">
							Enter a valid non-negative amount or math expression.
						</p>
					)}
					{overwriteMonths.length > 0 && (
						<div className="flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
							<AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
							<span>
								Applying to future overwrites{" "}
								<strong>{overwriteMonths.length}</strong> custom{" "}
								{overwriteMonths.length === 1 ? "month" : "months"}:{" "}
								{overwriteMonths.map((m) => MONTH_SHORT_LABELS[m]).join(", ")}.
							</span>
						</div>
					)}
					<div className="grid grid-cols-2 gap-2 pt-0.5">
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => commit(false)}
							className="text-xs"
						>
							Save {MONTH_SHORT_LABELS[month]} only
						</Button>
						<Button
							type="button"
							variant={overwriteMonths.length > 0 ? "destructive" : "default"}
							size="sm"
							onClick={() => commit(true)}
							className="text-xs"
						>
							{MONTH_SHORT_LABELS[month]} & future
						</Button>
					</div>
				</div>
			</PopoverContent>
		</Popover>
	);
}

export function ForecastVariantC({ state, computed, actions }: VariantProps) {
	const [drawer, setDrawer] = useState<DrawerTarget>(null);
	const [incomeExpanded, setIncomeExpanded] = useState(false);
	const [hiddenExpanded, setHiddenExpanded] = useState(false);
	const [moveDialogOpen, setMoveDialogOpen] = useState(false);
	const [quarter, setQuarter] = useState<"all" | "Q1" | "Q2" | "Q3" | "Q4">(
		"all",
	);
	const [annualMode, setAnnualMode] = useState<"projected" | "planned">(
		"projected",
	);

	const month = state.selectedMonth;
	const summary = computed.summaryByMonth[month];
	const flexCell = computed.flexBudgetSeries[month];

	const daysRemaining = Math.max(
		1,
		DAYS_IN_CURRENT_MONTH - CURRENT_DAY_OF_MONTH + 1,
	);
	const dailySafeToSpend = Math.max(
		0,
		Math.round(flexCell.remaining / daysRemaining),
	);

	const visibleHiddenCats = state.categories.filter((c) => {
		if (!c.isHidden) return false;
		const cell = computed.categorySeries[c.id][month];
		return cell.actual !== 0 || cell.priorRollover !== 0 || cell.planned !== 0;
	});

	return (
		<div className="space-y-5">
			{/* Compact Header Controls */}
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="flex flex-wrap items-center gap-2.5">
					{state.horizon === "monthly" ? (
						<ForecastMonthNav
							month={month}
							onChange={actions.setSelectedMonth}
						/>
					) : (
						<div className="flex items-center gap-2">
							<CalendarDays className="size-4 text-primary" />
							<span className="text-base font-semibold">
								2026 Forecast Calendar
							</span>
						</div>
					)}

					<div className="inline-flex rounded-full border bg-muted/50 p-0.5 text-xs">
						<button
							type="button"
							onClick={() => actions.setLayout("flex")}
							className={cn(
								"inline-flex items-center gap-1 rounded-full px-3 py-1 font-medium transition-colors",
								state.layout === "flex"
									? "bg-primary text-primary-foreground"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							<Layers className="size-3" />
							Flex
						</button>
						<button
							type="button"
							onClick={() => actions.setLayout("category")}
							className={cn(
								"inline-flex items-center gap-1 rounded-full px-3 py-1 font-medium transition-colors",
								state.layout === "category"
									? "bg-primary text-primary-foreground"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							<LayoutGrid className="size-3" />
							Category
						</button>
					</div>

					<div className="inline-flex rounded-full border bg-muted/50 p-0.5 text-xs">
						<button
							type="button"
							onClick={() => actions.setHorizon("monthly")}
							className={cn(
								"rounded-full px-3 py-1 font-medium",
								state.horizon === "monthly"
									? "bg-background shadow-xs"
									: "text-muted-foreground",
							)}
						>
							Monthly
						</button>
						<button
							type="button"
							onClick={() => actions.setHorizon("yearly")}
							className={cn(
								"rounded-full px-3 py-1 font-medium",
								state.horizon === "yearly"
									? "bg-background shadow-xs"
									: "text-muted-foreground",
							)}
						>
							Yearly
						</button>
					</div>
				</div>

				<div className="flex items-center gap-2">
					<QuickFillPopover month={month} onApply={actions.applyQuickFill} />
					<Button
						variant="outline"
						size="sm"
						onClick={() => setMoveDialogOpen(true)}
						className="gap-1.5"
					>
						<ArrowRightLeft className="size-3.5" />
						Move Rollover
					</Button>
				</div>
			</div>

			{summary.uncategorizedOutflow > 0 && state.horizon === "monthly" && (
				<div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
					<span className="flex items-center gap-2">
						<AlertTriangle className="size-4 shrink-0" />
						<strong>
							{formatAmount(
								summary.uncategorizedOutflow,
								state.currency,
								state.hideAmounts,
							)}
						</strong>{" "}
						uncategorized in {MONTH_SHORT_LABELS[month]} — already reflected in
						Actual Expenses & Cash Flow.
					</span>
					<Button
						size="xs"
						variant="outline"
						onClick={() =>
							actions.categorizeUncategorized(month, "cat-shopping")
						}
					>
						Categorize → Shopping
					</Button>
				</div>
			)}

			{state.horizon === "yearly" ? (
				<YearlyHeatmapC
					state={state}
					computed={computed}
					actions={actions}
					quarter={quarter}
					onQuarterChange={setQuarter}
					annualMode={annualMode}
					onAnnualModeChange={setAnnualMode}
				/>
			) : (
				<>
					{/* TOP HERO COCKPIT BAND */}
					<div className="grid gap-4 lg:grid-cols-12">
						{state.layout === "flex" ? (
							/* Hero Flex Budget Card (7 cols) */
							<div className="flex flex-col justify-between rounded-2xl border bg-gradient-to-br from-sky-500/10 via-card to-card p-5 lg:col-span-7">
								<div className="flex flex-wrap items-start justify-between gap-3">
									<div>
										<div className="flex items-center gap-2">
											<Badge className="bg-sky-600 text-white hover:bg-sky-600">
												Flex Budget
											</Badge>
											{month === CURRENT_MONTH && (
												<span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
													<Flame className="size-3.5 text-amber-500" />
													{formatAmount(
														dailySafeToSpend,
														state.currency,
														state.hideAmounts,
													)}
													/day left ({daysRemaining} days)
												</span>
											)}
										</div>
										<div className="mt-2 flex items-baseline gap-2.5">
											<span
												className={cn(
													"text-3xl font-bold tracking-tight tabular-nums",
													flexCell.remaining < 0
														? "text-red-600 dark:text-red-400"
														: "text-foreground",
												)}
											>
												{formatAmount(
													flexCell.remaining,
													state.currency,
													state.hideAmounts,
												)}
											</span>
											<span className="text-sm text-muted-foreground">
												remaining of
											</span>
											<SplitCommitEditorC
												label="Flex Budget (Lump Sum)"
												amount={flexCell.planned}
												month={month}
												currency={state.currency}
												hideAmounts={state.hideAmounts}
												plannedByMonth={state.flexBudget.plannedByMonth}
												onCommit={(val, fut) =>
													actions.setPlanned(
														{ kind: "flex_budget" },
														month,
														val,
														fut,
													)
												}
												size="hero"
											/>
										</div>
									</div>

									<div className="flex items-center gap-1.5">
										<Button
											size="xs"
											variant={flexCell.rolloverActive ? "default" : "outline"}
											onClick={() =>
												actions.toggleRollover({ kind: "flex_budget" }, month)
											}
											className="gap-1"
										>
											<RefreshCw className="size-3" />
											Rollover: {flexCell.rolloverActive ? "On" : "Off"}
										</Button>
										<Button
											size="xs"
											variant="ghost"
											onClick={() => setDrawer({ kind: "flex_budget" })}
										>
											<SlidersHorizontal className="size-3.5" />
										</Button>
									</div>
								</div>

								<div className="mt-4">
									<RolloverProgressBar
										cell={flexCell}
										currency={state.currency}
										hideAmounts={state.hideAmounts}
										heightClass="h-3"
										showInlineLabels
									/>
								</div>

								{/* 3-Bucket Mini Gauges */}
								<div className="mt-4 grid grid-cols-3 gap-2 border-t pt-3 text-xs">
									{(["fixed", "non_monthly", "flex"] as const).map((b) => {
										const info = summary.buckets[b];
										return (
											<div key={b} className="rounded-lg bg-muted/40 p-2">
												<div className="text-[11px] font-medium text-muted-foreground">
													{FLEX_BUCKET_LABELS[b]}
												</div>
												<div className="mt-0.5 font-semibold tabular-nums">
													{formatAmount(
														info.remaining,
														state.currency,
														state.hideAmounts,
													)}{" "}
													<span className="text-[10px] font-normal text-muted-foreground">
														left
													</span>
												</div>
												<div className="text-[10px] tabular-nums text-muted-foreground">
													{formatAmount(
														info.actual,
														state.currency,
														state.hideAmounts,
													)}{" "}
													/{" "}
													{formatAmount(
														info.planned,
														state.currency,
														state.hideAmounts,
													)}
												</div>
											</div>
										);
									})}
								</div>
							</div>
						) : (
							/* Category Layout Hero Card (7 cols) */
							<div className="flex flex-col justify-between rounded-2xl border bg-gradient-to-br from-emerald-500/8 via-card to-card p-5 lg:col-span-7">
								<div>
									<Badge variant="outline">Category Layout</Badge>
									<h2 className="mt-2 text-xl font-bold">
										All individual category plans active
									</h2>
									<p className="mt-1 text-xs text-muted-foreground">
										Every Category Group can toggle independently between{" "}
										<strong>By Category</strong> and <strong>By Group</strong>{" "}
										right on its card header. Switching back to Flex Layout
										preserves all individual amounts losslessly.
									</p>
								</div>
								<div className="mt-4 grid grid-cols-3 gap-3 text-xs">
									<div className="rounded-lg border bg-background/80 p-2.5">
										<div className="text-muted-foreground">Planned Expenses</div>
										<div className="mt-0.5 text-lg font-bold tabular-nums">
											{formatAmount(
												summary.plannedExpenses,
												state.currency,
												state.hideAmounts,
											)}
										</div>
									</div>
									<div className="rounded-lg border bg-background/80 p-2.5">
										<div className="text-muted-foreground">Actual Spent</div>
										<div className="mt-0.5 text-lg font-bold tabular-nums">
											{formatAmount(
												summary.actualExpenses,
												state.currency,
												state.hideAmounts,
											)}
										</div>
									</div>
									<div className="rounded-lg border bg-background/80 p-2.5">
										<div className="text-muted-foreground">Active Rollovers</div>
										<div className="mt-0.5 text-lg font-bold tabular-nums">
											{computed.rolloverTargets.length} items
										</div>
									</div>
								</div>
							</div>
						)}

						{/* Monthly Cash Plan Equation Card (5 cols) */}
						<div className="flex flex-col justify-between rounded-2xl border bg-card p-5 lg:col-span-5">
							<div className="flex items-start justify-between">
								<div>
									<div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
										Left to Budget
									</div>
									<div
										className={cn(
											"mt-1 text-3xl font-bold tabular-nums",
											summary.leftToBudget < 0
												? "text-red-600 dark:text-red-400"
												: "text-emerald-700 dark:text-emerald-400",
										)}
									>
										{formatAmount(
											summary.leftToBudget,
											state.currency,
											state.hideAmounts,
										)}
									</div>
								</div>
								<div className="rounded-lg bg-muted/50 px-2.5 py-1.5 text-right text-xs">
									<div className="text-[10px] text-muted-foreground">
										Actual Cash Flow
									</div>
									<div
										className={cn(
											"font-semibold tabular-nums",
											summary.actualCashFlow < 0
												? "text-red-600 dark:text-red-400"
												: "text-emerald-700 dark:text-emerald-400",
										)}
									>
										{formatSignedAmount(
											summary.actualCashFlow,
											state.currency,
											state.hideAmounts,
										)}
									</div>
								</div>
							</div>

							<dl className="mt-4 space-y-1.5 text-xs">
								<div className="flex items-center justify-between">
									<dt className="flex items-center gap-1.5 text-muted-foreground">
										<TrendingUp className="size-3.5 text-emerald-600" />
										Expected Income
									</dt>
									<dd className="font-semibold tabular-nums">
										{formatAmount(
											summary.expectedIncome,
											state.currency,
											state.hideAmounts,
										)}
									</dd>
								</div>
								<div className="flex items-center justify-between">
									<dt className="text-muted-foreground">− Planned Expenses</dt>
									<dd className="font-semibold tabular-nums">
										{formatAmount(
											summary.plannedExpenses,
											state.currency,
											state.hideAmounts,
										)}
									</dd>
								</div>
								<div className="flex items-center justify-between">
									<dt className="text-muted-foreground">− Planned Goals</dt>
									<dd className="font-semibold tabular-nums">
										{formatAmount(
											summary.plannedGoals,
											state.currency,
											state.hideAmounts,
										)}
									</dd>
								</div>
							</dl>

							{/* Collapsible Income Drawer Toggle */}
							<button
								type="button"
								onClick={() => setIncomeExpanded((v) => !v)}
								className="mt-3 flex w-full items-center justify-between rounded-lg border bg-muted/30 px-3 py-1.5 text-xs font-medium hover:bg-muted/60"
							>
								<span>
									Income Sources (
									{formatAmount(
										summary.actualIncome,
										state.currency,
										state.hideAmounts,
									)}{" "}
									received)
								</span>
								{incomeExpanded ? (
									<ChevronDown className="size-3.5" />
								) : (
									<ChevronRight className="size-3.5" />
								)}
							</button>
						</div>
					</div>

					{/* Collapsible Income Strip */}
					{incomeExpanded && (
						<div className="rounded-2xl border bg-card p-4">
							<div className="mb-2.5 flex items-center justify-between text-xs font-semibold text-emerald-700 dark:text-emerald-300">
								<span>Expected Income Categories</span>
								<span>Actual vs. Planned</span>
							</div>
							<div className="grid gap-2.5 sm:grid-cols-3">
								{state.categories
									.filter((c) => c.kind === "income" && !c.isHidden)
									.map((cat) => {
										const cell = computed.categorySeries[cat.id][month];
										return (
											<div
												key={cat.id}
												className="space-y-1.5 rounded-xl border bg-muted/20 p-3"
											>
												<div className="flex items-center justify-between gap-2">
													<span className="text-sm font-medium">{cat.name}</span>
													<SplitCommitEditorC
														label={cat.name}
														amount={cell.planned}
														month={month}
														currency={state.currency}
														hideAmounts={state.hideAmounts}
														plannedByMonth={cat.plannedByMonth}
														onCommit={(val, fut) =>
															actions.setPlanned(
																{ kind: "category", id: cat.id },
																month,
																val,
																fut,
															)
														}
													/>
												</div>
												<RolloverProgressBar
													cell={cell}
													currency={state.currency}
													hideAmounts={state.hideAmounts}
													kind="income"
													showPacingTick={false}
												/>
												<div className="flex justify-between text-[11px] tabular-nums text-muted-foreground">
													<span>
														Received:{" "}
														{formatAmount(
															cell.actual,
															state.currency,
															state.hideAmounts,
														)}
													</span>
													<span>
														{formatSignedAmount(
															cell.remaining,
															state.currency,
															state.hideAmounts,
														)}
													</span>
												</div>
											</div>
										);
									})}
							</div>
						</div>
					)}

					{/* MAIN WORKSPACE */}
					{state.layout === "flex" ? (
						/* 2-Column Asymmetric Flex Workspace */
						<div className="grid items-start gap-5 lg:grid-cols-12">
							{/* Left Column (7 cols): Fixed + Non-Monthly Structured Cards */}
							<div className="space-y-4 lg:col-span-7">
								{(["fixed", "non_monthly"] as const).map((bucket) => {
									const bSum = summary.buckets[bucket];
									const byGroups = state.groups.filter(
										(g) =>
											g.kind === "expense" &&
											g.budgetingMode === "by_group" &&
											g.groupFlexBucket === bucket,
									);
									const cats = state.categories.filter((c) => {
										if (
											c.kind !== "expense" ||
											c.isHidden ||
											c.flexBucket !== bucket
										) {
											return false;
										}
										const g = state.groups.find((x) => x.id === c.groupId);
										return g?.budgetingMode !== "by_group";
									});

									return (
										<section
											key={bucket}
											className="overflow-hidden rounded-2xl border bg-card"
										>
											<header className="flex items-center justify-between border-b bg-muted/35 px-4 py-3">
												<div className="flex items-center gap-2">
													<h3 className="text-sm font-semibold">
														{FLEX_BUCKET_LABELS[bucket]}
													</h3>
													{bucket === "non_monthly" && (
														<Badge
															variant="secondary"
															className="bg-indigo-500/10 text-[10px] text-indigo-700 dark:text-indigo-300"
														>
															Signed Rollover
														</Badge>
													)}
												</div>
												<div className="text-xs tabular-nums text-muted-foreground">
													Spent{" "}
													<strong className="text-foreground">
														{formatAmount(
															bSum.actual,
															state.currency,
															state.hideAmounts,
														)}
													</strong>{" "}
													of{" "}
													{formatAmount(
														bSum.planned,
														state.currency,
														state.hideAmounts,
													)}
												</div>
											</header>

											<div className="divide-y">
												{byGroups.map((group) => (
													<CockpitByGroupCardRowC
														key={group.id}
														group={group}
														state={state}
														computed={computed}
														actions={actions}
														month={month}
														onOpenDrawer={() =>
															setDrawer({ kind: "group", id: group.id })
														}
													/>
												))}
												{cats.map((cat) => (
													<CockpitCategoryRowC
														key={cat.id}
														cat={cat}
														cell={computed.categorySeries[cat.id][month]}
														currency={state.currency}
														hideAmounts={state.hideAmounts}
														month={month}
														onOpenDrawer={() =>
															setDrawer({ kind: "category", id: cat.id })
														}
														onCommit={(val, fut) =>
															actions.setPlanned(
																{ kind: "category", id: cat.id },
																month,
																val,
																fut,
															)
														}
													/>
												))}
											</div>
										</section>
									);
								})}

								{/* Collapsible Hidden Categories Card */}
								{visibleHiddenCats.length > 0 && (
									<div className="overflow-hidden rounded-2xl border bg-card">
										<button
											type="button"
											onClick={() => setHiddenExpanded((v) => !v)}
											className="flex w-full items-center justify-between px-4 py-2.5 text-xs font-medium text-muted-foreground hover:bg-muted/40"
										>
											<span className="flex items-center gap-1.5">
												{hiddenExpanded ? (
													<ChevronDown className="size-3.5" />
												) : (
													<ChevronRight className="size-3.5" />
												)}
												Hidden Categories ({visibleHiddenCats.length} active)
											</span>
											<span>Included in totals</span>
										</button>
										{hiddenExpanded && (
											<div className="divide-y border-t">
												{visibleHiddenCats.map((cat) => {
													const cell = computed.categorySeries[cat.id][month];
													return (
														<div
															key={cat.id}
															onClick={() =>
																setDrawer({ kind: "category", id: cat.id })
															}
															className="flex cursor-pointer items-center justify-between px-4 py-2.5 text-xs hover:bg-muted/30"
														>
															<span className="italic text-muted-foreground">
																{cat.name}
															</span>
															<div className="flex items-center gap-3 tabular-nums">
																{cell.rolloverActive && (
																	<span className="text-indigo-600 dark:text-indigo-400">
																		Rollover{" "}
																		{formatSignedAmount(
																			cell.priorRollover,
																			state.currency,
																			state.hideAmounts,
																		)}
																	</span>
																)}
																<span>
																	Act:{" "}
																	{formatAmount(
																		cell.actual,
																		state.currency,
																		state.hideAmounts,
																	)}
																</span>
															</div>
														</div>
													);
												})}
											</div>
										)}
									</div>
								)}
							</div>

							{/* Right Column (5 cols): Dedicated Flex Spending Breakdown + Goals */}
							<div className="space-y-4 lg:col-span-5">
								<section className="overflow-hidden rounded-2xl border bg-card">
									<header className="flex items-center justify-between border-b bg-sky-500/8 px-4 py-3">
										<div>
											<h3 className="text-sm font-semibold">
												Flex Spending Breakdown
											</h3>
											<p className="text-[11px] text-muted-foreground">
												Ranked by spend · no individual category caps
											</p>
										</div>
										<span className="text-xs font-semibold tabular-nums">
											{formatAmount(
												flexCell.actual,
												state.currency,
												state.hideAmounts,
											)}
										</span>
									</header>
									<div className="divide-y">
										{state.categories
											.filter((c) => {
												if (
													c.kind !== "expense" ||
													c.isHidden ||
													c.flexBucket !== "flex"
												) {
													return false;
												}
												const g = state.groups.find((x) => x.id === c.groupId);
												return g?.budgetingMode !== "by_group";
											})
											.sort(
												(a, b) =>
													computed.categorySeries[b.id][month].actual -
													computed.categorySeries[a.id][month].actual,
											)
											.map((cat) => {
												const cell = computed.categorySeries[cat.id][month];
												const pct =
													flexCell.actual > 0
														? Math.round((cell.actual / flexCell.actual) * 100)
														: 0;
												return (
													<div
														key={cat.id}
														onClick={() =>
															setDrawer({ kind: "category", id: cat.id })
														}
														className="cursor-pointer space-y-1.5 px-4 py-3 transition-colors hover:bg-muted/30"
													>
														<div className="flex items-center justify-between gap-2 text-sm">
															<div className="flex items-center gap-1.5">
																<span className="font-medium">{cat.name}</span>
																{cell.planned === 0 && cell.actual > 0 && (
																	<Badge
																		variant="outline"
																		className="h-4 border-amber-300 px-1 text-[10px] text-amber-700 dark:text-amber-300"
																	>
																		$0 cat plan
																	</Badge>
																)}
															</div>
															<span className="font-semibold tabular-nums">
																{formatAmount(
																	cell.actual,
																	state.currency,
																	state.hideAmounts,
																)}
															</span>
														</div>
														<div className="flex items-center gap-2">
															<div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
																<div
																	className="h-full rounded-full bg-sky-500"
																	style={{ width: `${pct}%` }}
																/>
															</div>
															<span className="w-10 text-right text-[11px] tabular-nums text-muted-foreground">
																{pct}%
															</span>
														</div>
													</div>
												);
											})}
									</div>
								</section>

								{/* Planned Goals Card */}
								<section className="overflow-hidden rounded-2xl border bg-card">
									<header className="flex items-center justify-between border-b bg-muted/35 px-4 py-3">
										<div className="flex items-center gap-1.5">
											<Target className="size-4 text-emerald-600 dark:text-emerald-400" />
											<h3 className="text-sm font-semibold">Planned Goals</h3>
										</div>
										<span className="text-xs font-semibold tabular-nums">
											{formatAmount(
												summary.plannedGoals,
												state.currency,
												state.hideAmounts,
											)}
											/mo
										</span>
									</header>
									<div className="divide-y">
										{state.goals.map((goal) => {
											const pct = Math.min(
												100,
												Math.round((goal.fundedAmount / goal.targetAmount) * 100),
											);
											return (
												<div key={goal.id} className="space-y-1.5 px-4 py-3">
													<div className="flex items-center justify-between text-xs">
														<span className="font-medium">{goal.name}</span>
														<span className="tabular-nums text-muted-foreground">
															+
															{formatAmount(
																goal.plannedByMonth[month] ?? 0,
																state.currency,
																state.hideAmounts,
															)}{" "}
															planned
														</span>
													</div>
													<div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
														<div
															className="h-full rounded-full bg-emerald-500"
															style={{ width: `${pct}%` }}
														/>
													</div>
													<div className="flex justify-between text-[11px] tabular-nums text-muted-foreground">
														<span>
															{goal.type === "save_up" ? "Save Up" : "Pay Down"}{" "}
															· {pct}%
														</span>
														<span>
															{formatAmount(
																goal.fundedAmount,
																state.currency,
																state.hideAmounts,
															)}{" "}
															/{" "}
															{formatAmount(
																goal.targetAmount,
																state.currency,
																state.hideAmounts,
															)}
														</span>
													</div>
												</div>
											);
										})}
									</div>
								</section>
							</div>
						</div>
					) : (
						/* Category Layout: Distinct Group Cards with Header By-Category / By-Group Switches */
						<div className="grid gap-4 md:grid-cols-2">
							{state.groups
								.filter((g) => g.kind === "expense")
								.map((group) => {
									const gCell = computed.groupSeries[group.id][month];
									const children = state.categories.filter(
										(c) => c.groupId === group.id && !c.isHidden,
									);
									const isByGroup = group.budgetingMode === "by_group";

									return (
										<section
											key={group.id}
											className="overflow-hidden rounded-2xl border bg-card"
										>
											<header className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/35 px-4 py-3">
												<div className="flex items-center gap-2">
													<h3 className="text-sm font-semibold">{group.name}</h3>
													<div className="inline-flex rounded-full border bg-background p-0.5 text-[10px]">
														<button
															type="button"
															onClick={() =>
																isByGroup &&
																actions.toggleGroupBudgetingMode(group.id)
															}
															className={cn(
																"rounded-full px-2 py-0.5 font-medium",
																!isByGroup
																	? "bg-primary text-primary-foreground"
																	: "text-muted-foreground",
															)}
														>
															By Category
														</button>
														<button
															type="button"
															onClick={() =>
																!isByGroup &&
																actions.toggleGroupBudgetingMode(group.id)
															}
															className={cn(
																"rounded-full px-2 py-0.5 font-medium",
																isByGroup
																	? "bg-violet-600 text-white"
																	: "text-muted-foreground",
															)}
														>
															By Group
														</button>
													</div>
												</div>
												<div className="text-xs font-semibold tabular-nums">
													{formatAmount(
														gCell.remaining,
														state.currency,
														state.hideAmounts,
													)}{" "}
													<span className="font-normal text-muted-foreground">
														left
													</span>
												</div>
											</header>

											{isByGroup ? (
												<CockpitByGroupCardRowC
													group={group}
													state={state}
													computed={computed}
													actions={actions}
													month={month}
													onOpenDrawer={() =>
														setDrawer({ kind: "group", id: group.id })
													}
												/>
											) : (
												<div className="divide-y">
													{children.map((cat) => (
														<CockpitCategoryRowC
															key={cat.id}
															cat={cat}
															cell={computed.categorySeries[cat.id][month]}
															currency={state.currency}
															hideAmounts={state.hideAmounts}
															month={month}
															onOpenDrawer={() =>
																setDrawer({ kind: "category", id: cat.id })
															}
															onCommit={(val, fut) =>
																actions.setPlanned(
																	{ kind: "category", id: cat.id },
																	month,
																	val,
																	fut,
																)
															}
															showBucketPill
														/>
													))}
												</div>
											)}
										</section>
									);
								})}
						</div>
					)}
				</>
			)}

			{/* Slide-Over Detail Workbench Sheet */}
			<Sheet open={drawer !== null} onOpenChange={(o) => !o && setDrawer(null)}>
				<SheetContent side="right" className="overflow-auto p-5 sm:max-w-md">
					{drawer && (
						<SlideOverWorkbenchC
							drawer={drawer}
							state={state}
							computed={computed}
							actions={actions}
							onOpenMoveRollover={() => setMoveDialogOpen(true)}
						/>
					)}
				</SheetContent>
			</Sheet>

			<MoveRolloverDialog
				open={moveDialogOpen}
				onOpenChange={setMoveDialogOpen}
				month={month}
				currency={state.currency}
				hideAmounts={state.hideAmounts}
				targets={computed.rolloverTargets}
				onMove={actions.moveRollover}
			/>
		</div>
	);
}

function CockpitCategoryRowC({
	cat,
	cell,
	currency,
	hideAmounts,
	month,
	onOpenDrawer,
	onCommit,
	showBucketPill = false,
}: {
	cat: ForecastCategory;
	cell: ComputedMonthCell;
	currency: string;
	hideAmounts: boolean;
	month: MonthKey;
	onOpenDrawer: () => void;
	onCommit: (next: number, applyToFuture: boolean) => void;
	showBucketPill?: boolean;
}) {
	return (
		<div
			onClick={onOpenDrawer}
			className="cursor-pointer space-y-2 px-4 py-3 transition-colors hover:bg-muted/30"
		>
			<div className="flex items-start justify-between gap-3">
				<div className="min-w-0">
					<div className="flex flex-wrap items-center gap-1.5">
						<span className="truncate text-sm font-medium">{cat.name}</span>
						{showBucketPill && (
							<Badge variant="outline" className="h-4 px-1.5 text-[10px]">
								{FLEX_BUCKET_LABELS[cat.flexBucket]}
							</Badge>
						)}
						{cell.planned === 0 && cell.actual > 0 && (
							<Badge
								variant="outline"
								className="h-4 border-amber-300 px-1.5 text-[10px] text-amber-700 dark:text-amber-300"
							>
								Unplanned
							</Badge>
						)}
					</div>
					<div className="mt-0.5 text-xs tabular-nums text-muted-foreground">
						Actual {formatAmount(cell.actual, currency, hideAmounts)}
						{cell.rolloverActive && (
							<span
								className={cn(
									"ml-2 font-medium",
									cell.priorRollover < 0
										? "text-red-600 dark:text-red-400"
										: "text-indigo-600 dark:text-indigo-400",
								)}
							>
								· Rollover{" "}
								{formatSignedAmount(cell.priorRollover, currency, hideAmounts)}
							</span>
						)}
					</div>
				</div>

				<div className="flex shrink-0 flex-col items-end gap-0.5">
					<div className="flex items-center gap-1.5">
						<span className="text-[11px] text-muted-foreground">Plan</span>
						<SplitCommitEditorC
							label={cat.name}
							amount={cell.planned}
							month={month}
							currency={currency}
							hideAmounts={hideAmounts}
							plannedByMonth={cat.plannedByMonth}
							onCommit={onCommit}
						/>
					</div>
					<span
						className={cn(
							"text-xs font-semibold tabular-nums",
							cell.remaining < 0
								? "text-red-600 dark:text-red-400"
								: "text-emerald-700 dark:text-emerald-400",
						)}
					>
						{formatAmount(cell.remaining, currency, hideAmounts)} left
					</span>
				</div>
			</div>

			<RolloverProgressBar
				cell={cell}
				currency={currency}
				hideAmounts={hideAmounts}
				isFixed={cat.flexBucket === "fixed"}
				heightClass="h-2"
			/>
		</div>
	);
}

function CockpitByGroupCardRowC({
	group,
	state,
	computed,
	actions,
	month,
	onOpenDrawer,
}: {
	group: ForecastCategoryGroup;
	state: ForecastState;
	computed: ComputedForecastView;
	actions: ForecastActions;
	month: MonthKey;
	onOpenDrawer: () => void;
}) {
	const gCell = computed.groupSeries[group.id][month];
	const children = state.categories.filter(
		(c) => c.groupId === group.id && !c.isHidden,
	);
	return (
		<div
			onClick={onOpenDrawer}
			className="cursor-pointer space-y-2.5 px-4 py-3.5 transition-colors hover:bg-muted/30"
		>
			<div className="flex items-start justify-between gap-3">
				<div>
					<div className="flex items-center gap-1.5">
						<span className="text-sm font-semibold">{group.name}</span>
						<Badge
							variant="secondary"
							className="bg-violet-500/15 text-[10px] text-violet-700 dark:text-violet-300"
						>
							By Group
						</Badge>
					</div>
					<div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
						Combined actual:{" "}
						{formatAmount(gCell.actual, state.currency, state.hideAmounts)} across{" "}
						{children.length} categories
					</div>
				</div>
				<div className="flex flex-col items-end gap-0.5">
					<SplitCommitEditorC
						label={`${group.name} (By Group)`}
						amount={gCell.planned}
						month={month}
						currency={state.currency}
						hideAmounts={state.hideAmounts}
						plannedByMonth={group.groupPlannedByMonth}
						onCommit={(val, fut) =>
							actions.setPlanned({ kind: "group", id: group.id }, month, val, fut)
						}
					/>
					<span
						className={cn(
							"text-xs font-semibold tabular-nums",
							gCell.remaining < 0
								? "text-red-600 dark:text-red-400"
								: "text-emerald-700 dark:text-emerald-400",
						)}
					>
						{formatAmount(gCell.remaining, state.currency, state.hideAmounts)}{" "}
						left
					</span>
				</div>
			</div>
			<RolloverProgressBar
				cell={gCell}
				currency={state.currency}
				hideAmounts={state.hideAmounts}
				isFixed={group.groupFlexBucket === "fixed"}
				heightClass="h-2"
			/>
			<div className="flex flex-wrap gap-2 pt-0.5 text-[11px] text-muted-foreground">
				{children.map((c) => (
					<span
						key={c.id}
						className="rounded-md bg-muted/60 px-2 py-0.5 tabular-nums"
					>
						{c.name}:{" "}
						<strong className="text-foreground">
							{formatAmount(
								computed.categorySeries[c.id][month].actual,
								state.currency,
								state.hideAmounts,
							)}
						</strong>
					</span>
				))}
			</div>
		</div>
	);
}

function SlideOverWorkbenchC({
	drawer,
	state,
	computed,
	actions,
	onOpenMoveRollover,
}: {
	drawer: NonNullable<DrawerTarget>;
	state: ForecastState;
	computed: ComputedForecastView;
	actions: ForecastActions;
	onOpenMoveRollover: () => void;
}) {
	const month = state.selectedMonth;
	const cat =
		drawer.kind === "category"
			? state.categories.find((c) => c.id === drawer.id)
			: undefined;
	const group =
		drawer.kind === "group"
			? state.groups.find((g) => g.id === drawer.id)
			: undefined;

	const cell = cat
		? computed.categorySeries[cat.id][month]
		: group
			? computed.groupSeries[group.id][month]
			: computed.flexBudgetSeries[month];

	const target: PlannedTarget = cat
		? { kind: "category", id: cat.id }
		: group
			? { kind: "group", id: group.id }
			: { kind: "flex_budget" };

	return (
		<div className="space-y-5">
			<SheetHeader>
				<SheetTitle>
					{cat?.name ?? group?.name ?? "Flex Budget (Lump Sum)"}
				</SheetTitle>
				<SheetDescription>
					{MONTH_SHORT_LABELS[month]} 2026 · Forecast Workbench
				</SheetDescription>
			</SheetHeader>

			<div className="space-y-2 rounded-xl border bg-muted/30 p-3.5 text-xs">
				<div className="flex justify-between">
					<span className="text-muted-foreground">Prior Rollover</span>
					<span className="font-medium tabular-nums">
						{cell.rolloverActive
							? formatSignedAmount(
									cell.priorRollover,
									state.currency,
									state.hideAmounts,
								)
							: "Off"}
					</span>
				</div>
				<div className="flex justify-between">
					<span className="text-muted-foreground">Planned</span>
					<span className="font-medium tabular-nums">
						{formatAmount(cell.planned, state.currency, state.hideAmounts)}
					</span>
				</div>
				<div className="flex justify-between">
					<span className="text-muted-foreground">Actual</span>
					<span className="font-medium tabular-nums">
						{formatAmount(cell.actual, state.currency, state.hideAmounts)}
					</span>
				</div>
				<Separator />
				<div className="flex justify-between text-sm font-semibold">
					<span>Remaining</span>
					<span
						className={cn(
							"tabular-nums",
							cell.remaining < 0 && "text-red-600 dark:text-red-400",
						)}
					>
						{formatAmount(cell.remaining, state.currency, state.hideAmounts)}
					</span>
				</div>
			</div>

			{(cat?.kind === "expense" || group) && (
				<div className="space-y-2">
					<div className="text-xs font-semibold text-muted-foreground">
						Flex Bucket Assignment
					</div>
					<div className="grid grid-cols-3 gap-2">
						{(["fixed", "non_monthly", "flex"] as FlexBucket[]).map((b) => {
							const active = cat
								? cat.flexBucket === b
								: group?.groupFlexBucket === b;
							return (
								<Button
									key={b}
									size="sm"
									variant={active ? "default" : "outline"}
									onClick={() =>
										actions.setFlexBucket(
											cat
												? { kind: "category", id: cat.id }
												: { kind: "group", id: group!.id },
											b,
										)
									}
								>
									{FLEX_BUCKET_LABELS[b]}
								</Button>
							);
						})}
					</div>
				</div>
			)}

			{group && (
				<div className="flex items-center justify-between rounded-xl border p-3 text-xs">
					<div>
						<div className="font-semibold">Group-Level Budgeting</div>
						<div className="text-muted-foreground">
							Currently {group.budgetingMode === "by_group" ? "By Group" : "By Category"}
						</div>
					</div>
					<Button
						size="xs"
						variant="outline"
						onClick={() => actions.toggleGroupBudgetingMode(group.id)}
					>
						Switch to{" "}
						{group.budgetingMode === "by_group" ? "By Category" : "By Group"}
					</Button>
				</div>
			)}

			<div className="space-y-2.5 rounded-xl border p-3.5 text-xs">
				<div className="flex items-center justify-between">
					<div>
						<div className="font-semibold">Signed Rollover</div>
						<div className="text-muted-foreground">
							Applies from {MONTH_SHORT_LABELS[month]} forward
						</div>
					</div>
					<Button
						size="xs"
						variant={cell.rolloverActive ? "default" : "outline"}
						onClick={() => actions.toggleRollover(target, month)}
					>
						{cell.rolloverActive ? "Enabled" : "Off"}
					</Button>
				</div>
				{cell.rolloverActive && (
					<div className="flex gap-2">
						<Button size="xs" variant="outline" onClick={onOpenMoveRollover}>
							Move Rollover
						</Button>
						<Button
							size="xs"
							variant="outline"
							onClick={() => actions.resetRollover(target, month, 0)}
						>
							Reset Carry to $0
						</Button>
					</div>
				)}
			</div>

			<div className="flex items-center justify-between">
				<span className="text-xs font-medium text-muted-foreground">
					Quick-Fill this item
				</span>
				<QuickFillPopover
					month={month}
					onApply={actions.applyQuickFill}
					target={target}
					label="Quick-Fill…"
					size="xs"
				/>
			</div>

			{cat && cat.recentTransactions.length > 0 && (
				<div className="space-y-2">
					<div className="text-xs font-semibold text-muted-foreground">
						Transactions in {MONTH_SHORT_LABELS[month]}
					</div>
					<div className="divide-y rounded-xl border text-xs">
						{cat.recentTransactions.map((tx) => (
							<div
								key={tx.id}
								className="flex items-center justify-between px-3 py-2"
							>
								<span>
									<span className="text-muted-foreground">{tx.date}</span> ·{" "}
									{tx.payee}
								</span>
								<span className="font-semibold tabular-nums">
									{formatAmount(tx.amount, state.currency, state.hideAmounts)}
								</span>
							</div>
						))}
					</div>
				</div>
			)}
		</div>
	);
}

const QUARTER_MONTHS: Record<
	"all" | "Q1" | "Q2" | "Q3" | "Q4",
	readonly MonthKey[]
> = {
	all: MONTHS_2026,
	Q1: ["2026-01", "2026-02", "2026-03"],
	Q2: ["2026-04", "2026-05", "2026-06"],
	Q3: ["2026-07", "2026-08", "2026-09"],
	Q4: ["2026-10", "2026-11", "2026-12"],
};

function YearlyHeatmapC({
	state,
	computed,
	actions,
	quarter,
	onQuarterChange,
	annualMode,
	onAnnualModeChange,
}: {
	state: ForecastState;
	computed: ComputedForecastView;
	actions: ForecastActions;
	quarter: "all" | "Q1" | "Q2" | "Q3" | "Q4";
	onQuarterChange: (q: "all" | "Q1" | "Q2" | "Q3" | "Q4") => void;
	annualMode: "projected" | "planned";
	onAnnualModeChange: (m: "projected" | "planned") => void;
}) {
	const visibleMonths = QUARTER_MONTHS[quarter];

	const rows: Array<{
		id: string;
		label: string;
		section: string;
		series: Record<MonthKey, ComputedMonthCell>;
		planned: Record<MonthKey, number>;
		target: PlannedTarget;
	}> = [];

	for (const c of state.categories.filter(
		(x) => x.kind === "income" && !x.isHidden,
	)) {
		rows.push({
			id: c.id,
			label: c.name,
			section: "Income",
			series: computed.categorySeries[c.id],
			planned: c.plannedByMonth,
			target: { kind: "category", id: c.id },
		});
	}

	if (state.layout === "flex") {
		for (const g of state.groups.filter(
			(x) =>
				x.kind === "expense" &&
				x.budgetingMode === "by_group" &&
				x.groupFlexBucket !== "flex",
		)) {
			rows.push({
				id: g.id,
				label: g.name,
				section: `${FLEX_BUCKET_LABELS[g.groupFlexBucket]} (By Group)`,
				series: computed.groupSeries[g.id],
				planned: g.groupPlannedByMonth,
				target: { kind: "group", id: g.id },
			});
		}
		for (const c of state.categories.filter((x) => {
			if (x.kind !== "expense" || x.isHidden || x.flexBucket === "flex") {
				return false;
			}
			const g = state.groups.find((gr) => gr.id === x.groupId);
			return g?.budgetingMode !== "by_group";
		})) {
			rows.push({
				id: c.id,
				label: c.name,
				section: FLEX_BUCKET_LABELS[c.flexBucket],
				series: computed.categorySeries[c.id],
				planned: c.plannedByMonth,
				target: { kind: "category", id: c.id },
			});
		}
		rows.push({
			id: "flex-budget",
			label: "Flex Budget",
			section: "Flex Lump Sum",
			series: computed.flexBudgetSeries,
			planned: state.flexBudget.plannedByMonth,
			target: { kind: "flex_budget" },
		});
	} else {
		for (const g of state.groups.filter((x) => x.kind === "expense")) {
			if (g.budgetingMode === "by_group") {
				rows.push({
					id: g.id,
					label: g.name,
					section: "By Group",
					series: computed.groupSeries[g.id],
					planned: g.groupPlannedByMonth,
					target: { kind: "group", id: g.id },
				});
			} else {
				for (const c of state.categories.filter(
					(x) => x.groupId === g.id && !x.isHidden,
				)) {
					rows.push({
						id: c.id,
						label: c.name,
						section: g.name,
						series: computed.categorySeries[c.id],
						planned: c.plannedByMonth,
						target: { kind: "category", id: c.id },
					});
				}
			}
		}
	}

	function sumYear(series: Record<MonthKey, ComputedMonthCell>) {
		return MONTHS_2026.reduce((s, m) => {
			const c = series[m];
			return (
				s +
				(annualMode === "planned"
					? c.planned
					: m < CURRENT_MONTH
						? c.actual
						: c.planned)
			);
		}, 0);
	}

	return (
		<div className="space-y-3">
			{/* Quarter Quick-Jump Tabs + Annual Mode */}
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="inline-flex rounded-full border bg-muted/50 p-0.5 text-xs">
					{(["all", "Q1", "Q2", "Q3", "Q4"] as const).map((q) => (
						<button
							key={q}
							type="button"
							onClick={() => onQuarterChange(q)}
							className={cn(
								"rounded-full px-3 py-1 font-medium transition-colors",
								quarter === q
									? "bg-primary text-primary-foreground"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							{q === "all" ? "Full Year" : q}
						</button>
					))}
				</div>

				<div className="flex items-center gap-2 text-xs">
					<span className="hidden text-muted-foreground sm:inline">
						Past shading: emerald = under plan · rose = over plan
					</span>
					<Button
						size="xs"
						variant="outline"
						onClick={() =>
							onAnnualModeChange(
								annualMode === "projected" ? "planned" : "projected",
							)
						}
					>
						Total: {annualMode === "projected" ? "Projected Actual" : "Year Plan"}
					</Button>
				</div>
			</div>

			<div className="overflow-x-auto rounded-2xl border bg-card">
				<table className="w-full border-collapse text-xs">
					<thead>
						<tr className="border-b bg-muted/40 font-semibold text-muted-foreground">
							<th className="sticky left-0 z-20 min-w-[190px] border-r bg-muted/95 px-3 py-2.5 text-left">
								Row
							</th>
							{visibleMonths.map((m) => (
								<th
									key={m}
									className={cn(
										"min-w-[92px] px-2 py-2.5 text-right",
										m === CURRENT_MONTH &&
											"bg-sky-500/15 text-sky-800 dark:text-sky-300",
									)}
								>
									{MONTH_SHORT_LABELS[m]}
									{m === CURRENT_MONTH ? " (Now)" : ""}
								</th>
							))}
							<th className="sticky right-0 z-20 min-w-[104px] border-l bg-muted/95 px-3 py-2.5 text-right">
								2026 Total
							</th>
						</tr>

						{/* Sticky Top Monthly Summary Block */}
						{(
							[
								{
									label: "Expected Income",
									get: (m: MonthKey) => computed.summaryByMonth[m].expectedIncome,
									bold: false,
								},
								{
									label: "Planned Expenses + Goals",
									get: (m: MonthKey) =>
										computed.summaryByMonth[m].plannedExpenses +
										computed.summaryByMonth[m].plannedGoals,
									bold: false,
								},
								{
									label: "Left to Budget",
									get: (m: MonthKey) => computed.summaryByMonth[m].leftToBudget,
									bold: true,
								},
							] as const
						).map((sRow) => (
							<tr
								key={sRow.label}
								className={cn(
									"border-b",
									sRow.bold ? "border-b-2 bg-muted/30 font-bold" : "bg-muted/10",
								)}
							>
								<td className="sticky left-0 z-20 border-r bg-card px-3 py-1.5">
									{sRow.label}
								</td>
								{visibleMonths.map((m) => {
									const v = sRow.get(m);
									return (
										<td
											key={m}
											className={cn(
												"px-2 py-1.5 text-right tabular-nums",
												sRow.bold &&
													(v < 0
														? "text-red-600 dark:text-red-400"
														: "text-emerald-700 dark:text-emerald-400"),
											)}
										>
											{formatAmount(v, state.currency, state.hideAmounts)}
										</td>
									);
								})}
								<td className="sticky right-0 z-20 border-l bg-card px-3 py-1.5 text-right tabular-nums">
									{formatAmount(
										MONTHS_2026.reduce((sum, m) => sum + sRow.get(m), 0),
										state.currency,
										state.hideAmounts,
									)}
								</td>
							</tr>
						))}
					</thead>
					<tbody>
						{rows.map((row) => (
							<tr key={row.id} className="border-b border-border/50">
								<td className="sticky left-0 z-10 border-r bg-card px-3 py-2">
									<div className="font-medium">{row.label}</div>
									<div className="text-[10px] text-muted-foreground">
										{row.section}
									</div>
								</td>
								{visibleMonths.map((m) => {
									const cell = row.series[m];
									const isPast = m < CURRENT_MONTH;
									const isCurrent = m === CURRENT_MONTH;
									const isIncome = row.section === "Income";
									const variance = isIncome
										? cell.actual - cell.planned
										: cell.planned - cell.actual;
									return (
										<td
											key={m}
											className={cn(
												"px-2 py-1.5 text-right tabular-nums",
												isPast &&
													variance < 0 &&
													"bg-red-500/8 text-red-800 dark:text-red-300",
												isPast &&
													variance > 0 &&
													"bg-emerald-500/8 text-emerald-800 dark:text-emerald-300",
												isPast && variance === 0 && "bg-muted/20",
												isCurrent && "bg-sky-500/8",
											)}
										>
											{isPast ? (
												<div>
													<div className="font-medium">
														{formatAmount(
															cell.actual,
															state.currency,
															state.hideAmounts,
														)}
													</div>
													{variance !== 0 && (
														<div className="text-[10px] opacity-80">
															{formatSignedAmount(
																variance,
																state.currency,
																state.hideAmounts,
															)}
														</div>
													)}
												</div>
											) : (
												<div className="flex flex-col items-end">
													<SplitCommitEditorC
														label={row.label}
														amount={cell.planned}
														month={m}
														currency={state.currency}
														hideAmounts={state.hideAmounts}
														plannedByMonth={row.planned}
														onCommit={(val, fut) =>
															actions.setPlanned(row.target, m, val, fut)
														}
														size="compact"
													/>
													{isCurrent && (
														<span className="text-[10px] text-muted-foreground">
															Act{" "}
															{formatAmount(
																cell.actual,
																state.currency,
																state.hideAmounts,
															)}
														</span>
													)}
												</div>
											)}
										</td>
									);
								})}
								<td className="sticky right-0 z-10 border-l bg-card px-3 py-2 text-right font-semibold tabular-nums">
									{formatAmount(
										sumYear(row.series),
										state.currency,
										state.hideAmounts,
									)}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</div>
	);
}
