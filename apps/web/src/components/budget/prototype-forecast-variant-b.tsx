/**
 * THROWAWAY PROTOTYPE — VARIANT B: "Full-Width Command Ledger"
 * Structural archetype: No right sidebar; sticky top equation KPI ribbon + proportional Flex allocation bar;
 * high-density 5-column ledger with a dedicated Progress & Rollover column; inline expanding row accordion
 * instead of a side inspector; and a global toolbar Edit Scope toggle ("This Month" vs "This & Future")
 * with direct spreadsheet-style inline inputs.
 */
import {
	AlertTriangle,
	ArrowRightLeft,
	Calendar,
	ChevronDown,
	ChevronRight,
	FastForward,
	RefreshCw,
	Sliders,
} from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatMinorForInput } from "@/lib/currency";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { cn } from "@/lib/utils";
import {
	CURRENT_MONTH,
	type ComputedForecastView,
	type ComputedMonthCell,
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

/**
 * Direct inline spreadsheet cell that respects the global "This Month" vs "This & Future" edit scope.
 * When global Apply-to-Future is armed and future overrides exist, shows an inline amber confirmation step.
 */
function DirectInlineCellB({
	amount,
	month,
	currency,
	hideAmounts,
	plannedByMonth,
	globalApplyToFuture,
	onCommit,
	compact = false,
}: {
	amount: number;
	month: MonthKey;
	currency: string;
	hideAmounts: boolean;
	plannedByMonth: Record<MonthKey, number>;
	globalApplyToFuture: boolean;
	onCommit: (nextAmount: number, applyToFuture: boolean) => void;
	compact?: boolean;
}) {
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState("");
	const [pendingConfirm, setPendingConfirm] = useState<number | null>(null);

	const overwriteMonths = getFutureOverwriteMonths(plannedByMonth, month);

	function startEdit(e: React.MouseEvent) {
		e.stopPropagation();
		if (hideAmounts) return;
		setDraft(formatMinorForInput(amount, currency));
		setPendingConfirm(null);
		setEditing(true);
	}

	function tryCommit() {
		const parsed = evaluateMinorExpression(draft, currency);
		if (parsed === null || parsed < 0) {
			setEditing(false);
			return;
		}
		if (parsed === amount) {
			setEditing(false);
			return;
		}
		if (globalApplyToFuture && overwriteMonths.length > 0) {
			setPendingConfirm(parsed);
			return;
		}
		onCommit(parsed, globalApplyToFuture);
		setEditing(false);
	}

	if (pendingConfirm !== null) {
		return (
			<div
				onClick={(e) => e.stopPropagation()}
				className="flex flex-col items-end gap-1 rounded-md border border-amber-400 bg-amber-50 p-1.5 text-[10px] text-amber-950 dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-200"
			>
				<span>
					Overwrite {overwriteMonths.length} custom{" "}
					{overwriteMonths.length === 1 ? "mo" : "mos"} (
					{overwriteMonths.map((m) => MONTH_SHORT_LABELS[m]).join(", ")})?
				</span>
				<div className="flex gap-1">
					<button
						type="button"
						onClick={() => {
							onCommit(pendingConfirm, false);
							setPendingConfirm(null);
							setEditing(false);
						}}
						className="rounded border bg-background px-1.5 py-0.5 text-[10px] font-medium text-foreground"
					>
						{MONTH_SHORT_LABELS[month]} only
					</button>
					<button
						type="button"
						onClick={() => {
							onCommit(pendingConfirm, true);
							setPendingConfirm(null);
							setEditing(false);
						}}
						className="rounded bg-amber-600 px-1.5 py-0.5 text-[10px] font-medium text-white"
					>
						Overwrite all
					</button>
				</div>
			</div>
		);
	}

	if (editing) {
		return (
			<Input
				autoFocus
				value={draft}
				onClick={(e) => e.stopPropagation()}
				onChange={(e) => setDraft(e.target.value)}
				onBlur={tryCommit}
				onKeyDown={(e) => {
					if (e.key === "Enter") {
						e.preventDefault();
						tryCommit();
					} else if (e.key === "Escape") {
						setEditing(false);
					}
				}}
				className={cn(
					"text-right tabular-nums",
					compact ? "h-6 px-1 text-xs" : "h-7 px-2 text-sm",
					globalApplyToFuture &&
						"border-amber-500 ring-2 ring-amber-500/30",
				)}
			/>
		);
	}

	return (
		<button
			type="button"
			disabled={hideAmounts}
			onClick={startEdit}
			title={
				globalApplyToFuture
					? `Click to edit (applies to ${MONTH_SHORT_LABELS[month]} & future months)`
					: `Click to edit (${MONTH_SHORT_LABELS[month]} only)`
			}
			className={cn(
				"w-full rounded border border-transparent text-right font-medium tabular-nums transition-colors hover:border-border hover:bg-muted/80 disabled:cursor-not-allowed disabled:opacity-60",
				compact ? "px-1 py-0.5 text-xs" : "px-2 py-1 text-sm",
				globalApplyToFuture &&
					"underline decoration-amber-500/70 decoration-dashed underline-offset-4",
			)}
		>
			{formatAmount(amount, currency, hideAmounts)}
		</button>
	);
}

export function ForecastVariantB({ state, computed, actions }: VariantProps) {
	const [globalApplyToFuture, setGlobalApplyToFuture] = useState(false);
	const [expandedRowId, setExpandedRowId] = useState<string | null>(
		"cat-medical",
	);
	const [bucketFilter, setBucketFilter] = useState<FlexBucket | "all">("all");
	const [hiddenOpen, setHiddenOpen] = useState(false);
	const [moveDialogOpen, setMoveDialogOpen] = useState(false);
	const [annualMode, setAnnualMode] = useState<"projected" | "planned">(
		"projected",
	);
	const [showPastVariance, setShowPastVariance] = useState(true);

	const month = state.selectedMonth;
	const summary = computed.summaryByMonth[month];

	function toggleExpand(id: string) {
		setExpandedRowId((prev) => (prev === id ? null : id));
	}

	// Allocation bar percentages (based on Expected Income)
	const denom = Math.max(1, summary.expectedIncome);
	const fixedPct = Math.round((summary.buckets.fixed.planned / denom) * 100);
	const nonMonthlyPct = Math.round(
		(summary.buckets.non_monthly.planned / denom) * 100,
	);
	const flexPct = Math.round((summary.buckets.flex.planned / denom) * 100);
	const goalsPct = Math.round((summary.plannedGoals / denom) * 100);
	const leftPct = Math.max(0, 100 - fixedPct - nonMonthlyPct - flexPct - goalsPct);

	const visibleHiddenCats = state.categories.filter((c) => {
		if (!c.isHidden) return false;
		const cell = computed.categorySeries[c.id][month];
		return cell.actual !== 0 || cell.priorRollover !== 0 || cell.planned !== 0;
	});

	return (
		<div className="space-y-4">
			{/* Sticky Top Command Ribbon (No Right Sidebar!) */}
			<div className="sticky top-0 z-20 space-y-3 rounded-xl border bg-card/95 p-3.5 shadow-xs backdrop-blur">
				{/* Row 1: Controls + Global Edit Scope Toggle */}
				<div className="flex flex-wrap items-center justify-between gap-2.5">
					<div className="flex flex-wrap items-center gap-2">
						{state.horizon === "monthly" ? (
							<ForecastMonthNav
								month={month}
								onChange={actions.setSelectedMonth}
							/>
						) : (
							<span className="inline-flex items-center gap-1.5 text-sm font-semibold">
								<Calendar className="size-4 text-muted-foreground" />
								2026 Full-Year Ledger
							</span>
						)}

						<div className="inline-flex rounded-lg border bg-muted/50 p-0.5 text-xs">
							<button
								type="button"
								onClick={() => actions.setLayout("flex")}
								className={cn(
									"rounded-md px-2.5 py-1 font-medium",
									state.layout === "flex"
										? "bg-background shadow-xs"
										: "text-muted-foreground",
								)}
							>
								Flex
							</button>
							<button
								type="button"
								onClick={() => actions.setLayout("category")}
								className={cn(
									"rounded-md px-2.5 py-1 font-medium",
									state.layout === "category"
										? "bg-background shadow-xs"
										: "text-muted-foreground",
								)}
							>
								Category
							</button>
						</div>

						<div className="inline-flex rounded-lg border bg-muted/50 p-0.5 text-xs">
							<button
								type="button"
								onClick={() => actions.setHorizon("monthly")}
								className={cn(
									"rounded-md px-2.5 py-1 font-medium",
									state.horizon === "monthly"
										? "bg-background shadow-xs"
										: "text-muted-foreground",
								)}
							>
								Month
							</button>
							<button
								type="button"
								onClick={() => actions.setHorizon("yearly")}
								className={cn(
									"rounded-md px-2.5 py-1 font-medium",
									state.horizon === "yearly"
										? "bg-background shadow-xs"
										: "text-muted-foreground",
								)}
							>
								12-Month
							</button>
						</div>
					</div>

					{/* Variant B signature: Global Edit Scope Switch */}
					<div className="flex flex-wrap items-center gap-2">
						<div className="inline-flex items-center rounded-lg border bg-muted/40 p-0.5 text-xs">
							<button
								type="button"
								onClick={() => setGlobalApplyToFuture(false)}
								className={cn(
									"rounded-md px-2.5 py-1 font-medium transition-colors",
									!globalApplyToFuture
										? "bg-background text-foreground shadow-xs"
										: "text-muted-foreground",
								)}
							>
								Edit: This Month
							</button>
							<button
								type="button"
								onClick={() => setGlobalApplyToFuture(true)}
								className={cn(
									"inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors",
									globalApplyToFuture
										? "bg-amber-500 text-white shadow-xs"
										: "text-muted-foreground",
								)}
							>
								<FastForward className="size-3" />
								This & Future
							</button>
						</div>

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

				{/* Row 2: Horizontal Budget Equation Strip */}
				<div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
					<MetricTileB
						label="Expected Income"
						value={formatAmount(
							summary.expectedIncome,
							state.currency,
							state.hideAmounts,
						)}
						sub={`Act: ${formatAmount(summary.actualIncome, state.currency, state.hideAmounts)}`}
					/>
					<MetricTileB
						label="− Planned Expenses"
						value={formatAmount(
							summary.plannedExpenses,
							state.currency,
							state.hideAmounts,
						)}
						sub={`Act: ${formatAmount(summary.actualExpenses, state.currency, state.hideAmounts)}`}
					/>
					<MetricTileB
						label="− Planned Goals"
						value={formatAmount(
							summary.plannedGoals,
							state.currency,
							state.hideAmounts,
						)}
						sub={`Funded: ${formatAmount(summary.actualGoals, state.currency, state.hideAmounts)}`}
					/>
					<MetricTileB
						label="= Left to Budget"
						value={formatAmount(
							summary.leftToBudget,
							state.currency,
							state.hideAmounts,
						)}
						sub="Rollover isolated"
						highlight={summary.leftToBudget < 0 ? "danger" : "good"}
					/>
					<MetricTileB
						label="Actual Cash Flow"
						value={formatSignedAmount(
							summary.actualCashFlow,
							state.currency,
							state.hideAmounts,
						)}
						sub={`${MONTH_SHORT_LABELS[month]} net actual`}
					/>
				</div>

				{/* Row 3 (Flex Layout): Proportional Allocation Bar + Quick Bucket Filter */}
				{state.layout === "flex" && state.horizon === "monthly" && (
					<div className="space-y-1.5 pt-0.5">
						<div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
							<div
								style={{ width: `${fixedPct}%` }}
								className="bg-slate-600 transition-all dark:bg-slate-400"
								title={`Fixed: ${fixedPct}%`}
							/>
							<div
								style={{ width: `${nonMonthlyPct}%` }}
								className="bg-indigo-500 transition-all"
								title={`Non-Monthly: ${nonMonthlyPct}%`}
							/>
							<div
								style={{ width: `${flexPct}%` }}
								className="bg-sky-500 transition-all"
								title={`Flex: ${flexPct}%`}
							/>
							<div
								style={{ width: `${goalsPct}%` }}
								className="bg-emerald-500 transition-all"
								title={`Goals: ${goalsPct}%`}
							/>
							{leftPct > 0 && (
								<div
									style={{ width: `${leftPct}%` }}
									className="bg-emerald-500/20"
									title={`Left to Budget: ${leftPct}%`}
								/>
							)}
						</div>
						<div className="flex flex-wrap items-center gap-1.5 text-[11px]">
							{(
								[
									{ key: "all", label: "All Buckets", dot: "" },
									{
										key: "fixed",
										label: `Fixed ${fixedPct}% (${formatAmount(summary.buckets.fixed.remaining, state.currency, state.hideAmounts)} left)`,
										dot: "bg-slate-600 dark:bg-slate-400",
									},
									{
										key: "non_monthly",
										label: `Non-Monthly ${nonMonthlyPct}% (${formatAmount(summary.buckets.non_monthly.remaining, state.currency, state.hideAmounts)} left)`,
										dot: "bg-indigo-500",
									},
									{
										key: "flex",
										label: `Flex ${flexPct}% (${formatAmount(summary.buckets.flex.remaining, state.currency, state.hideAmounts)} left)`,
										dot: "bg-sky-500",
									},
								] as const
							).map((pill) => (
								<button
									key={pill.key}
									type="button"
									onClick={() => setBucketFilter(pill.key)}
									className={cn(
										"inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 transition-colors",
										bucketFilter === pill.key
											? "border-primary bg-primary text-primary-foreground"
											: "bg-background hover:bg-muted",
									)}
								>
									{pill.dot && (
										<span className={cn("size-2 rounded-full", pill.dot)} />
									)}
									<span className="tabular-nums">{pill.label}</span>
								</button>
							))}
						</div>
					</div>
				)}

				{globalApplyToFuture && (
					<div className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
						<FastForward className="size-3.5 shrink-0" />
						<span>
							<strong>Future propagation armed:</strong> Editing any Planned
							cell updates that month and all subsequent months indefinitely.
						</span>
					</div>
				)}
			</div>

			{summary.uncategorizedOutflow > 0 && state.horizon === "monthly" && (
				<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50/70 px-3 py-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
					<span className="flex items-center gap-2">
						<AlertTriangle className="size-3.5 shrink-0" />
						Uncategorized spending:{" "}
						<strong>
							{formatAmount(
								summary.uncategorizedOutflow,
								state.currency,
								state.hideAmounts,
							)}
						</strong>{" "}
						in {MONTH_SHORT_LABELS[month]} (included in Actual Expenses & Cash
						Flow)
					</span>
					<Button
						size="xs"
						variant="outline"
						onClick={() =>
							actions.categorizeUncategorized(month, "cat-shopping")
						}
					>
						Assign to Shopping
					</Button>
				</div>
			)}

			{state.horizon === "yearly" ? (
				<YearlyLedgerB
					state={state}
					computed={computed}
					actions={actions}
					globalApplyToFuture={globalApplyToFuture}
					annualMode={annualMode}
					onAnnualModeChange={setAnnualMode}
					showPastVariance={showPastVariance}
					onTogglePastVariance={() => setShowPastVariance((v) => !v)}
				/>
			) : (
				/* High-Density 5-Column Full-Width Ledger with Inline Expanding Accordions */
				<div className="overflow-hidden rounded-xl border bg-card">
					{/* 5-column header */}
					<div className="grid grid-cols-[minmax(170px,1.2fr)_minmax(140px,1.4fr)_repeat(3,minmax(86px,112px))] gap-3 border-b bg-muted/40 px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
						<span>Category / Group</span>
						<span className="hidden md:block">Pace & Rollover (Day 18/31)</span>
						<span className="text-right">Planned</span>
						<span className="text-right">Actual</span>
						<span className="text-right">Remaining</span>
					</div>

					{/* Income */}
					<SectionHeaderB
						title="Income"
						planned={
							computed.groupSeries["grp-income"][month].planned
						}
						actual={computed.groupSeries["grp-income"][month].actual}
						remaining={computed.groupSeries["grp-income"][month].remaining}
						currency={state.currency}
						hideAmounts={state.hideAmounts}
						tone="income"
					/>
					{state.categories
						.filter((c) => c.kind === "income" && !c.isHidden)
						.map((cat) => {
							const cell = computed.categorySeries[cat.id][month];
							return (
								<div
									key={cat.id}
									className="grid grid-cols-[minmax(170px,1.2fr)_minmax(140px,1.4fr)_repeat(3,minmax(86px,112px))] items-center gap-3 border-b border-border/50 px-4 py-2 text-sm hover:bg-muted/30"
								>
									<span className="font-medium">{cat.name}</span>
									<div className="hidden md:block">
										<RolloverProgressBar
											cell={cell}
											currency={state.currency}
											hideAmounts={state.hideAmounts}
											kind="income"
											showPacingTick={false}
										/>
									</div>
									<DirectInlineCellB
										amount={cell.planned}
										month={month}
										currency={state.currency}
										hideAmounts={state.hideAmounts}
										plannedByMonth={cat.plannedByMonth}
										globalApplyToFuture={globalApplyToFuture}
										onCommit={(val, fut) =>
											actions.setPlanned(
												{ kind: "category", id: cat.id },
												month,
												val,
												fut,
											)
										}
									/>
									<span className="text-right tabular-nums text-emerald-700 dark:text-emerald-400">
										{formatAmount(cell.actual, state.currency, state.hideAmounts)}
									</span>
									<span className="text-right tabular-nums text-muted-foreground">
										{formatSignedAmount(
											cell.remaining,
											state.currency,
											state.hideAmounts,
										)}
									</span>
								</div>
							);
						})}

					{/* Expenses */}
					{state.layout === "flex" ? (
						<>
							{(["fixed", "non_monthly"] as const)
								.filter((b) => bucketFilter === "all" || bucketFilter === b)
								.map((bucket) => (
									<div key={bucket}>
										<SectionHeaderB
											title={FLEX_BUCKET_LABELS[bucket]}
											planned={summary.buckets[bucket].planned}
											actual={summary.buckets[bucket].actual}
											remaining={summary.buckets[bucket].remaining}
											currency={state.currency}
											hideAmounts={state.hideAmounts}
										/>
										{state.groups
											.filter(
												(g) =>
													g.kind === "expense" &&
													g.budgetingMode === "by_group" &&
													g.groupFlexBucket === bucket,
											)
											.map((group) => (
												<LedgerByGroupRowB
													key={group.id}
													group={group}
													state={state}
													computed={computed}
													actions={actions}
													month={month}
													expanded={expandedRowId === group.id}
													onToggle={() => toggleExpand(group.id)}
													globalApplyToFuture={globalApplyToFuture}
													onOpenMoveRollover={() => setMoveDialogOpen(true)}
												/>
											))}
										{state.categories
											.filter((c) => {
												if (
													c.kind !== "expense" ||
													c.isHidden ||
													c.flexBucket !== bucket
												) {
													return false;
												}
												const g = state.groups.find((x) => x.id === c.groupId);
												return g?.budgetingMode !== "by_group";
											})
											.map((cat) => (
												<LedgerCategoryRowB
													key={cat.id}
													cat={cat}
													state={state}
													computed={computed}
													actions={actions}
													month={month}
													expanded={expandedRowId === cat.id}
													onToggle={() => toggleExpand(cat.id)}
													globalApplyToFuture={globalApplyToFuture}
													onOpenMoveRollover={() => setMoveDialogOpen(true)}
												/>
											))}
									</div>
								))}

							{(bucketFilter === "all" || bucketFilter === "flex") && (
								<div>
									{/* Lump-Sum Flex Budget Row */}
									{(() => {
										const flexCell = computed.flexBudgetSeries[month];
										const isExp = expandedRowId === "flex-budget";
										return (
											<div className="border-b bg-sky-500/8">
												<div
													onClick={() => toggleExpand("flex-budget")}
													className="grid cursor-pointer grid-cols-[minmax(170px,1.2fr)_minmax(140px,1.4fr)_repeat(3,minmax(86px,112px))] items-center gap-3 px-4 py-2.5 text-sm font-semibold hover:bg-sky-500/12"
												>
													<div className="flex items-center gap-1.5">
														{isExp ? (
															<ChevronDown className="size-3.5" />
														) : (
															<ChevronRight className="size-3.5" />
														)}
														<span>Flex Budget</span>
														<Badge variant="secondary" className="text-[10px]">
															Lump Sum
														</Badge>
													</div>
													<div className="hidden md:block">
														<RolloverProgressBar
															cell={flexCell}
															currency={state.currency}
															hideAmounts={state.hideAmounts}
															heightClass="h-2"
															showInlineLabels
														/>
													</div>
													<DirectInlineCellB
														amount={flexCell.planned}
														month={month}
														currency={state.currency}
														hideAmounts={state.hideAmounts}
														plannedByMonth={state.flexBudget.plannedByMonth}
														globalApplyToFuture={globalApplyToFuture}
														onCommit={(val, fut) =>
															actions.setPlanned(
																{ kind: "flex_budget" },
																month,
																val,
																fut,
															)
														}
													/>
													<span className="text-right tabular-nums">
														{formatAmount(
															flexCell.actual,
															state.currency,
															state.hideAmounts,
														)}
													</span>
													<span
														className={cn(
															"text-right tabular-nums",
															flexCell.remaining < 0
																? "text-red-600 dark:text-red-400"
																: "text-emerald-700 dark:text-emerald-400",
														)}
													>
														{formatAmount(
															flexCell.remaining,
															state.currency,
															state.hideAmounts,
														)}
													</span>
												</div>
												{isExp && (
													<div className="flex flex-wrap items-center justify-between gap-3 border-t border-sky-500/20 bg-background/80 px-6 py-2.5 text-xs">
														<div className="flex flex-wrap items-center gap-2">
															<span className="text-muted-foreground">
																Flex Budget Rollover:
															</span>
															<Button
																size="xs"
																variant={
																	flexCell.rolloverActive
																		? "default"
																		: "outline"
																}
																onClick={() =>
																	actions.toggleRollover(
																		{ kind: "flex_budget" },
																		month,
																	)
																}
															>
																{flexCell.rolloverActive ? "On" : "Off"}
															</Button>
															{flexCell.rolloverActive && (
																<Button
																	size="xs"
																	variant="outline"
																	onClick={() =>
																		actions.resetRollover(
																			{ kind: "flex_budget" },
																			month,
																			0,
																		)
																	}
																>
																	Reset to $0
																</Button>
															)}
														</div>
														<span className="text-[11px] text-muted-foreground">
															Independent from individual Flex category plans
															(lossless when switching to Category Layout).
														</span>
													</div>
												)}
											</div>
										);
									})()}

									{/* Un-capped Flex Categories */}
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
										.map((cat) => {
											const cell = computed.categorySeries[cat.id][month];
											const flexTotal = computed.flexBudgetSeries[month].actual;
											const share =
												flexTotal > 0
													? Math.round((cell.actual / flexTotal) * 100)
													: 0;
											const isExp = expandedRowId === cat.id;
											return (
												<div
													key={cat.id}
													className="border-b border-border/50"
												>
													<div
														onClick={() => toggleExpand(cat.id)}
														className="grid cursor-pointer grid-cols-[minmax(170px,1.2fr)_minmax(140px,1.4fr)_repeat(3,minmax(86px,112px))] items-center gap-3 px-4 py-2 text-sm hover:bg-muted/30"
													>
														<div className="flex items-center gap-1.5 pl-4">
															<span>{cat.name}</span>
															{cell.planned === 0 && cell.actual > 0 && (
																<Badge
																	variant="outline"
																	className="h-4 border-amber-300 px-1 text-[10px] text-amber-700 dark:text-amber-300"
																>
																	$0 plan
																</Badge>
															)}
														</div>
														<div className="hidden items-center gap-2 md:flex">
															<div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
																<div
																	className="h-full rounded-full bg-sky-500/70"
																	style={{ width: `${share}%` }}
																/>
															</div>
															<span className="w-9 text-right text-[11px] tabular-nums text-muted-foreground">
																{share}%
															</span>
														</div>
														<span className="text-right text-xs text-muted-foreground">
															No cap
														</span>
														<span className="text-right tabular-nums">
															{formatAmount(
																cell.actual,
																state.currency,
																state.hideAmounts,
															)}
														</span>
														<span className="text-right text-xs text-muted-foreground">
															In Flex
														</span>
													</div>
													{isExp && (
														<InlineAccordionPanelB
															target={{ kind: "category", id: cat.id }}
															bucket={cat.flexBucket}
															cell={cell}
															state={state}
															actions={actions}
															month={month}
															onOpenMoveRollover={() => setMoveDialogOpen(true)}
														/>
													)}
												</div>
											);
										})}
								</div>
							)}
						</>
					) : (
						/* Category Layout */
						state.groups
							.filter((g) => g.kind === "expense")
							.map((group) => {
								if (group.budgetingMode === "by_group") {
									return (
										<LedgerByGroupRowB
											key={group.id}
											group={group}
											state={state}
											computed={computed}
											actions={actions}
											month={month}
											expanded={expandedRowId === group.id}
											onToggle={() => toggleExpand(group.id)}
											globalApplyToFuture={globalApplyToFuture}
											onOpenMoveRollover={() => setMoveDialogOpen(true)}
										/>
									);
								}
								const gCell = computed.groupSeries[group.id][month];
								const cats = state.categories.filter(
									(c) => c.groupId === group.id && !c.isHidden,
								);
								return (
									<div key={group.id}>
										<SectionHeaderB
											title={group.name}
											planned={gCell.planned}
											actual={gCell.actual}
											remaining={gCell.remaining}
											currency={state.currency}
											hideAmounts={state.hideAmounts}
											action={
												<button
													type="button"
													onClick={() =>
														actions.toggleGroupBudgetingMode(group.id)
													}
													className="rounded border px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground hover:bg-background hover:text-foreground"
												>
													Switch to By Group
												</button>
											}
										/>
										{cats.map((cat) => (
											<LedgerCategoryRowB
												key={cat.id}
												cat={cat}
												state={state}
												computed={computed}
												actions={actions}
												month={month}
												expanded={expandedRowId === cat.id}
												onToggle={() => toggleExpand(cat.id)}
												globalApplyToFuture={globalApplyToFuture}
												onOpenMoveRollover={() => setMoveDialogOpen(true)}
												showBucketTag
											/>
										))}
									</div>
								);
							})
					)}

					{/* Hidden Categories Footer */}
					{visibleHiddenCats.length > 0 && (
						<div className="border-t bg-muted/20">
							<button
								type="button"
								onClick={() => setHiddenOpen((v) => !v)}
								className="flex w-full items-center justify-between px-4 py-2 text-xs font-medium text-muted-foreground hover:bg-muted/40"
							>
								<span className="flex items-center gap-1.5">
									{hiddenOpen ? (
										<ChevronDown className="size-3.5" />
									) : (
										<ChevronRight className="size-3.5" />
									)}
									Hidden Categories ({visibleHiddenCats.length} active in{" "}
									{MONTH_SHORT_LABELS[month]})
								</span>
								<span>Counted in totals</span>
							</button>
							{hiddenOpen &&
								visibleHiddenCats.map((cat) => {
									const cell = computed.categorySeries[cat.id][month];
									return (
										<div
											key={cat.id}
											className="grid grid-cols-[minmax(170px,1.2fr)_minmax(140px,1.4fr)_repeat(3,minmax(86px,112px))] items-center gap-3 border-t border-border/50 px-4 py-2 text-xs italic text-muted-foreground"
										>
											<span>{cat.name}</span>
											<span className="hidden md:inline">
												{cell.rolloverActive
													? `Rollover ${formatSignedAmount(cell.priorRollover, state.currency, state.hideAmounts)}`
													: "Activity only"}
											</span>
											<span className="text-right tabular-nums">
												{formatAmount(
													cell.planned,
													state.currency,
													state.hideAmounts,
												)}
											</span>
											<span className="text-right tabular-nums">
												{formatAmount(
													cell.actual,
													state.currency,
													state.hideAmounts,
												)}
											</span>
											<span className="text-right tabular-nums">
												{formatAmount(
													cell.remaining,
													state.currency,
													state.hideAmounts,
												)}
											</span>
										</div>
									);
								})}
						</div>
					)}
				</div>
			)}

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

function MetricTileB({
	label,
	value,
	sub,
	highlight,
}: {
	label: string;
	value: string;
	sub: string;
	highlight?: "good" | "danger";
}) {
	return (
		<div
			className={cn(
				"rounded-lg border px-3 py-2",
				highlight === "good" &&
					"border-emerald-200 bg-emerald-50/70 dark:border-emerald-900 dark:bg-emerald-950/40",
				highlight === "danger" &&
					"border-red-200 bg-red-50/70 dark:border-red-900 dark:bg-red-950/40",
			)}
		>
			<div className="text-[11px] font-medium text-muted-foreground">
				{label}
			</div>
			<div className="text-base font-bold tabular-nums">{value}</div>
			<div className="text-[10px] text-muted-foreground tabular-nums">
				{sub}
			</div>
		</div>
	);
}

function SectionHeaderB({
	title,
	planned,
	actual,
	remaining,
	currency,
	hideAmounts,
	tone,
	action,
}: {
	title: string;
	planned: number;
	actual: number;
	remaining: number;
	currency: string;
	hideAmounts: boolean;
	tone?: "income";
	action?: React.ReactNode;
}) {
	return (
		<div
			className={cn(
				"grid grid-cols-[minmax(170px,1.2fr)_minmax(140px,1.4fr)_repeat(3,minmax(86px,112px))] items-center gap-3 border-b px-4 py-1.5 text-xs font-semibold",
				tone === "income"
					? "bg-emerald-500/8 text-emerald-800 dark:text-emerald-300"
					: "bg-muted/35",
			)}
		>
			<div className="flex items-center gap-2">
				<span>{title}</span>
				{action}
			</div>
			<div className="hidden md:block" />
			<span className="text-right tabular-nums">
				{formatAmount(planned, currency, hideAmounts)}
			</span>
			<span className="text-right tabular-nums">
				{formatAmount(actual, currency, hideAmounts)}
			</span>
			<span
				className={cn(
					"text-right tabular-nums",
					remaining < 0 && tone !== "income" && "text-red-600 dark:text-red-400",
				)}
			>
				{formatAmount(remaining, currency, hideAmounts)}
			</span>
		</div>
	);
}

function LedgerCategoryRowB({
	cat,
	state,
	computed,
	actions,
	month,
	expanded,
	onToggle,
	globalApplyToFuture,
	onOpenMoveRollover,
	showBucketTag = false,
}: {
	cat: ForecastCategory;
	state: ForecastState;
	computed: ComputedForecastView;
	actions: ForecastActions;
	month: MonthKey;
	expanded: boolean;
	onToggle: () => void;
	globalApplyToFuture: boolean;
	onOpenMoveRollover: () => void;
	showBucketTag?: boolean;
}) {
	const cell = computed.categorySeries[cat.id][month];
	return (
		<div className="border-b border-border/50">
			<div
				onClick={onToggle}
				className={cn(
					"grid cursor-pointer grid-cols-[minmax(170px,1.2fr)_minmax(140px,1.4fr)_repeat(3,minmax(86px,112px))] items-center gap-3 px-4 py-2 text-sm transition-colors hover:bg-muted/30",
					expanded && "bg-muted/40",
				)}
			>
				<div className="flex min-w-0 items-center gap-1.5">
					<Sliders className="size-3 shrink-0 text-muted-foreground/70" />
					<span className="truncate font-medium">{cat.name}</span>
					{showBucketTag && (
						<Badge variant="outline" className="h-4 px-1 text-[10px]">
							{FLEX_BUCKET_LABELS[cat.flexBucket]}
						</Badge>
					)}
					{cell.planned === 0 && cell.actual > 0 && (
						<Badge
							variant="outline"
							className="h-4 border-amber-300 px-1 text-[10px] text-amber-700 dark:text-amber-300"
						>
							$0 plan
						</Badge>
					)}
				</div>
				<div className="hidden md:block">
					<RolloverProgressBar
						cell={cell}
						currency={state.currency}
						hideAmounts={state.hideAmounts}
						isFixed={cat.flexBucket === "fixed"}
						heightClass="h-2"
						showInlineLabels
					/>
				</div>
				<DirectInlineCellB
					amount={cell.planned}
					month={month}
					currency={state.currency}
					hideAmounts={state.hideAmounts}
					plannedByMonth={cat.plannedByMonth}
					globalApplyToFuture={globalApplyToFuture}
					onCommit={(val, fut) =>
						actions.setPlanned({ kind: "category", id: cat.id }, month, val, fut)
					}
				/>
				<span className="text-right tabular-nums text-muted-foreground">
					{formatAmount(cell.actual, state.currency, state.hideAmounts)}
				</span>
				<span
					className={cn(
						"text-right font-semibold tabular-nums",
						cell.remaining < 0
							? "text-red-600 dark:text-red-400"
							: cell.remaining > 0
								? "text-emerald-700 dark:text-emerald-400"
								: "text-muted-foreground",
					)}
				>
					{formatAmount(cell.remaining, state.currency, state.hideAmounts)}
				</span>
			</div>
			{expanded && (
				<InlineAccordionPanelB
					target={{ kind: "category", id: cat.id }}
					bucket={cat.flexBucket}
					cell={cell}
					state={state}
					actions={actions}
					month={month}
					onOpenMoveRollover={onOpenMoveRollover}
				/>
			)}
		</div>
	);
}

function LedgerByGroupRowB({
	group,
	state,
	computed,
	actions,
	month,
	expanded,
	onToggle,
	globalApplyToFuture,
	onOpenMoveRollover,
}: {
	group: ForecastCategoryGroup;
	state: ForecastState;
	computed: ComputedForecastView;
	actions: ForecastActions;
	month: MonthKey;
	expanded: boolean;
	onToggle: () => void;
	globalApplyToFuture: boolean;
	onOpenMoveRollover: () => void;
}) {
	const gCell = computed.groupSeries[group.id][month];
	const children = state.categories.filter(
		(c) => c.groupId === group.id && !c.isHidden,
	);
	return (
		<div className="border-b border-border/50">
			<div
				onClick={onToggle}
				className={cn(
					"grid cursor-pointer grid-cols-[minmax(170px,1.2fr)_minmax(140px,1.4fr)_repeat(3,minmax(86px,112px))] items-center gap-3 px-4 py-2 text-sm hover:bg-muted/30",
					expanded && "bg-muted/40",
				)}
			>
				<div className="flex items-center gap-1.5">
					{expanded ? (
						<ChevronDown className="size-3.5" />
					) : (
						<ChevronRight className="size-3.5" />
					)}
					<span className="font-semibold">{group.name}</span>
					<Badge
						variant="secondary"
						className="bg-violet-500/15 text-[10px] text-violet-700 dark:text-violet-300"
					>
						By Group
					</Badge>
				</div>
				<div className="hidden md:block">
					<RolloverProgressBar
						cell={gCell}
						currency={state.currency}
						hideAmounts={state.hideAmounts}
						isFixed={group.groupFlexBucket === "fixed"}
						heightClass="h-2"
						showInlineLabels
					/>
				</div>
				<DirectInlineCellB
					amount={gCell.planned}
					month={month}
					currency={state.currency}
					hideAmounts={state.hideAmounts}
					plannedByMonth={group.groupPlannedByMonth}
					globalApplyToFuture={globalApplyToFuture}
					onCommit={(val, fut) =>
						actions.setPlanned({ kind: "group", id: group.id }, month, val, fut)
					}
				/>
				<span className="text-right tabular-nums">
					{formatAmount(gCell.actual, state.currency, state.hideAmounts)}
				</span>
				<span
					className={cn(
						"text-right font-semibold tabular-nums",
						gCell.remaining < 0
							? "text-red-600 dark:text-red-400"
							: "text-emerald-700 dark:text-emerald-400",
					)}
				>
					{formatAmount(gCell.remaining, state.currency, state.hideAmounts)}
				</span>
			</div>
			{expanded && (
				<div className="border-t border-dashed bg-muted/20">
					<InlineAccordionPanelB
						target={{ kind: "group", id: group.id }}
						bucket={group.groupFlexBucket}
						cell={gCell}
						state={state}
						actions={actions}
						month={month}
						onOpenMoveRollover={onOpenMoveRollover}
						extra={
							<Button
								size="xs"
								variant="outline"
								onClick={() => actions.toggleGroupBudgetingMode(group.id)}
							>
								Switch to By Category
							</Button>
						}
					/>
					<div className="border-t border-border/40 px-6 py-2">
						<div className="mb-1 text-[11px] font-medium text-muted-foreground">
							Rolled-up Child Actuals (no child caps)
						</div>
						<div className="flex flex-wrap gap-3 text-xs">
							{children.map((child) => (
								<span key={child.id} className="tabular-nums">
									{child.name}:{" "}
									<strong>
										{formatAmount(
											computed.categorySeries[child.id][month].actual,
											state.currency,
											state.hideAmounts,
										)}
									</strong>
								</span>
							))}
						</div>
					</div>
				</div>
			)}
		</div>
	);
}

function InlineAccordionPanelB({
	target,
	bucket,
	cell,
	state,
	actions,
	month,
	onOpenMoveRollover,
	extra,
}: {
	target: { kind: "category" | "group"; id: string };
	bucket: FlexBucket;
	cell: ComputedMonthCell;
	state: ForecastState;
	actions: ForecastActions;
	month: MonthKey;
	onOpenMoveRollover: () => void;
	extra?: React.ReactNode;
}) {
	return (
		<div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 bg-muted/25 px-6 py-2.5 text-xs">
			<div className="flex flex-wrap items-center gap-2">
				<span className="text-muted-foreground">Bucket:</span>
				{(["fixed", "non_monthly", "flex"] as FlexBucket[]).map((b) => (
					<button
						key={b}
						type="button"
						onClick={() => actions.setFlexBucket(target, b)}
						className={cn(
							"rounded-md border px-2 py-0.5 text-[11px] font-medium",
							bucket === b
								? "border-primary bg-primary text-primary-foreground"
								: "bg-background hover:bg-muted",
						)}
					>
						{FLEX_BUCKET_LABELS[b]}
					</button>
				))}
				<span className="ml-2 text-muted-foreground">Rollover:</span>
				<Button
					size="xs"
					variant={cell.rolloverActive ? "default" : "outline"}
					onClick={() => actions.toggleRollover(target, month)}
					className="gap-1"
				>
					<RefreshCw className="size-3" />
					{cell.rolloverActive
						? formatSignedAmount(
								cell.priorRollover,
								state.currency,
								state.hideAmounts,
							)
						: "Off"}
				</Button>
				{cell.rolloverActive && (
					<>
						<Button size="xs" variant="outline" onClick={onOpenMoveRollover}>
							Move
						</Button>
						<Button
							size="xs"
							variant="outline"
							onClick={() => actions.resetRollover(target, month, 0)}
						>
							Reset $0
						</Button>
					</>
				)}
				{extra}
			</div>
			<QuickFillPopover
				month={month}
				onApply={actions.applyQuickFill}
				target={target}
				label="Quick-Fill Row"
				size="xs"
			/>
		</div>
	);
}

function YearlyLedgerB({
	state,
	computed,
	actions,
	globalApplyToFuture,
	annualMode,
	onAnnualModeChange,
	showPastVariance,
	onTogglePastVariance,
}: {
	state: ForecastState;
	computed: ComputedForecastView;
	actions: ForecastActions;
	globalApplyToFuture: boolean;
	annualMode: "projected" | "planned";
	onAnnualModeChange: (m: "projected" | "planned") => void;
	showPastVariance: boolean;
	onTogglePastVariance: () => void;
}) {
	function sumYear(series: Record<MonthKey, ComputedMonthCell>) {
		return MONTHS_2026.reduce((s, m) => {
			const c = series[m];
			return s + (annualMode === "planned" ? c.planned : m < CURRENT_MONTH ? c.actual : c.planned);
		}, 0);
	}

	const rows: Array<{
		id: string;
		label: string;
		tag: string;
		series: Record<MonthKey, ComputedMonthCell>;
		planned: Record<MonthKey, number>;
		target: PlannedTarget;
	}> = [];

	for (const cat of state.categories.filter(
		(c) => c.kind === "income" && !c.isHidden,
	)) {
		rows.push({
			id: cat.id,
			label: cat.name,
			tag: "Income",
			series: computed.categorySeries[cat.id],
			planned: cat.plannedByMonth,
			target: { kind: "category", id: cat.id },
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
				tag: `${FLEX_BUCKET_LABELS[g.groupFlexBucket]} · By Group`,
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
				tag: FLEX_BUCKET_LABELS[c.flexBucket],
				series: computed.categorySeries[c.id],
				planned: c.plannedByMonth,
				target: { kind: "category", id: c.id },
			});
		}
		rows.push({
			id: "flex-budget",
			label: "Flex Budget (Lump Sum)",
			tag: "Flex",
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
					tag: "By Group",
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
						tag: g.name,
						series: computed.categorySeries[c.id],
						planned: c.plannedByMonth,
						target: { kind: "category", id: c.id },
					});
				}
			}
		}
	}

	return (
		<div className="space-y-2.5">
			<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
				<span className="text-muted-foreground">
					Click any May–Dec cell for direct spreadsheet edit (uses toolbar Edit
					Scope).
				</span>
				<div className="flex items-center gap-2">
					<Button
						size="xs"
						variant={showPastVariance ? "default" : "outline"}
						onClick={onTogglePastVariance}
					>
						Past Variance
					</Button>
					<Button
						size="xs"
						variant="outline"
						onClick={() =>
							onAnnualModeChange(
								annualMode === "projected" ? "planned" : "projected",
							)
						}
					>
						Annual Total:{" "}
						{annualMode === "projected" ? "Projected Actual" : "Full-Year Plan"}
					</Button>
				</div>
			</div>

			<div className="overflow-x-auto rounded-xl border bg-card">
				<table className="w-full border-collapse text-xs">
					<thead>
						<tr className="border-b bg-muted/40 font-semibold text-muted-foreground">
							<th className="sticky left-0 z-20 min-w-[200px] border-r bg-muted/95 px-3 py-2 text-left">
								Item
							</th>
							{MONTHS_2026.map((m) => (
								<th
									key={m}
									className={cn(
										"min-w-[88px] px-2 py-2 text-right",
										m === CURRENT_MONTH && "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
									)}
								>
									{MONTH_SHORT_LABELS[m]}
								</th>
							))}
							<th className="sticky right-0 z-20 min-w-[100px] border-l bg-muted/95 px-3 py-2 text-right">
								2026 Total
							</th>
						</tr>
						{/* Summary Header Row right under column names */}
						<tr className="border-b-2 bg-emerald-500/5 font-bold">
							<td className="sticky left-0 z-20 border-r bg-card px-3 py-1.5">
								Left to Budget
							</td>
							{MONTHS_2026.map((m) => {
								const ltb = computed.summaryByMonth[m].leftToBudget;
								return (
									<td
										key={m}
										className={cn(
											"px-2 py-1.5 text-right tabular-nums",
											ltb < 0
												? "text-red-600 dark:text-red-400"
												: "text-emerald-700 dark:text-emerald-400",
										)}
									>
										{formatAmount(ltb, state.currency, state.hideAmounts)}
									</td>
								);
							})}
							<td className="sticky right-0 z-20 border-l bg-card px-3 py-1.5 text-right tabular-nums">
								{formatAmount(
									MONTHS_2026.reduce(
										(s, m) => s + computed.summaryByMonth[m].leftToBudget,
										0,
									),
									state.currency,
									state.hideAmounts,
								)}
							</td>
						</tr>
					</thead>
					<tbody>
						{rows.map((row) => (
							<tr
								key={row.id}
								className="border-b border-border/50 hover:bg-muted/25"
							>
								<td className="sticky left-0 z-10 border-r bg-card px-3 py-1.5">
									<div className="font-medium">{row.label}</div>
									<div className="text-[10px] text-muted-foreground">
										{row.tag}
									</div>
								</td>
								{MONTHS_2026.map((m) => {
									const cell = row.series[m];
									const isPast = m < CURRENT_MONTH;
									const isCurrent = m === CURRENT_MONTH;
									const diff = cell.planned - cell.actual;
									return (
										<td
											key={m}
											className={cn(
												"px-1.5 py-1 text-right tabular-nums",
												isPast && "bg-muted/20",
												isCurrent && "bg-indigo-500/5",
											)}
										>
											{isPast ? (
												<div>
													<div>
														{formatAmount(
															cell.actual,
															state.currency,
															state.hideAmounts,
														)}
													</div>
													{showPastVariance && diff !== 0 && (
														<div
															className={cn(
																"text-[10px]",
																diff < 0
																	? "text-red-600 dark:text-red-400"
																	: "text-emerald-600 dark:text-emerald-400",
															)}
														>
															{formatSignedAmount(
																diff,
																state.currency,
																state.hideAmounts,
															)}
														</div>
													)}
												</div>
											) : (
												<div>
													<DirectInlineCellB
														amount={cell.planned}
														month={m}
														currency={state.currency}
														hideAmounts={state.hideAmounts}
														plannedByMonth={row.planned}
														globalApplyToFuture={globalApplyToFuture}
														onCommit={(val, fut) =>
															actions.setPlanned(row.target, m, val, fut)
														}
														compact
													/>
													{isCurrent && (
														<div className="text-[10px] text-muted-foreground">
															{formatAmount(
																cell.actual,
																state.currency,
																state.hideAmounts,
															)}{" "}
															act
														</div>
													)}
												</div>
											)}
										</td>
									);
								})}
								<td className="sticky right-0 z-10 border-l bg-card px-3 py-1.5 text-right font-semibold tabular-nums">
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
