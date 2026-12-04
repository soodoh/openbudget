/**
 * THROWAWAY PROTOTYPE — VARIANT A: "Split Inspector"
 * Structural archetype: OpenBudget/Monarch classic 2-column grid + sticky right Summary/Inspector rail,
 * per-cell inline Planned edit popover with "Apply to future months" checkbox + overwrite warning,
 * and full-width 12-Month Yearly Calendar with sticky bottom Monthly Summary footer.
 */
import {
	AlertTriangle,
	ArrowRightLeft,
	CalendarRange,
	ChevronDown,
	ChevronRight,
	Layers,
	LayoutGrid,
	RefreshCw,
	Search,
	SlidersHorizontal,
	Target,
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
	SheetHeader,
	SheetTitle,
	SheetTrigger,
} from "@/components/ui/sheet";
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

type Selection =
	| { kind: "category"; id: string }
	| { kind: "group"; id: string }
	| { kind: "flex_budget" }
	| null;

function InlinePlannedPopoverA({
	label,
	amount,
	month,
	currency,
	hideAmounts,
	plannedByMonth,
	onCommit,
	compact = false,
}: {
	label: string;
	amount: number;
	month: MonthKey;
	currency: string;
	hideAmounts: boolean;
	plannedByMonth: Record<MonthKey, number>;
	onCommit: (nextAmount: number, applyToFuture: boolean) => void;
	compact?: boolean;
}) {
	const [open, setOpen] = useState(false);
	const [draft, setDraft] = useState("");
	const [applyToFuture, setApplyToFuture] = useState(false);
	const [invalid, setInvalid] = useState(false);

	const overwriteMonths = getFutureOverwriteMonths(plannedByMonth, month);

	function handleOpenChange(next: boolean) {
		if (next) {
			setDraft(formatMinorForInput(amount, currency));
			setApplyToFuture(false);
			setInvalid(false);
		}
		setOpen(next);
	}

	function submit(e?: React.FormEvent) {
		e?.preventDefault();
		const parsed = evaluateMinorExpression(draft, currency);
		if (parsed === null || parsed < 0) {
			setInvalid(true);
			return;
		}
		onCommit(parsed, applyToFuture);
		setOpen(false);
	}

	return (
		<Popover open={open} onOpenChange={handleOpenChange}>
			<PopoverTrigger
				render={
					<button
						type="button"
						disabled={hideAmounts}
						onClick={(e) => e.stopPropagation()}
						className={cn(
							"rounded border border-transparent text-right font-medium tabular-nums transition-colors hover:border-border hover:bg-muted/70 focus-visible:border-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60",
							compact ? "w-full px-1.5 py-0.5 text-xs" : "w-full px-2 py-1 text-sm",
						)}
					>
						{formatAmount(amount, currency, hideAmounts)}
					</button>
				}
			/>
			<PopoverContent
				align="end"
				className="w-72 p-3"
				onClick={(e) => e.stopPropagation()}
			>
				<form onSubmit={submit} className="space-y-2.5">
					<div className="flex items-center justify-between gap-2">
						<span className="truncate text-xs font-semibold">{label}</span>
						<span className="text-[11px] text-muted-foreground">
							{MONTH_SHORT_LABELS[month]} 2026
						</span>
					</div>
					<div>
						<Input
							autoFocus
							value={draft}
							onChange={(e) => {
								setDraft(e.target.value);
								setInvalid(false);
							}}
							placeholder="Amount or math (e.g. 250+40)"
							aria-invalid={invalid}
							className="h-8 text-right tabular-nums"
						/>
						{invalid && (
							<p className="mt-1 text-[11px] text-destructive">
								Enter a valid non-negative number or math expression.
							</p>
						)}
					</div>
					<label className="flex cursor-pointer items-start gap-2 rounded-md bg-muted/50 p-2 text-xs">
						<input
							type="checkbox"
							checked={applyToFuture}
							onChange={(e) => setApplyToFuture(e.target.checked)}
							className="mt-0.5 size-3.5 rounded accent-primary"
						/>
						<span className="leading-snug">
							<span className="font-medium">Apply to future months</span>
							<span className="block text-[11px] text-muted-foreground">
								Propagates indefinitely from {MONTH_SHORT_LABELS[month]} onward
							</span>
						</span>
					</label>
					{applyToFuture && overwriteMonths.length > 0 && (
						<div className="flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
							<AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
							<span>
								Will overwrite custom amounts in{" "}
								<strong>{overwriteMonths.length}</strong> future{" "}
								{overwriteMonths.length === 1 ? "month" : "months"} (
								{overwriteMonths.map((m) => MONTH_SHORT_LABELS[m]).join(", ")}).
							</span>
						</div>
					)}
					<div className="flex justify-end gap-1.5">
						<Button
							type="button"
							variant="ghost"
							size="xs"
							onClick={() => setOpen(false)}
						>
							Cancel
						</Button>
						<Button type="submit" size="xs">
							Save
						</Button>
					</div>
				</form>
			</PopoverContent>
		</Popover>
	);
}

function RolloverPill({
	cell,
	currency,
	hideAmounts,
}: {
	cell: ComputedMonthCell;
	currency: string;
	hideAmounts: boolean;
}) {
	if (!cell.rolloverActive) return null;
	return (
		<span
			className={cn(
				"inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums",
				cell.priorRollover < 0
					? "bg-red-500/10 text-red-700 dark:text-red-300"
					: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
			)}
		>
			<RefreshCw className="size-2.5" />
			{formatSignedAmount(cell.priorRollover, currency, hideAmounts)}
		</span>
	);
}

export function ForecastVariantA({ state, computed, actions }: VariantProps) {
	const [selection, setSelection] = useState<Selection>({
		kind: "category",
		id: "cat-auto",
	});
	const [search, setSearch] = useState("");
	const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
	const [hiddenExpanded, setHiddenExpanded] = useState(false);
	const [moveDialogOpen, setMoveDialogOpen] = useState(false);
	const [annualMode, setAnnualMode] = useState<"projected" | "planned">(
		"projected",
	);
	const [showPastVariance, setShowPastVariance] = useState(false);

	const month = state.selectedMonth;
	const summary = computed.summaryByMonth[month];
	const query = search.trim().toLowerCase();

	function toggleCollapse(id: string) {
		setCollapsed((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	}

	const visibleHiddenCats = state.categories.filter((c) => {
		if (!c.isHidden) return false;
		const cell = computed.categorySeries[c.id][month];
		return cell.actual !== 0 || cell.priorRollover !== 0 || cell.planned !== 0;
	});

	const matchesSearch = (name: string) =>
		!query || name.toLowerCase().includes(query);

	const inspectorBody = (
		<InspectorPanelA
			state={state}
			computed={computed}
			actions={actions}
			selection={selection}
			onClearSelection={() => setSelection(null)}
			onOpenMoveRollover={() => setMoveDialogOpen(true)}
		/>
	);

	return (
		<div className="space-y-4">
			{/* Top Toolbar */}
			<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3">
				<div className="flex flex-wrap items-center gap-2">
					{state.horizon === "monthly" ? (
						<ForecastMonthNav
							month={month}
							onChange={actions.setSelectedMonth}
						/>
					) : (
						<div className="flex items-center gap-2 px-1">
							<CalendarRange className="size-4 text-muted-foreground" />
							<span className="text-sm font-semibold">2026 Budget Calendar</span>
						</div>
					)}

					<Separator orientation="vertical" className="hidden !h-5 sm:block" />

					{/* Horizon Toggle */}
					<div className="inline-flex rounded-lg border bg-muted/50 p-0.5 text-xs">
						<button
							type="button"
							onClick={() => actions.setHorizon("monthly")}
							className={cn(
								"rounded-md px-2.5 py-1 font-medium transition-colors",
								state.horizon === "monthly"
									? "bg-background text-foreground shadow-xs"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							Monthly
						</button>
						<button
							type="button"
							onClick={() => actions.setHorizon("yearly")}
							className={cn(
								"rounded-md px-2.5 py-1 font-medium transition-colors",
								state.horizon === "yearly"
									? "bg-background text-foreground shadow-xs"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							Yearly (12-Mo)
						</button>
					</div>

					{/* Forecast Layout Switcher */}
					<div className="inline-flex rounded-lg border bg-muted/50 p-0.5 text-xs">
						<button
							type="button"
							onClick={() => actions.setLayout("flex")}
							className={cn(
								"inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors",
								state.layout === "flex"
									? "bg-background text-foreground shadow-xs"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							<Layers className="size-3" />
							Flex Layout
						</button>
						<button
							type="button"
							onClick={() => actions.setLayout("category")}
							className={cn(
								"inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors",
								state.layout === "category"
									? "bg-background text-foreground shadow-xs"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							<LayoutGrid className="size-3" />
							Category Layout
						</button>
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<div className="relative">
						<Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
						<Input
							value={search}
							onChange={(e) => setSearch(e.target.value)}
							placeholder="Filter categories…"
							className="h-8 w-40 pl-8 text-xs sm:w-48"
						/>
					</div>
					<QuickFillPopover
						month={month}
						onApply={actions.applyQuickFill}
					/>
					<Button
						variant="outline"
						size="sm"
						onClick={() => setMoveDialogOpen(true)}
						className="gap-1.5"
					>
						<ArrowRightLeft className="size-3.5" />
						<span className="hidden sm:inline">Move Rollover</span>
					</Button>
					{state.horizon === "monthly" && (
						<Sheet>
							<SheetTrigger
								render={
									<Button
										variant="outline"
										size="sm"
										className="gap-1.5 lg:hidden"
									>
										<SlidersHorizontal className="size-3.5" />
										Summary
									</Button>
								}
							/>
							<SheetContent side="bottom" className="max-h-[85dvh] overflow-auto p-4">
								<SheetHeader className="mb-3">
									<SheetTitle>Summary & Inspector</SheetTitle>
								</SheetHeader>
								{inspectorBody}
							</SheetContent>
						</Sheet>
					)}
				</div>
			</div>

			{state.lastActionNote && (
				<div className="flex items-center justify-between rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-1.5 text-xs text-indigo-900 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-200">
					<span>{state.lastActionNote}</span>
				</div>
			)}

			{summary.uncategorizedOutflow > 0 && state.horizon === "monthly" && (
				<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
					<div className="flex items-center gap-2">
						<AlertTriangle className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
						<span>
							<strong>
								{formatAmount(
									summary.uncategorizedOutflow,
									state.currency,
									state.hideAmounts,
								)}
							</strong>{" "}
							in uncategorized spending in {MONTH_SHORT_LABELS[month]} — counted
							in Actual Expenses & Actual Cash Flow.
						</span>
					</div>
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
				<YearlyCalendarA
					state={state}
					computed={computed}
					actions={actions}
					annualMode={annualMode}
					onAnnualModeChange={setAnnualMode}
					showPastVariance={showPastVariance}
					onTogglePastVariance={() => setShowPastVariance((v) => !v)}
					search={query}
				/>
			) : (
				/* Classic 2-column Split: Grid + Sticky Right Inspector Rail */
				<div className="flex items-start gap-5">
					<div className="min-w-0 flex-1 space-y-4">
						<div className="overflow-hidden rounded-xl border bg-card">
							{/* Grid Column Header */}
							<div className="grid grid-cols-[minmax(160px,1fr)_repeat(3,minmax(88px,118px))] gap-2 border-b bg-muted/40 px-3 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
								<span>Category</span>
								<span className="text-right">Planned</span>
								<span className="text-right">Actual</span>
								<span className="text-right">Remaining</span>
							</div>

							{/* Income Section */}
							<IncomeSectionA
								state={state}
								computed={computed}
								actions={actions}
								month={month}
								selection={selection}
								onSelect={setSelection}
								collapsed={collapsed.has("grp-income")}
								onToggleCollapse={() => toggleCollapse("grp-income")}
								matchesSearch={matchesSearch}
							/>

							{/* Expenses: Flex Layout vs Category Layout */}
							{state.layout === "flex" ? (
								<FlexLayoutRowsA
									state={state}
									computed={computed}
									actions={actions}
									month={month}
									selection={selection}
									onSelect={setSelection}
									collapsed={collapsed}
									onToggleCollapse={toggleCollapse}
									matchesSearch={matchesSearch}
								/>
							) : (
								<CategoryLayoutRowsA
									state={state}
									computed={computed}
									actions={actions}
									month={month}
									selection={selection}
									onSelect={setSelection}
									collapsed={collapsed}
									onToggleCollapse={toggleCollapse}
									matchesSearch={matchesSearch}
								/>
							)}

							{/* Planned Goals Slot */}
							<div className="border-t bg-muted/20">
								<div className="grid grid-cols-[minmax(160px,1fr)_repeat(3,minmax(88px,118px))] items-center gap-2 px-3 py-2 text-xs font-semibold">
									<span className="flex items-center gap-1.5">
										<Target className="size-3.5 text-emerald-600 dark:text-emerald-400" />
										Planned Goals
										<Badge variant="outline" className="text-[10px]">
											Account-backed
										</Badge>
									</span>
									<span className="text-right tabular-nums">
										{formatAmount(
											summary.plannedGoals,
											state.currency,
											state.hideAmounts,
										)}
									</span>
									<span className="text-right tabular-nums text-muted-foreground">
										{formatAmount(
											summary.actualGoals,
											state.currency,
											state.hideAmounts,
										)}
									</span>
									<span className="text-right tabular-nums text-muted-foreground">
										{formatAmount(
											summary.plannedGoals - summary.actualGoals,
											state.currency,
											state.hideAmounts,
										)}
									</span>
								</div>
								{state.goals.map((goal) => {
									const p = goal.plannedByMonth[month] ?? 0;
									const a = goal.actualContributionByMonth[month] ?? 0;
									return (
										<div
											key={goal.id}
											className="grid grid-cols-[minmax(160px,1fr)_repeat(3,minmax(88px,118px))] items-center gap-2 border-t border-border/50 px-3 py-2 text-sm"
										>
											<div className="pl-5">
												<div className="flex items-center gap-2">
													<span>{goal.name}</span>
													<Badge variant="secondary" className="text-[10px]">
														{goal.type === "save_up" ? "Save Up" : "Pay Down"}
													</Badge>
												</div>
											</div>
											<span className="text-right text-sm tabular-nums text-muted-foreground">
												{formatAmount(p, state.currency, state.hideAmounts)}
											</span>
											<span className="text-right text-sm tabular-nums text-muted-foreground">
												{formatAmount(a, state.currency, state.hideAmounts)}
											</span>
											<span className="text-right text-sm tabular-nums text-muted-foreground">
												{formatAmount(p - a, state.currency, state.hideAmounts)}
											</span>
										</div>
									);
								})}
							</div>

							{/* Collapsible Hidden Categories Footer (only active hidden cats) */}
							{visibleHiddenCats.length > 0 && (
								<div className="border-t">
									<button
										type="button"
										onClick={() => setHiddenExpanded((v) => !v)}
										className="flex w-full items-center justify-between bg-muted/30 px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-muted/60"
									>
										<span className="flex items-center gap-1.5">
											{hiddenExpanded ? (
												<ChevronDown className="size-3.5" />
											) : (
												<ChevronRight className="size-3.5" />
											)}
											Hidden Categories with Activity / Rollover (
											{visibleHiddenCats.length})
										</span>
										<span className="tabular-nums">Included in totals</span>
									</button>
									{hiddenExpanded &&
										visibleHiddenCats.map((cat) => {
											const cell = computed.categorySeries[cat.id][month];
											const isSel =
												selection?.kind === "category" &&
												selection.id === cat.id;
											return (
												<div
													key={cat.id}
													onClick={() =>
														setSelection({ kind: "category", id: cat.id })
													}
													className={cn(
														"grid cursor-pointer grid-cols-[minmax(160px,1fr)_repeat(3,minmax(88px,118px))] items-center gap-2 border-t border-border/50 px-3 py-2 text-sm opacity-80 hover:bg-muted/40",
														isSel && "bg-accent",
													)}
												>
													<div className="flex items-center gap-2 pl-5">
														<span className="truncate italic">{cat.name}</span>
														<RolloverPill
															cell={cell}
															currency={state.currency}
															hideAmounts={state.hideAmounts}
														/>
													</div>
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
													<span
														className={cn(
															"text-right font-medium tabular-nums",
															cell.remaining < 0 &&
																"text-red-600 dark:text-red-400",
														)}
													>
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
					</div>

					{/* Sticky Right Summary & Inspector Rail */}
					<aside className="sticky top-4 hidden w-80 shrink-0 lg:block">
						{inspectorBody}
					</aside>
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

function IncomeSectionA({
	state,
	computed,
	actions,
	month,
	selection,
	onSelect,
	collapsed,
	onToggleCollapse,
	matchesSearch,
}: {
	state: ForecastState;
	computed: ComputedForecastView;
	actions: ForecastActions;
	month: MonthKey;
	selection: Selection;
	onSelect: (sel: Selection) => void;
	collapsed: boolean;
	onToggleCollapse: () => void;
	matchesSearch: (name: string) => boolean;
}) {
	const incomeGroup = state.groups.find((g) => g.kind === "income");
	if (!incomeGroup) return null;
	const gCell = computed.groupSeries[incomeGroup.id][month];
	const cats = state.categories.filter(
		(c) => c.groupId === incomeGroup.id && !c.isHidden && matchesSearch(c.name),
	);

	return (
		<div>
			<div className="grid grid-cols-[minmax(160px,1fr)_repeat(3,minmax(88px,118px))] items-center gap-2 border-b bg-emerald-500/5 px-3 py-2 text-xs font-semibold">
				<button
					type="button"
					onClick={onToggleCollapse}
					className="flex items-center gap-1.5 text-left"
				>
					{collapsed ? (
						<ChevronRight className="size-3.5" />
					) : (
						<ChevronDown className="size-3.5" />
					)}
					<span className="text-emerald-800 dark:text-emerald-300">Income</span>
				</button>
				<span className="text-right tabular-nums">
					{formatAmount(gCell.planned, state.currency, state.hideAmounts)}
				</span>
				<span className="text-right tabular-nums">
					{formatAmount(gCell.actual, state.currency, state.hideAmounts)}
				</span>
				<span className="text-right tabular-nums text-muted-foreground">
					{formatSignedAmount(gCell.remaining, state.currency, state.hideAmounts)}
				</span>
			</div>
			{!collapsed &&
				cats.map((cat) => {
					const cell = computed.categorySeries[cat.id][month];
					const isSel =
						selection?.kind === "category" && selection.id === cat.id;
					return (
						<div
							key={cat.id}
							onClick={() => onSelect({ kind: "category", id: cat.id })}
							className={cn(
								"grid cursor-pointer grid-cols-[minmax(160px,1fr)_repeat(3,minmax(88px,118px))] items-center gap-2 border-b border-border/50 px-3 py-2 text-sm transition-colors hover:bg-muted/40",
								isSel && "bg-accent",
							)}
						>
							<div className="space-y-1 pl-5">
								<span className="font-medium">{cat.name}</span>
								<RolloverProgressBar
									cell={cell}
									currency={state.currency}
									hideAmounts={state.hideAmounts}
									kind="income"
									showPacingTick={false}
								/>
							</div>
							<InlinePlannedPopoverA
								label={cat.name}
								amount={cell.planned}
								month={month}
								currency={state.currency}
								hideAmounts={state.hideAmounts}
								plannedByMonth={cat.plannedByMonth}
								onCommit={(val, future) =>
									actions.setPlanned(
										{ kind: "category", id: cat.id },
										month,
										val,
										future,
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
		</div>
	);
}

function FlexLayoutRowsA({
	state,
	computed,
	actions,
	month,
	selection,
	onSelect,
	collapsed,
	onToggleCollapse,
	matchesSearch,
}: {
	state: ForecastState;
	computed: ComputedForecastView;
	actions: ForecastActions;
	month: MonthKey;
	selection: Selection;
	onSelect: (sel: Selection) => void;
	collapsed: Set<string>;
	onToggleCollapse: (id: string) => void;
	matchesSearch: (name: string) => boolean;
}) {
	const summary = computed.summaryByMonth[month];
	const flexCell = computed.flexBudgetSeries[month];

	function renderBucketItems(bucket: "fixed" | "non_monthly") {
		const byGroupItems = state.groups.filter(
			(g) =>
				g.kind === "expense" &&
				g.budgetingMode === "by_group" &&
				g.groupFlexBucket === bucket &&
				matchesSearch(g.name),
		);
		const catItems = state.categories.filter((c) => {
			if (c.kind !== "expense" || c.isHidden || c.flexBucket !== bucket) {
				return false;
			}
			const g = state.groups.find((grp) => grp.id === c.groupId);
			if (g?.budgetingMode === "by_group") return false;
			return matchesSearch(c.name);
		});

		return (
			<>
				{byGroupItems.map((group) => (
					<ByGroupRowA
						key={group.id}
						group={group}
						state={state}
						computed={computed}
						actions={actions}
						month={month}
						isSelected={
							selection?.kind === "group" && selection.id === group.id
						}
						onSelect={() => onSelect({ kind: "group", id: group.id })}
						expanded={!collapsed.has(`bygrp-${group.id}`)}
						onToggleExpand={() => onToggleCollapse(`bygrp-${group.id}`)}
					/>
				))}
				{catItems.map((cat) => (
					<ExpenseCategoryRowA
						key={cat.id}
						cat={cat}
						cell={computed.categorySeries[cat.id][month]}
						currency={state.currency}
						hideAmounts={state.hideAmounts}
						month={month}
						isSelected={
							selection?.kind === "category" && selection.id === cat.id
						}
						onSelect={() => onSelect({ kind: "category", id: cat.id })}
						onCommit={(val, future) =>
							actions.setPlanned(
								{ kind: "category", id: cat.id },
								month,
								val,
								future,
							)
						}
					/>
				))}
			</>
		);
	}

	// Un-capped Flex categories & By-Group groups inside Flex bucket
	const flexGroups = state.groups.filter(
		(g) =>
			g.kind === "expense" &&
			g.budgetingMode === "by_group" &&
			g.groupFlexBucket === "flex" &&
			matchesSearch(g.name),
	);
	const flexCats = state.categories.filter((c) => {
		if (c.kind !== "expense" || c.isHidden || c.flexBucket !== "flex") {
			return false;
		}
		const g = state.groups.find((grp) => grp.id === c.groupId);
		if (g?.budgetingMode === "by_group") return false;
		return matchesSearch(c.name);
	});

	return (
		<>
			{(["fixed", "non_monthly"] as const).map((bucket) => {
				const bSum = summary.buckets[bucket];
				const isCol = collapsed.has(`bucket-${bucket}`);
				return (
					<div key={bucket}>
						<div className="grid grid-cols-[minmax(160px,1fr)_repeat(3,minmax(88px,118px))] items-center gap-2 border-b bg-muted/35 px-3 py-2 text-xs font-semibold">
							<button
								type="button"
								onClick={() => onToggleCollapse(`bucket-${bucket}`)}
								className="flex items-center gap-1.5 text-left"
							>
								{isCol ? (
									<ChevronRight className="size-3.5" />
								) : (
									<ChevronDown className="size-3.5" />
								)}
								<span>{FLEX_BUCKET_LABELS[bucket]}</span>
								{bucket === "non_monthly" && (
									<Badge
										variant="secondary"
										className="bg-indigo-500/10 text-[10px] text-indigo-700 dark:text-indigo-300"
									>
										Rollover default
									</Badge>
								)}
							</button>
							<span className="text-right tabular-nums">
								{formatAmount(bSum.planned, state.currency, state.hideAmounts)}
							</span>
							<span className="text-right tabular-nums">
								{formatAmount(bSum.actual, state.currency, state.hideAmounts)}
							</span>
							<span
								className={cn(
									"text-right tabular-nums",
									bSum.remaining < 0 && "text-red-600 dark:text-red-400",
								)}
							>
								{formatAmount(bSum.remaining, state.currency, state.hideAmounts)}
							</span>
						</div>
						{!isCol && renderBucketItems(bucket)}
					</div>
				);
			})}

			{/* Flex Bucket (Lump-Sum Flex Budget + Un-capped Categories) */}
			<div>
				<div
					onClick={() => onSelect({ kind: "flex_budget" })}
					className={cn(
						"grid cursor-pointer grid-cols-[minmax(160px,1fr)_repeat(3,minmax(88px,118px))] items-center gap-2 border-b bg-sky-500/8 px-3 py-2.5 text-sm font-semibold transition-colors hover:bg-sky-500/12",
						selection?.kind === "flex_budget" && "ring-1 ring-inset ring-sky-500/60",
					)}
				>
					<div className="space-y-1">
						<div className="flex items-center gap-1.5">
							<button
								type="button"
								onClick={(e) => {
									e.stopPropagation();
									onToggleCollapse("bucket-flex");
								}}
							>
								{collapsed.has("bucket-flex") ? (
									<ChevronRight className="size-3.5" />
								) : (
									<ChevronDown className="size-3.5" />
								)}
							</button>
							<span>Flex Budget</span>
							<Badge variant="secondary" className="text-[10px]">
								Lump Sum
							</Badge>
							<RolloverPill
								cell={flexCell}
								currency={state.currency}
								hideAmounts={state.hideAmounts}
							/>
						</div>
						<div className="pl-5">
							<RolloverProgressBar
								cell={flexCell}
								currency={state.currency}
								hideAmounts={state.hideAmounts}
								heightClass="h-2"
							/>
						</div>
					</div>
					<InlinePlannedPopoverA
						label="Flex Budget (Lump Sum)"
						amount={flexCell.planned}
						month={month}
						currency={state.currency}
						hideAmounts={state.hideAmounts}
						plannedByMonth={state.flexBudget.plannedByMonth}
						onCommit={(val, future) =>
							actions.setPlanned({ kind: "flex_budget" }, month, val, future)
						}
					/>
					<span className="text-right tabular-nums">
						{formatAmount(flexCell.actual, state.currency, state.hideAmounts)}
					</span>
					<span
						className={cn(
							"text-right tabular-nums",
							flexCell.remaining < 0
								? "text-red-600 dark:text-red-400"
								: "text-emerald-700 dark:text-emerald-400",
						)}
					>
						{formatAmount(flexCell.remaining, state.currency, state.hideAmounts)}
					</span>
				</div>

				{!collapsed.has("bucket-flex") && (
					<>
						{flexGroups.map((group) => {
							const gCell = computed.groupSeries[group.id][month];
							return (
								<div
									key={group.id}
									onClick={() => onSelect({ kind: "group", id: group.id })}
									className="grid cursor-pointer grid-cols-[minmax(160px,1fr)_repeat(3,minmax(88px,118px))] items-center gap-2 border-b border-border/50 px-3 py-2 text-sm hover:bg-muted/40"
								>
									<div className="flex items-center gap-1.5 pl-5">
										<span>{group.name}</span>
										<Badge variant="outline" className="text-[10px]">
											By Group · In Flex
										</Badge>
									</div>
									<span className="text-right text-xs text-muted-foreground">
										—
									</span>
									<span className="text-right tabular-nums">
										{formatAmount(
											gCell.actual,
											state.currency,
											state.hideAmounts,
										)}
									</span>
									<span className="text-right text-xs text-muted-foreground">
										Shared pool
									</span>
								</div>
							);
						})}
						{flexCats.map((cat) => {
							const cell = computed.categorySeries[cat.id][month];
							const isSel =
								selection?.kind === "category" && selection.id === cat.id;
							return (
								<div
									key={cat.id}
									onClick={() => onSelect({ kind: "category", id: cat.id })}
									className={cn(
										"grid cursor-pointer grid-cols-[minmax(160px,1fr)_repeat(3,minmax(88px,118px))] items-center gap-2 border-b border-border/50 px-3 py-2 text-sm hover:bg-muted/40",
										isSel && "bg-accent",
									)}
								>
									<div className="flex items-center gap-2 pl-5">
										<span className="truncate">{cat.name}</span>
										{cat.plannedByMonth[month] === 0 && cell.actual > 0 && (
											<Badge
												variant="outline"
												className="border-amber-300 text-[10px] text-amber-700 dark:border-amber-800 dark:text-amber-300"
											>
												$0 category plan
											</Badge>
										)}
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
									<span className="text-right text-xs tabular-nums text-muted-foreground">
										{flexCell.actual > 0
											? `${Math.round((cell.actual / flexCell.actual) * 100)}% of Flex`
											: "—"}
									</span>
								</div>
							);
						})}
					</>
				)}
			</div>
		</>
	);
}

function CategoryLayoutRowsA({
	state,
	computed,
	actions,
	month,
	selection,
	onSelect,
	collapsed,
	onToggleCollapse,
	matchesSearch,
}: {
	state: ForecastState;
	computed: ComputedForecastView;
	actions: ForecastActions;
	month: MonthKey;
	selection: Selection;
	onSelect: (sel: Selection) => void;
	collapsed: Set<string>;
	onToggleCollapse: (id: string) => void;
	matchesSearch: (name: string) => boolean;
}) {
	const expenseGroups = state.groups.filter((g) => g.kind === "expense");

	return (
		<>
			{expenseGroups.map((group) => {
				if (group.budgetingMode === "by_group") {
					if (!matchesSearch(group.name)) return null;
					return (
						<ByGroupRowA
							key={group.id}
							group={group}
							state={state}
							computed={computed}
							actions={actions}
							month={month}
							isSelected={
								selection?.kind === "group" && selection.id === group.id
							}
							onSelect={() => onSelect({ kind: "group", id: group.id })}
							expanded={!collapsed.has(`catgrp-${group.id}`)}
							onToggleExpand={() => onToggleCollapse(`catgrp-${group.id}`)}
							showHeaderStyle
						/>
					);
				}

				const gCell = computed.groupSeries[group.id][month];
				const cats = state.categories.filter(
					(c) =>
						c.groupId === group.id && !c.isHidden && matchesSearch(c.name),
				);
				const isCol = collapsed.has(`catgrp-${group.id}`);

				return (
					<div key={group.id}>
						<div className="grid grid-cols-[minmax(160px,1fr)_repeat(3,minmax(88px,118px))] items-center gap-2 border-b bg-muted/35 px-3 py-2 text-xs font-semibold">
							<div className="flex items-center gap-2">
								<button
									type="button"
									onClick={() => onToggleCollapse(`catgrp-${group.id}`)}
									className="flex items-center gap-1.5 text-left"
								>
									{isCol ? (
										<ChevronRight className="size-3.5" />
									) : (
										<ChevronDown className="size-3.5" />
									)}
									<span>{group.name}</span>
								</button>
								<button
									type="button"
									onClick={() => actions.toggleGroupBudgetingMode(group.id)}
									title="Switch this group to Group-Level Budgeting (By Group)"
									className="rounded border px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground hover:bg-background hover:text-foreground"
								>
									By Category
								</button>
							</div>
							<span className="text-right tabular-nums">
								{formatAmount(gCell.planned, state.currency, state.hideAmounts)}
							</span>
							<span className="text-right tabular-nums">
								{formatAmount(gCell.actual, state.currency, state.hideAmounts)}
							</span>
							<span
								className={cn(
									"text-right tabular-nums",
									gCell.remaining < 0 && "text-red-600 dark:text-red-400",
								)}
							>
								{formatAmount(
									gCell.remaining,
									state.currency,
									state.hideAmounts,
								)}
							</span>
						</div>
						{!isCol &&
							cats.map((cat) => (
								<ExpenseCategoryRowA
									key={cat.id}
									cat={cat}
									cell={computed.categorySeries[cat.id][month]}
									currency={state.currency}
									hideAmounts={state.hideAmounts}
									month={month}
									isSelected={
										selection?.kind === "category" && selection.id === cat.id
									}
									onSelect={() => onSelect({ kind: "category", id: cat.id })}
									onCommit={(val, future) =>
										actions.setPlanned(
											{ kind: "category", id: cat.id },
											month,
											val,
											future,
										)
									}
									showBucketBadge
								/>
							))}
					</div>
				);
			})}
		</>
	);
}

function ByGroupRowA({
	group,
	state,
	computed,
	actions,
	month,
	isSelected,
	onSelect,
	expanded,
	onToggleExpand,
	showHeaderStyle = false,
}: {
	group: ForecastCategoryGroup;
	state: ForecastState;
	computed: ComputedForecastView;
	actions: ForecastActions;
	month: MonthKey;
	isSelected: boolean;
	onSelect: () => void;
	expanded: boolean;
	onToggleExpand: () => void;
	showHeaderStyle?: boolean;
}) {
	const gCell = computed.groupSeries[group.id][month];
	const children = state.categories.filter(
		(c) => c.groupId === group.id && !c.isHidden,
	);

	return (
		<div className="border-b border-border/50">
			<div
				onClick={onSelect}
				className={cn(
					"grid cursor-pointer grid-cols-[minmax(160px,1fr)_repeat(3,minmax(88px,118px))] items-center gap-2 px-3 py-2 text-sm transition-colors hover:bg-muted/40",
					showHeaderStyle && "bg-muted/35 font-medium",
					isSelected && "bg-accent",
				)}
			>
				<div className={cn("space-y-1", !showHeaderStyle && "pl-2")}>
					<div className="flex flex-wrap items-center gap-1.5">
						<button
							type="button"
							onClick={(e) => {
								e.stopPropagation();
								onToggleExpand();
							}}
							className="text-muted-foreground hover:text-foreground"
						>
							{expanded ? (
								<ChevronDown className="size-3.5" />
							) : (
								<ChevronRight className="size-3.5" />
							)}
						</button>
						<span className="font-medium">{group.name}</span>
						<button
							type="button"
							onClick={(e) => {
								e.stopPropagation();
								actions.toggleGroupBudgetingMode(group.id);
							}}
							title="Click to switch back to By Category (restores child settings losslessly)"
							className="rounded-full bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 hover:bg-violet-500/25 dark:text-violet-300"
						>
							By Group
						</button>
						<RolloverPill
							cell={gCell}
							currency={state.currency}
							hideAmounts={state.hideAmounts}
						/>
					</div>
					<div className="pl-5">
						<RolloverProgressBar
							cell={gCell}
							currency={state.currency}
							hideAmounts={state.hideAmounts}
							isFixed={group.groupFlexBucket === "fixed"}
						/>
					</div>
				</div>
				<InlinePlannedPopoverA
					label={`${group.name} (By Group)`}
					amount={gCell.planned}
					month={month}
					currency={state.currency}
					hideAmounts={state.hideAmounts}
					plannedByMonth={group.groupPlannedByMonth}
					onCommit={(val, future) =>
						actions.setPlanned({ kind: "group", id: group.id }, month, val, future)
					}
				/>
				<span className="text-right tabular-nums">
					{formatAmount(gCell.actual, state.currency, state.hideAmounts)}
				</span>
				<span
					className={cn(
						"text-right font-medium tabular-nums",
						gCell.remaining < 0
							? "text-red-600 dark:text-red-400"
							: "text-emerald-700 dark:text-emerald-400",
					)}
				>
					{formatAmount(gCell.remaining, state.currency, state.hideAmounts)}
				</span>
			</div>
			{expanded &&
				children.map((child) => {
					const cCell = computed.categorySeries[child.id][month];
					return (
						<div
							key={child.id}
							className="grid grid-cols-[minmax(160px,1fr)_repeat(3,minmax(88px,118px))] items-center gap-2 border-t border-dashed border-border/50 bg-muted/15 px-3 py-1.5 text-xs text-muted-foreground"
						>
							<span className="truncate pl-9">{child.name}</span>
							<span className="text-right">—</span>
							<span className="text-right tabular-nums text-foreground/80">
								{formatAmount(cCell.actual, state.currency, state.hideAmounts)}
							</span>
							<span className="text-right text-[11px]">Rolled up</span>
						</div>
					);
				})}
		</div>
	);
}

function ExpenseCategoryRowA({
	cat,
	cell,
	currency,
	hideAmounts,
	month,
	isSelected,
	onSelect,
	onCommit,
	showBucketBadge = false,
}: {
	cat: ForecastCategory;
	cell: ComputedMonthCell;
	currency: string;
	hideAmounts: boolean;
	month: MonthKey;
	isSelected: boolean;
	onSelect: () => void;
	onCommit: (nextAmount: number, applyToFuture: boolean) => void;
	showBucketBadge?: boolean;
}) {
	return (
		<div
			onClick={onSelect}
			className={cn(
				"grid cursor-pointer grid-cols-[minmax(160px,1fr)_repeat(3,minmax(88px,118px))] items-center gap-2 border-b border-border/50 px-3 py-2 text-sm transition-colors hover:bg-muted/40",
				isSelected && "bg-accent",
			)}
		>
			<div className="min-w-0 space-y-1 pl-5">
				<div className="flex flex-wrap items-center gap-1.5">
					<span className="truncate font-medium">{cat.name}</span>
					{showBucketBadge && (
						<Badge variant="outline" className="h-4 px-1.5 text-[10px]">
							{FLEX_BUCKET_LABELS[cat.flexBucket]}
						</Badge>
					)}
					{cell.planned === 0 && cell.actual > 0 && (
						<Badge
							variant="outline"
							className="h-4 border-amber-300 px-1.5 text-[10px] text-amber-700 dark:border-amber-800 dark:text-amber-300"
						>
							Unplanned
						</Badge>
					)}
					<RolloverPill
						cell={cell}
						currency={currency}
						hideAmounts={hideAmounts}
					/>
				</div>
				<RolloverProgressBar
					cell={cell}
					currency={currency}
					hideAmounts={hideAmounts}
					isFixed={cat.flexBucket === "fixed"}
				/>
			</div>
			<InlinePlannedPopoverA
				label={cat.name}
				amount={cell.planned}
				month={month}
				currency={currency}
				hideAmounts={hideAmounts}
				plannedByMonth={cat.plannedByMonth}
				onCommit={onCommit}
			/>
			<span className="text-right tabular-nums text-muted-foreground">
				{formatAmount(cell.actual, currency, hideAmounts)}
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
				{formatAmount(cell.remaining, currency, hideAmounts)}
			</span>
		</div>
	);
}

function InspectorPanelA({
	state,
	computed,
	actions,
	selection,
	onClearSelection,
	onOpenMoveRollover,
}: {
	state: ForecastState;
	computed: ComputedForecastView;
	actions: ForecastActions;
	selection: Selection;
	onClearSelection: () => void;
	onOpenMoveRollover: () => void;
}) {
	const month = state.selectedMonth;
	const summary = computed.summaryByMonth[month];

	const selectedCategory =
		selection?.kind === "category"
			? state.categories.find((c) => c.id === selection.id)
			: undefined;
	const selectedGroup =
		selection?.kind === "group"
			? state.groups.find((g) => g.id === selection.id)
			: undefined;
	const isFlexBudget = selection?.kind === "flex_budget";

	return (
		<div className="space-y-4">
			{/* Forecast Summary Card */}
			<div className="rounded-xl border bg-card p-4">
				<div className="flex items-center justify-between">
					<h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
						{MONTH_SHORT_LABELS[month]} Summary
					</h3>
					<Badge variant="outline" className="text-[10px]">
						{state.layout === "flex" ? "Flex Layout" : "Category Layout"}
					</Badge>
				</div>

				<div
					className={cn(
						"mt-3 rounded-lg border px-3 py-2.5",
						summary.leftToBudget < 0
							? "border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200"
							: summary.leftToBudget > 0
								? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200"
								: "bg-muted/50",
					)}
				>
					<div className="text-[11px] font-medium uppercase tracking-wide opacity-80">
						Left to Budget
					</div>
					<div className="text-2xl font-bold tabular-nums">
						{formatAmount(
							summary.leftToBudget,
							state.currency,
							state.hideAmounts,
						)}
					</div>
				</div>

				<dl className="mt-3 space-y-1.5 text-xs">
					<div className="flex justify-between">
						<dt className="text-muted-foreground">Expected Income</dt>
						<dd className="font-medium tabular-nums">
							{formatAmount(
								summary.expectedIncome,
								state.currency,
								state.hideAmounts,
							)}
						</dd>
					</div>
					<div className="flex justify-between">
						<dt className="text-muted-foreground">− Planned Expenses</dt>
						<dd className="font-medium tabular-nums">
							{formatAmount(
								summary.plannedExpenses,
								state.currency,
								state.hideAmounts,
							)}
						</dd>
					</div>
					<div className="flex justify-between">
						<dt className="text-muted-foreground">− Planned Goals</dt>
						<dd className="font-medium tabular-nums">
							{formatAmount(
								summary.plannedGoals,
								state.currency,
								state.hideAmounts,
							)}
						</dd>
					</div>
					<Separator className="my-2" />
					<div className="flex justify-between">
						<dt className="text-muted-foreground">Actual Cash Flow</dt>
						<dd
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
						</dd>
					</div>
				</dl>
			</div>

			{/* Flex Summary Gauges Card (in Flex Layout) */}
			{state.layout === "flex" && (
				<div className="rounded-xl border bg-card p-4">
					<h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
						Flex Bucket Gauges
					</h3>
					<div className="mt-3 space-y-3">
						{(["fixed", "non_monthly", "flex"] as const).map((bucket) => {
							const b = summary.buckets[bucket];
							const pseudoCell: ComputedMonthCell = {
								month,
								planned: b.planned,
								actual: b.actual,
								priorRollover: b.priorRollover,
								rolloverActive: b.priorRollover !== 0,
								remaining: b.remaining,
								endCarry: b.remaining,
							};
							return (
								<div key={bucket} className="space-y-1">
									<div className="flex items-center justify-between text-xs">
										<span className="font-medium">
											{FLEX_BUCKET_LABELS[bucket]}
										</span>
										<span className="tabular-nums text-muted-foreground">
											{formatAmount(b.actual, state.currency, state.hideAmounts)}{" "}
											/{" "}
											{formatAmount(b.planned, state.currency, state.hideAmounts)}
										</span>
									</div>
									<RolloverProgressBar
										cell={pseudoCell}
										currency={state.currency}
										hideAmounts={state.hideAmounts}
										isFixed={bucket === "fixed"}
										heightClass="h-2"
									/>
								</div>
							);
						})}
					</div>
				</div>
			)}

			{/* Contextual Selection Inspector */}
			{(selectedCategory || selectedGroup || isFlexBudget) && (
				<div className="rounded-xl border bg-card p-4 text-xs">
					<div className="flex items-start justify-between gap-2">
						<div>
							<h3 className="text-sm font-semibold">
								{selectedCategory?.name ??
									selectedGroup?.name ??
									"Flex Budget (Lump Sum)"}
							</h3>
							<p className="text-[11px] text-muted-foreground">
								{selectedCategory
									? `${selectedCategory.kind === "income" ? "Income" : FLEX_BUCKET_LABELS[selectedCategory.flexBucket]} Category`
									: selectedGroup
										? `By Group · ${FLEX_BUCKET_LABELS[selectedGroup.groupFlexBucket]}`
										: "Shared discretionary cap in Flex Layout"}
							</p>
						</div>
						<Button variant="ghost" size="xs" onClick={onClearSelection}>
							Close
						</Button>
					</div>

					<Separator className="my-3" />

					{/* Selected Rollover & Bucket Controls */}
					{(() => {
						const target: PlannedTarget = selectedCategory
							? { kind: "category", id: selectedCategory.id }
							: selectedGroup
								? { kind: "group", id: selectedGroup.id }
								: { kind: "flex_budget" };
						const cell = selectedCategory
							? computed.categorySeries[selectedCategory.id][month]
							: selectedGroup
								? computed.groupSeries[selectedGroup.id][month]
								: computed.flexBudgetSeries[month];
						const isExpense =
							!selectedCategory || selectedCategory.kind === "expense";

						return (
							<div className="space-y-3">
								{/* Breakdown */}
								<dl className="space-y-1 rounded-lg bg-muted/40 p-2.5 tabular-nums">
									{isExpense && (
										<div className="flex justify-between">
											<dt className="text-muted-foreground">Prior Rollover</dt>
											<dd
												className={cn(
													"font-medium",
													cell.priorRollover < 0 && "text-red-600",
													cell.priorRollover > 0 && "text-indigo-600",
												)}
											>
												{cell.rolloverActive
													? formatSignedAmount(
															cell.priorRollover,
															state.currency,
															state.hideAmounts,
														)
													: "Off"}
											</dd>
										</div>
									)}
									<div className="flex justify-between">
										<dt className="text-muted-foreground">Planned</dt>
										<dd className="font-medium">
											{formatAmount(
												cell.planned,
												state.currency,
												state.hideAmounts,
											)}
										</dd>
									</div>
									<div className="flex justify-between">
										<dt className="text-muted-foreground">Actual</dt>
										<dd className="font-medium">
											{formatAmount(
												cell.actual,
												state.currency,
												state.hideAmounts,
											)}
										</dd>
									</div>
									<Separator className="my-1" />
									<div className="flex justify-between font-semibold">
										<dt>Remaining</dt>
										<dd
											className={cn(
												cell.remaining < 0 && "text-red-600 dark:text-red-400",
											)}
										>
											{formatAmount(
												cell.remaining,
												state.currency,
												state.hideAmounts,
											)}
										</dd>
									</div>
								</dl>

								{/* Flex Bucket Selector */}
								{(selectedCategory?.kind === "expense" || selectedGroup) && (
									<div className="space-y-1.5">
										<div className="font-medium text-muted-foreground">
											Flex Bucket
										</div>
										<div className="grid grid-cols-3 gap-1">
											{(["fixed", "non_monthly", "flex"] as FlexBucket[]).map(
												(bucket) => {
													const active = selectedCategory
														? selectedCategory.flexBucket === bucket
														: selectedGroup?.groupFlexBucket === bucket;
													return (
														<button
															key={bucket}
															type="button"
															onClick={() =>
																actions.setFlexBucket(
																	selectedCategory
																		? {
																				kind: "category",
																				id: selectedCategory.id,
																			}
																		: {
																				kind: "group",
																				id: selectedGroup!.id,
																			},
																	bucket,
																)
															}
															className={cn(
																"rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
																active
																	? "border-primary bg-primary text-primary-foreground"
																	: "hover:bg-muted",
															)}
														>
															{FLEX_BUCKET_LABELS[bucket]}
														</button>
													);
												},
											)}
										</div>
									</div>
								)}

								{/* Rollover Controls */}
								{isExpense && (
									<div className="space-y-2 rounded-lg border p-2.5">
										<div className="flex items-center justify-between">
											<span className="font-medium">Signed Rollover</span>
											<Button
												size="xs"
												variant={cell.rolloverActive ? "default" : "outline"}
												onClick={() => actions.toggleRollover(target, month)}
											>
												{cell.rolloverActive ? "Enabled" : "Off"}
											</Button>
										</div>
										{cell.rolloverActive && (
											<div className="flex flex-wrap gap-1.5">
												<Button
													size="xs"
													variant="outline"
													onClick={onOpenMoveRollover}
												>
													Move Rollover
												</Button>
												<Button
													size="xs"
													variant="outline"
													onClick={() =>
														actions.resetRollover(target, month, 0)
													}
												>
													Reset to $0
												</Button>
											</div>
										)}
										<p className="text-[11px] text-muted-foreground">
											Turning Rollover off applies from{" "}
											{MONTH_SHORT_LABELS[month]} forward without rewriting past
											months.
										</p>
									</div>
								)}

								{/* Row Quick-Fill */}
								<div className="flex items-center justify-between">
									<span className="text-muted-foreground">Quick-Fill Row</span>
									<QuickFillPopover
										month={month}
										onApply={actions.applyQuickFill}
										target={target}
										label="Fill…"
										size="xs"
									/>
								</div>

								{/* Recent Transactions */}
								{selectedCategory &&
									selectedCategory.recentTransactions.length > 0 && (
										<div className="space-y-1.5">
											<div className="font-medium text-muted-foreground">
												Recent Activity ({MONTH_SHORT_LABELS[month]})
											</div>
											<div className="space-y-1">
												{selectedCategory.recentTransactions.map((tx) => (
													<div
														key={tx.id}
														className="flex items-center justify-between rounded bg-muted/40 px-2 py-1"
													>
														<span className="truncate">
															{tx.date} · {tx.payee}
														</span>
														<span className="shrink-0 font-medium tabular-nums">
															{formatAmount(
																tx.amount,
																state.currency,
																state.hideAmounts,
															)}
														</span>
													</div>
												))}
											</div>
										</div>
									)}
							</div>
						);
					})()}
				</div>
			)}
		</div>
	);
}

function YearlyCalendarA({
	state,
	computed,
	actions,
	annualMode,
	onAnnualModeChange,
	showPastVariance,
	onTogglePastVariance,
	search,
}: {
	state: ForecastState;
	computed: ComputedForecastView;
	actions: ForecastActions;
	annualMode: "projected" | "planned";
	onAnnualModeChange: (mode: "projected" | "planned") => void;
	showPastVariance: boolean;
	onTogglePastVariance: () => void;
	search: string;
}) {
	const matches = (name: string) =>
		!search || name.toLowerCase().includes(search);

	function calcAnnualTotal(series: Record<MonthKey, ComputedMonthCell>) {
		return MONTHS_2026.reduce((sum, m) => {
			const c = series[m];
			if (annualMode === "planned") return sum + c.planned;
			return sum + (m < CURRENT_MONTH ? c.actual : c.planned);
		}, 0);
	}

	function renderRow(
		key: string,
		label: string,
		badge: string | null,
		series: Record<MonthKey, ComputedMonthCell>,
		plannedByMonth: Record<MonthKey, number> | null,
		target: PlannedTarget | null,
		isMuted = false,
	) {
		const annualTotal = calcAnnualTotal(series);
		return (
			<tr
				key={key}
				className={cn(
					"border-b border-border/50 text-xs hover:bg-muted/30",
					isMuted && "bg-muted/15 text-muted-foreground",
				)}
			>
				<td className="sticky left-0 z-10 min-w-[200px] border-r bg-card px-3 py-2 font-medium">
					<div className="flex items-center gap-1.5">
						<span className="truncate">{label}</span>
						{badge && (
							<Badge variant="outline" className="h-4 px-1 text-[10px]">
								{badge}
							</Badge>
						)}
					</div>
				</td>
				{MONTHS_2026.map((m) => {
					const cell = series[m];
					const isPast = m < CURRENT_MONTH;
					const isCurrent = m === CURRENT_MONTH;
					const variance = cell.planned - cell.actual;
					return (
						<td
							key={m}
							className={cn(
								"min-w-[92px] px-1.5 py-1.5 text-right tabular-nums",
								isPast && "bg-muted/20",
								isCurrent && "bg-indigo-500/5 ring-1 ring-inset ring-indigo-500/20",
							)}
						>
							{isPast ? (
								<div className="space-y-0.5 px-1">
									<div className="font-medium">
										{formatAmount(cell.actual, state.currency, state.hideAmounts)}
									</div>
									{showPastVariance && (
										<div
											className={cn(
												"text-[10px]",
												variance < 0
													? "text-red-600 dark:text-red-400"
													: "text-emerald-700 dark:text-emerald-400",
											)}
										>
											{variance === 0
												? "On plan"
												: formatSignedAmount(
														variance,
														state.currency,
														state.hideAmounts,
													)}
										</div>
									)}
								</div>
							) : target && plannedByMonth ? (
								<div className="space-y-0.5">
									<InlinePlannedPopoverA
										label={label}
										amount={cell.planned}
										month={m}
										currency={state.currency}
										hideAmounts={state.hideAmounts}
										plannedByMonth={plannedByMonth}
										onCommit={(val, future) =>
											actions.setPlanned(target, m, val, future)
										}
										compact
									/>
									{isCurrent && (
										<div className="px-1 text-[10px] text-muted-foreground">
											Act:{" "}
											{formatAmount(
												cell.actual,
												state.currency,
												state.hideAmounts,
											)}
										</div>
									)}
								</div>
							) : (
								<span className="px-1 text-muted-foreground">
									{formatAmount(cell.actual, state.currency, state.hideAmounts)}
								</span>
							)}
						</td>
					);
				})}
				<td className="sticky right-0 z-10 min-w-[104px] border-l bg-card px-3 py-2 text-right font-semibold tabular-nums">
					{formatAmount(annualTotal, state.currency, state.hideAmounts)}
				</td>
			</tr>
		);
	}

	const incomeCats = state.categories.filter(
		(c) => c.kind === "income" && !c.isHidden && matches(c.name),
	);

	return (
		<div className="space-y-3">
			<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
				<div className="flex flex-wrap items-center gap-3 text-muted-foreground">
					<span>
						<strong>Jan–Apr:</strong> Past Actual
					</span>
					<span>
						<strong>May:</strong> Editable Planned + Actual
					</span>
					<span>
						<strong>Jun–Dec:</strong> Inline-editable Future Planned
					</span>
				</div>
				<div className="flex items-center gap-2">
					<Button
						size="xs"
						variant={showPastVariance ? "default" : "outline"}
						onClick={onTogglePastVariance}
					>
						{showPastVariance ? "Hide" : "Show"} Past Variance
					</Button>
					<div className="inline-flex rounded-md border bg-muted/50 p-0.5">
						<button
							type="button"
							onClick={() => onAnnualModeChange("projected")}
							className={cn(
								"rounded px-2 py-0.5 text-[11px] font-medium",
								annualMode === "projected"
									? "bg-background shadow-xs"
									: "text-muted-foreground",
							)}
						>
							Projected Actual
						</button>
						<button
							type="button"
							onClick={() => onAnnualModeChange("planned")}
							className={cn(
								"rounded px-2 py-0.5 text-[11px] font-medium",
								annualMode === "planned"
									? "bg-background shadow-xs"
									: "text-muted-foreground",
							)}
						>
							Full-Year Planned
						</button>
					</div>
				</div>
			</div>

			<div className="overflow-x-auto rounded-xl border bg-card">
				<table className="w-full border-collapse">
					<thead>
						<tr className="border-b bg-muted/40 text-xs font-semibold text-muted-foreground">
							<th className="sticky left-0 z-20 border-r bg-muted/95 px-3 py-2.5 text-left">
								{state.layout === "flex" ? "Flex Layout Rows" : "Category Layout"}
							</th>
							{MONTHS_2026.map((m) => (
								<th
									key={m}
									className={cn(
										"px-2 py-2.5 text-right",
										m === CURRENT_MONTH &&
											"bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
									)}
								>
									{MONTH_SHORT_LABELS[m]}
									{m === CURRENT_MONTH ? " •" : ""}
								</th>
							))}
							<th className="sticky right-0 z-20 border-l bg-muted/95 px-3 py-2.5 text-right">
								{annualMode === "projected" ? "Projected" : "Year Plan"}
							</th>
						</tr>
					</thead>
					<tbody>
						{/* Income */}
						<tr className="border-b bg-emerald-500/5 text-xs font-semibold">
							<td
								colSpan={14}
								className="sticky left-0 px-3 py-1.5 text-emerald-800 dark:text-emerald-300"
							>
								Income
							</td>
						</tr>
						{incomeCats.map((cat) =>
							renderRow(
								cat.id,
								cat.name,
								null,
								computed.categorySeries[cat.id],
								cat.plannedByMonth,
								{ kind: "category", id: cat.id },
							),
						)}

						{/* Expenses honoring active Forecast Layout */}
						{state.layout === "flex" ? (
							<>
								{(["fixed", "non_monthly"] as const).map((bucket) => (
									<FragmentRowsA
										key={bucket}
										title={FLEX_BUCKET_LABELS[bucket]}
										rows={[
											...state.groups
												.filter(
													(g) =>
														g.kind === "expense" &&
														g.budgetingMode === "by_group" &&
														g.groupFlexBucket === bucket &&
														matches(g.name),
												)
												.map((g) =>
													renderRow(
														g.id,
														g.name,
														"By Group",
														computed.groupSeries[g.id],
														g.groupPlannedByMonth,
														{ kind: "group", id: g.id },
													),
												),
											...state.categories
												.filter((c) => {
													if (
														c.kind !== "expense" ||
														c.isHidden ||
														c.flexBucket !== bucket ||
														!matches(c.name)
													) {
														return false;
													}
													const g = state.groups.find((x) => x.id === c.groupId);
													return g?.budgetingMode !== "by_group";
												})
												.map((c) =>
													renderRow(
														c.id,
														c.name,
														c.rollover.enabledFromMonth ? "Rollover" : null,
														computed.categorySeries[c.id],
														c.plannedByMonth,
														{ kind: "category", id: c.id },
													),
												),
										]}
									/>
								))}
								<tr className="border-b bg-sky-500/8 text-xs font-semibold">
									<td colSpan={14} className="sticky left-0 px-3 py-1.5">
										Flex Bucket
									</td>
								</tr>
								{renderRow(
									"flex-budget",
									"Flex Budget",
									"Lump Sum",
									computed.flexBudgetSeries,
									state.flexBudget.plannedByMonth,
									{ kind: "flex_budget" },
								)}
							</>
						) : (
							state.groups
								.filter((g) => g.kind === "expense")
								.map((g) => {
									if (g.budgetingMode === "by_group") {
										return (
											<FragmentRowsA
												key={g.id}
												title={g.name}
												rows={[
													renderRow(
														g.id,
														g.name,
														"By Group",
														computed.groupSeries[g.id],
														g.groupPlannedByMonth,
														{ kind: "group", id: g.id },
													),
												]}
											/>
										);
									}
									const cats = state.categories.filter(
										(c) =>
											c.groupId === g.id && !c.isHidden && matches(c.name),
									);
									return (
										<FragmentRowsA
											key={g.id}
											title={g.name}
											rows={cats.map((c) =>
												renderRow(
													c.id,
													c.name,
													FLEX_BUCKET_LABELS[c.flexBucket],
													computed.categorySeries[c.id],
													c.plannedByMonth,
													{ kind: "category", id: c.id },
												),
											)}
										/>
									);
								})
						)}
					</tbody>

					{/* Sticky Bottom Monthly Summary Footer */}
					<tfoot className="sticky bottom-0 z-20 border-t-2 bg-muted/95 text-xs font-semibold backdrop-blur">
						{(
							[
								{
									label: "Expected Income",
									get: (m: MonthKey) => computed.summaryByMonth[m].expectedIncome,
									tone: "",
								},
								{
									label: "Planned Expenses",
									get: (m: MonthKey) =>
										computed.summaryByMonth[m].plannedExpenses,
									tone: "",
								},
								{
									label: "Planned Goals",
									get: (m: MonthKey) => computed.summaryByMonth[m].plannedGoals,
									tone: "",
								},
								{
									label: "Left to Budget",
									get: (m: MonthKey) => computed.summaryByMonth[m].leftToBudget,
									tone: "highlight",
								},
							] as const
						).map((row) => {
							const total = MONTHS_2026.reduce((s, m) => s + row.get(m), 0);
							return (
								<tr
									key={row.label}
									className={cn(
										"border-t border-border/60",
										row.tone === "highlight" && "bg-background font-bold",
									)}
								>
									<td className="sticky left-0 z-30 border-r bg-inherit px-3 py-1.5">
										{row.label}
									</td>
									{MONTHS_2026.map((m) => {
										const val = row.get(m);
										return (
											<td
												key={m}
												className={cn(
													"px-2 py-1.5 text-right tabular-nums",
													row.tone === "highlight" &&
														(val < 0
															? "text-red-600 dark:text-red-400"
															: "text-emerald-700 dark:text-emerald-400"),
												)}
											>
												{formatAmount(val, state.currency, state.hideAmounts)}
											</td>
										);
									})}
									<td className="sticky right-0 z-30 border-l bg-inherit px-3 py-1.5 text-right tabular-nums">
										{formatAmount(total, state.currency, state.hideAmounts)}
									</td>
								</tr>
							);
						})}
					</tfoot>
				</table>
			</div>
		</div>
	);
}

function FragmentRowsA({
	title,
	rows,
}: {
	title: string;
	rows: React.ReactNode[];
}) {
	if (rows.length === 0) return null;
	return (
		<>
			<tr className="border-b bg-muted/35 text-xs font-semibold">
				<td colSpan={14} className="sticky left-0 px-3 py-1.5">
					{title}
				</td>
			</tr>
			{rows}
		</>
	);
}
