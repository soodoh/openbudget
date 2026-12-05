/**
 * THROWAWAY PROTOTYPE VARIANT A — do not merge to main.
 * Variant A: "Split Studio & Bento Grid"
 * - Cash Flow Sankey: Top Saved Reports pill strip, expandable Include/Exclude Filter Bar,
 *   4-card KPI strip, elevated Sankey Card (with mobile Flow Bars vs. Pan toggle),
 *   Positive Inflow callout, and right-hand slide-over Sheet for transaction drill-down.
 * - Dashboard: 2-column responsive Bento Grid with explicit Edit Mode, @dnd-kit card
 *   drag-and-drop handles, per-card hide buttons, and Hidden Widgets recovery tray.
 */
import {
	closestCenter,
	DndContext,
	type DragEndEvent,
	KeyboardSensor,
	PointerSensor,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import {
	rectSortingStrategy,
	SortableContext,
	sortableKeyboardCoordinates,
	useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
	Bookmark,
	Check,
	Eye,
	EyeOff,
	Filter,
	GripVertical,
	Lock,
	Plus,
	RotateCcw,
	SlidersHorizontal,
	Trash2,
	X,
} from "lucide-react";
import { useState } from "react";
import {
	ACCOUNTS_META,
	ALL_CATEGORY_GROUPS,
	ALL_FLEX_BUCKETS,
	ALL_MEMBERS,
	ALL_TAGS,
	type CashFlowComputation,
	type CashFlowPrototypeActions,
	type CashFlowPrototypeState,
	countActiveFilters,
	type DashboardWidgetConfig,
	type DashboardWidgetId,
	type DatePreset,
	type SankeyGrouping,
} from "@/components/reports/prototype-cashflow-data";
import {
	CashFlowSankeyDiagram,
	formatMoney,
	formatPercent,
	MobileStackedFlowBars,
} from "@/components/reports/prototype-cashflow-sankey";
import {
	DashboardWidgetBody,
	DeltaPill,
	DrillDownTransactionList,
	ExcludedAccountingSummary,
	ExportReportButton,
	PositiveInflowCallout,
} from "@/components/reports/prototype-cashflow-shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

interface VariantProps {
	state: CashFlowPrototypeState;
	cashFlow: CashFlowComputation;
	actions: CashFlowPrototypeActions;
}

export function CashFlowVariantA({ state, cashFlow, actions }: VariantProps) {
	if (state.surface === "dashboard") {
		return <DashboardVariantA state={state} actions={actions} />;
	}
	return <SankeyVariantA state={state} cashFlow={cashFlow} actions={actions} />;
}

/* ============================================================================
 * VARIANT A: CASH FLOW SANKEY (SPLIT STUDIO)
 * ============================================================================ */
function SankeyVariantA({ state, cashFlow, actions }: VariantProps) {
	const [filtersOpen, setFiltersOpen] = useState(true);
	const [savingName, setSavingName] = useState("");
	const [showSaveInput, setShowSaveInput] = useState(false);
	const [mobileView, setMobileView] = useState<"bars" | "pan">("bars");
	const isMobile = state.viewportPreview === "mobile";
	const activeFilterCount = countActiveFilters(state.filters, state.mode);

	const groupings: Array<{
		id: SankeyGrouping;
		label: string;
		forecastOnly?: boolean;
	}> = [
		{ id: "category-group", label: "Category Group" },
		{ id: "category", label: "Category" },
		{ id: "group-to-category", label: "Group → Category" },
		{ id: "flex-bucket", label: "Flex Bucket", forecastOnly: true },
	];

	const presets: Array<{ id: DatePreset; label: string }> = [
		{ id: "this-month", label: "This Month (Surplus)" },
		{ id: "last-month", label: "Last Month (Deficit)" },
		{ id: "last-3-months", label: "Last 3 Months" },
		{ id: "ytd", label: "YTD" },
	];

	return (
		<div
			className={cn("mx-auto max-w-6xl space-y-4", isMobile ? "p-3" : "p-6")}
		>
			{/* Page Heading + Saved Reports Tab Strip */}
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div>
					<div className="flex items-center gap-2">
						<h1 className="text-xl font-semibold tracking-tight">
							Cash Flow Report
						</h1>
						<Badge variant="outline" className="text-[11px]">
							{state.mode === "forecast" ? "Forecast Mode" : "Zero-Based Mode"}
						</Badge>
					</div>
					<p className="text-xs text-muted-foreground">
						{state.mode === "forecast"
							? "Income Categories → Cash Pool → Spending & Net Savings"
							: "Top Ready-to-Assign Payees → Cash Pool → Spending & Net Savings"}
					</p>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<ExportReportButton
						hideAmounts={state.hideAmounts}
						rowCount={cashFlow.filteredTransactions.length}
						onExport={(fmt) =>
							actions.notify(
								`Exported ${cashFlow.filteredTransactions.length} rows as ${fmt}`,
							)
						}
					/>
					{state.role === "viewer" ? (
						<span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-2 py-1 text-[11px] text-muted-foreground">
							<Lock className="size-3" /> Viewer: temporary exploration
						</span>
					) : showSaveInput ? (
						<form
							onSubmit={(e) => {
								e.preventDefault();
								actions.saveCurrentReport(savingName);
								setSavingName("");
								setShowSaveInput(false);
							}}
							className="flex items-center gap-1"
						>
							<input
								type="text"
								value={savingName}
								onChange={(e) => setSavingName(e.target.value)}
								placeholder="Report name…"
								className="h-7 w-36 rounded-md border border-input bg-background px-2 text-xs outline-none focus:ring-2 focus:ring-ring"
							/>
							<Button size="xs" type="submit">
								Save
							</Button>
							<Button
								size="icon-xs"
								type="button"
								variant="ghost"
								onClick={() => setShowSaveInput(false)}
							>
								<X className="size-3.5" />
							</Button>
						</form>
					) : (
						<Button
							size="xs"
							variant="outline"
							onClick={() => setShowSaveInput(true)}
							className="gap-1"
						>
							<Plus className="size-3.5" /> Save Report
						</Button>
					)}
				</div>
			</div>

			{/* Saved Reports Horizontal Strip */}
			<div className="flex items-center gap-1.5 overflow-x-auto pb-1">
				<span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-muted-foreground">
					<Bookmark className="size-3" /> Saved:
				</span>
				{state.savedReports.map((sr) => {
					const active = state.activeSavedReportId === sr.id;
					return (
						<div
							key={sr.id}
							className={cn(
								"inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors",
								active
									? "border-primary bg-primary text-primary-foreground"
									: "border-border bg-card text-foreground hover:bg-muted",
							)}
						>
							<button
								type="button"
								onClick={() => actions.selectSavedReport(sr.id)}
								className="font-medium"
							>
								{sr.name}
							</button>
							{state.role !== "viewer" && sr.id.startsWith("sr-custom-") && (
								<button
									type="button"
									onClick={() => actions.deleteSavedReport(sr.id)}
									aria-label={`Delete ${sr.name}`}
									className="opacity-70 hover:opacity-100"
								>
									<Trash2 className="size-3" />
								</button>
							)}
						</div>
					);
				})}
			</div>

			{/* Universal Filter Bar (Date Presets + Day Range + Include/Exclude) */}
			<Card className="border-border/80">
				<div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
					<div className="flex flex-wrap items-center gap-1.5">
						{presets.map((p) => (
							<button
								key={p.id}
								type="button"
								onClick={() => actions.setPreset(p.id)}
								className={cn(
									"rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
									state.filters.preset === p.id
										? "bg-primary text-primary-foreground"
										: "bg-muted/70 text-muted-foreground hover:text-foreground",
								)}
							>
								{p.label}
							</button>
						))}
						<div className="flex items-center gap-1 text-xs">
							<input
								type="date"
								aria-label="Start date"
								value={state.filters.startDate}
								onChange={(e) =>
									actions.setCustomDates(e.target.value, state.filters.endDate)
								}
								className="h-7 rounded-md border border-input bg-background px-1.5 font-mono text-[11px]"
							/>
							<span className="text-muted-foreground">→</span>
							<input
								type="date"
								aria-label="End date"
								value={state.filters.endDate}
								onChange={(e) =>
									actions.setCustomDates(
										state.filters.startDate,
										e.target.value,
									)
								}
								className="h-7 rounded-md border border-input bg-background px-1.5 font-mono text-[11px]"
							/>
						</div>
					</div>

					<div className="flex items-center gap-2">
						{activeFilterCount > 0 && (
							<Button
								size="xs"
								variant="ghost"
								onClick={actions.clearAllFilters}
							>
								Clear ({activeFilterCount})
							</Button>
						)}
						<Button
							size="xs"
							variant="outline"
							onClick={() => setFiltersOpen((v) => !v)}
							className="gap-1.5"
						>
							<Filter className="size-3" />
							Include / Exclude
							{activeFilterCount > 0 && (
								<Badge variant="secondary" className="h-4 px-1 text-[10px]">
									{activeFilterCount}
								</Badge>
							)}
						</Button>
					</div>
				</div>

				{filtersOpen && (
					<div className="grid gap-3 border-t border-border/70 bg-muted/20 px-3.5 py-3 text-xs md:grid-cols-2 lg:grid-cols-4">
						{/* Category Groups Include/Exclude */}
						<div className="space-y-1.5">
							<div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
								Category Groups (click = is, ✕ = is not)
							</div>
							<div className="flex flex-wrap gap-1">
								{ALL_CATEGORY_GROUPS.map((g) => {
									const inc = state.filters.categoryGroups.include.includes(
										g.id,
									);
									const exc = state.filters.categoryGroups.exclude.includes(
										g.id,
									);
									return (
										<div
											key={g.id}
											className={cn(
												"inline-flex items-center overflow-hidden rounded-md border text-[11px]",
												inc &&
													"border-blue-500 bg-blue-500/15 text-blue-700 dark:text-blue-300",
												exc &&
													"border-rose-500 bg-rose-500/15 text-rose-700 line-through dark:text-rose-300",
												!inc && !exc && "border-border bg-background",
											)}
										>
											<button
												type="button"
												onClick={() =>
													actions.toggleIncludeExclude(
														"categoryGroups",
														g.id,
														"include",
													)
												}
												className="px-2 py-0.5 font-medium"
											>
												{g.name}
											</button>
											<button
												type="button"
												onClick={() =>
													actions.toggleIncludeExclude(
														"categoryGroups",
														g.id,
														"exclude",
													)
												}
												title={`Exclude ${g.name}`}
												className="border-l border-border/60 px-1 py-0.5 text-muted-foreground hover:bg-rose-500/20 hover:text-rose-600"
											>
												✕
											</button>
										</div>
									);
								})}
							</div>
						</div>

						{/* Accounts Include/Exclude */}
						<div className="space-y-1.5">
							<div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
								Accounts
							</div>
							<div className="flex flex-wrap gap-1">
								{ACCOUNTS_META.map((acc) => {
									const inc = state.filters.accounts.include.includes(acc.id);
									const exc = state.filters.accounts.exclude.includes(acc.id);
									return (
										<div
											key={acc.id}
											className={cn(
												"inline-flex items-center overflow-hidden rounded-md border text-[11px]",
												inc &&
													"border-blue-500 bg-blue-500/15 text-blue-700 dark:text-blue-300",
												exc &&
													"border-rose-500 bg-rose-500/15 text-rose-700 line-through dark:text-rose-300",
												!inc && !exc && "border-border bg-background",
											)}
										>
											<button
												type="button"
												onClick={() =>
													actions.toggleIncludeExclude(
														"accounts",
														acc.id,
														"include",
													)
												}
												className="px-2 py-0.5"
											>
												{acc.name}
											</button>
											<button
												type="button"
												onClick={() =>
													actions.toggleIncludeExclude(
														"accounts",
														acc.id,
														"exclude",
													)
												}
												className="border-l border-border/60 px-1 py-0.5 text-muted-foreground hover:text-rose-600"
											>
												✕
											</button>
										</div>
									);
								})}
							</div>
						</div>

						{/* Members & Tags */}
						<div className="space-y-1.5">
							<div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
								<span>Members & Tags</span>
								<button
									type="button"
									onClick={() =>
										actions.setTagMatchMode(
											state.filters.tagMatchMode === "ANY" ? "ALL" : "ANY",
										)
									}
									className="rounded bg-muted px-1.5 py-0.5 text-[9px] text-foreground"
								>
									Tags: {state.filters.tagMatchMode}
								</button>
							</div>
							<div className="flex flex-wrap gap-1">
								{ALL_MEMBERS.map((m) => {
									const inc = state.filters.members.include.includes(m);
									return (
										<button
											key={m}
											type="button"
											onClick={() =>
												actions.toggleIncludeExclude("members", m, "include")
											}
											className={cn(
												"rounded-md border px-2 py-0.5 text-[11px]",
												inc
													? "border-blue-500 bg-blue-500/15 font-medium text-blue-700 dark:text-blue-300"
													: "border-border bg-background",
											)}
										>
											{m}
										</button>
									);
								})}
								{ALL_TAGS.slice(0, 3).map((tag) => {
									const inc = state.filters.tags.include.includes(tag);
									return (
										<button
											key={tag}
											type="button"
											onClick={() =>
												actions.toggleIncludeExclude("tags", tag, "include")
											}
											className={cn(
												"rounded-md border px-2 py-0.5 text-[11px]",
												inc
													? "border-purple-500 bg-purple-500/15 font-medium text-purple-700 dark:text-purple-300"
													: "border-border bg-background text-muted-foreground",
											)}
										>
											#{tag}
										</button>
									);
								})}
							</div>
						</div>

						{/* Forecast-specific Flex Buckets & Spend from Goal */}
						<div className="space-y-1.5">
							<div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
								{state.mode === "forecast"
									? "Forecast: Flex Buckets & Goals"
									: "Zero-Based Accounting"}
							</div>
							{state.mode === "forecast" ? (
								<div className="space-y-2">
									<div className="flex flex-wrap gap-1">
										{ALL_FLEX_BUCKETS.map((b) => {
											const inc = state.filters.flexBuckets.include.includes(b);
											return (
												<button
													key={b}
													type="button"
													onClick={() =>
														actions.toggleIncludeExclude(
															"flexBuckets",
															b,
															"include",
														)
													}
													className={cn(
														"rounded-md border px-2 py-0.5 text-[11px]",
														inc
															? "border-blue-500 bg-blue-500/15 font-medium text-blue-700 dark:text-blue-300"
															: "border-border bg-background",
													)}
												>
													{b}
												</button>
											);
										})}
									</div>
									<label className="flex cursor-pointer items-center gap-2 text-[11px]">
										<input
											type="checkbox"
											checked={state.filters.includeSpendFromGoal}
											onChange={actions.toggleSpendFromGoal}
											className="rounded border-border"
										/>
										<span>
											Include <strong>Spend from Goal</strong> (+
											{formatMoney(185000, state.hideAmounts)})
										</span>
									</label>
								</div>
							) : (
								<p className="text-[11px] text-muted-foreground">
									Income grouped by top Ready-to-Assign Payees. Flex Buckets &
									Spend from Goal are Forecast Mode only.
								</p>
							)}
						</div>
					</div>
				)}
			</Card>

			{/* 4-Card KPI Strip with Period Comparisons */}
			<div
				className={cn(
					"grid gap-3",
					isMobile ? "grid-cols-2" : "grid-cols-2 lg:grid-cols-4",
				)}
			>
				<Card className="p-3.5">
					<div className="flex items-center justify-between text-xs text-muted-foreground">
						<span>Total Income</span>
						<DeltaPill
							deltaText={`${cashFlow.comparison.incomeDeltaPct > 0 ? "+" : ""}${cashFlow.comparison.incomeDeltaPct}%`}
							isPositive={cashFlow.comparison.incomeDeltaPct >= 0}
						/>
					</div>
					<div className="mt-1 font-mono text-xl font-bold text-emerald-600 dark:text-emerald-400">
						{formatMoney(cashFlow.totalIncomeCents, state.hideAmounts)}
					</div>
					<div className="mt-0.5 text-[10px] text-muted-foreground">
						{cashFlow.comparison.label}
					</div>
				</Card>

				<Card className="p-3.5">
					<div className="flex items-center justify-between text-xs text-muted-foreground">
						<span>Total Expenses</span>
						<DeltaPill
							deltaText={`${cashFlow.comparison.expenseDeltaPct > 0 ? "+" : ""}${cashFlow.comparison.expenseDeltaPct}%`}
							isPositive={cashFlow.comparison.expenseDeltaPct >= 0}
							positiveGood={false}
						/>
					</div>
					<div className="mt-1 font-mono text-xl font-bold">
						{formatMoney(cashFlow.totalExpenseCents, state.hideAmounts)}
					</div>
					<div className="mt-0.5 text-[10px] text-muted-foreground">
						Net of ADR-0002 refunds
					</div>
				</Card>

				<Card
					className={cn(
						"p-3.5",
						cashFlow.isDeficit && "border-rose-500/40 bg-rose-500/5",
					)}
				>
					<div className="flex items-center justify-between text-xs text-muted-foreground">
						<span>{cashFlow.isDeficit ? "Net Deficit" : "Net Savings"}</span>
						<Badge
							variant={cashFlow.isDeficit ? "destructive" : "secondary"}
							className="text-[10px]"
						>
							{cashFlow.isDeficit ? "Deficit Node" : "Surplus"}
						</Badge>
					</div>
					<div
						className={cn(
							"mt-1 font-mono text-xl font-bold",
							cashFlow.isDeficit
								? "text-rose-600 dark:text-rose-400"
								: "text-emerald-600 dark:text-emerald-400",
						)}
					>
						{formatMoney(cashFlow.netCashFlowCents, state.hideAmounts, {
							signed: true,
						})}
					</div>
					<div className="mt-0.5 text-[10px] text-muted-foreground">
						{cashFlow.isDeficit
							? "Balanced via left-side Deficit flow"
							: "Retained after expenses"}
					</div>
				</Card>

				<Card className="p-3.5">
					<div className="flex items-center justify-between text-xs text-muted-foreground">
						<span>Savings Rate</span>
						<DeltaPill
							deltaText={`${cashFlow.comparison.savingsRateDeltaPts > 0 ? "+" : ""}${cashFlow.comparison.savingsRateDeltaPts.toFixed(1)}pt`}
							isPositive={cashFlow.comparison.savingsRateDeltaPts >= 0}
						/>
					</div>
					<div
						className={cn(
							"mt-1 font-mono text-xl font-bold",
							cashFlow.savingsRatePct < 0 && "text-rose-600 dark:text-rose-400",
						)}
					>
						{formatPercent(cashFlow.savingsRatePct, state.hideAmounts)}
					</div>
					<div className="mt-0.5 text-[10px] text-muted-foreground">
						Net Savings / Total Income
					</div>
				</Card>
			</div>

			{/* Elevated Sankey Diagram Card */}
			<Card>
				<CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
					<div className="flex flex-wrap items-center gap-1 rounded-lg bg-muted p-0.5 text-xs">
						{groupings.map((g) => {
							const disabled = g.forecastOnly && state.mode === "zero-based";
							return (
								<button
									key={g.id}
									type="button"
									disabled={disabled}
									onClick={() => actions.setGrouping(g.id)}
									title={
										disabled
											? "Flex Bucket grouping is available in Forecast Mode"
											: undefined
									}
									className={cn(
										"rounded-md px-2.5 py-1 font-medium transition-colors disabled:opacity-40",
										state.grouping === g.id
											? "bg-background text-foreground shadow-xs"
											: "text-muted-foreground hover:text-foreground",
									)}
								>
									{g.label}
								</button>
							);
						})}
					</div>

					{isMobile ? (
						<div className="inline-flex rounded-md border border-border bg-muted p-0.5 text-[11px]">
							<button
								type="button"
								onClick={() => setMobileView("bars")}
								className={cn(
									"rounded px-2 py-0.5 font-medium",
									mobileView === "bars" && "bg-background shadow-xs",
								)}
							>
								Flow Bars
							</button>
							<button
								type="button"
								onClick={() => setMobileView("pan")}
								className={cn(
									"rounded px-2 py-0.5 font-medium",
									mobileView === "pan" && "bg-background shadow-xs",
								)}
							>
								Pan Sankey
							</button>
						</div>
					) : (
						<span className="text-[11px] text-muted-foreground">
							Hover any node or ribbon to trace · Click to open transaction
							drawer
						</span>
					)}
				</CardHeader>

				<CardContent className="pt-4">
					{isMobile && mobileView === "bars" ? (
						<MobileStackedFlowBars
							cashFlow={cashFlow}
							hideAmounts={state.hideAmounts}
							onSelectDrillDown={actions.setDrillDown}
						/>
					) : (
						<CashFlowSankeyDiagram
							cashFlow={cashFlow}
							hideAmounts={state.hideAmounts}
							height={isMobile ? 360 : 450}
							compact={isMobile}
							onSelectDrillDown={actions.setDrillDown}
						/>
					)}
				</CardContent>
			</Card>

			{/* Positive Inflow Categories Callout */}
			<PositiveInflowCallout
				cashFlow={cashFlow}
				hideAmounts={state.hideAmounts}
				onSelectDrillDown={actions.setDrillDown}
			/>

			<ExcludedAccountingSummary
				cashFlow={cashFlow}
				mode={state.mode}
				hideAmounts={state.hideAmounts}
			/>

			{/* Right-hand Slide-Over Drill-Down Sheet */}
			<Sheet
				open={Boolean(state.drillDown)}
				onOpenChange={(open) => {
					if (!open) actions.setDrillDown(null);
				}}
			>
				<SheetContent
					side="right"
					showCloseButton={false}
					className="w-full p-0 sm:max-w-lg"
				>
					{state.drillDown && (
						<DrillDownTransactionList
							selection={state.drillDown}
							hideAmounts={state.hideAmounts}
							onClose={() => actions.setDrillDown(null)}
							onOpenRegister={() =>
								actions.notify("Navigated to All Accounts filtered register")
							}
						/>
					)}
				</SheetContent>
			</Sheet>
		</div>
	);
}

/* ============================================================================
 * VARIANT A: CUSTOMIZABLE DASHBOARD (2-COL BENTO GRID + EDIT MODE)
 * ============================================================================ */
function SortableBentoCard({
	widget,
	editMode,
	state,
	actions,
}: {
	widget: DashboardWidgetConfig;
	editMode: boolean;
	state: CashFlowPrototypeState;
	actions: CashFlowPrototypeActions;
}) {
	const {
		attributes,
		listeners,
		setNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable({ id: widget.id, disabled: !editMode });

	const style = {
		transform: CSS.Transform.toString(transform),
		transition,
	};

	return (
		<div
			ref={setNodeRef}
			style={style}
			className={cn(isDragging && "z-30 opacity-75")}
		>
			<Card
				className={cn(
					"h-full transition-all",
					editMode && "border-dashed border-primary/50 ring-1 ring-primary/15",
				)}
			>
				<CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
					<div className="flex items-center gap-2">
						{editMode && (
							<button
								type="button"
								{...attributes}
								{...listeners}
								aria-label={`Drag ${widget.label}`}
								className="cursor-grab rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground active:cursor-grabbing"
							>
								<GripVertical className="size-4" />
							</button>
						)}
						<CardTitle className="text-sm font-semibold">
							{widget.label}
						</CardTitle>
					</div>
					{editMode && (
						<Button
							size="xs"
							variant="ghost"
							onClick={() => actions.toggleWidgetVisibility(widget.id)}
							className="gap-1 text-muted-foreground hover:text-foreground"
						>
							<EyeOff className="size-3.5" /> Hide
						</Button>
					)}
				</CardHeader>
				<CardContent>
					<DashboardWidgetBody
						widgetId={widget.id}
						state={state}
						actions={actions}
					/>
				</CardContent>
			</Card>
		</div>
	);
}

function DashboardVariantA({
	state,
	actions,
}: {
	state: CashFlowPrototypeState;
	actions: CashFlowPrototypeActions;
}) {
	const [editMode, setEditMode] = useState(false);
	const isMobile = state.viewportPreview === "mobile";

	const sensors = useSensors(
		useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
		useSensor(KeyboardSensor, {
			coordinateGetter: sortableKeyboardCoordinates,
		}),
	);

	const eligibleWidgets = state.widgets.filter((w) => {
		if (w.modeScope === "forecast" && state.mode === "zero-based") return false;
		if (w.requiresInvestments && !state.hasInvestments) return false;
		return true;
	});
	const visibleWidgets = eligibleWidgets.filter((w) => w.visible);
	const hiddenWidgets = eligibleWidgets.filter((w) => !w.visible);

	function handleDragEnd(event: DragEndEvent) {
		const { active, over } = event;
		if (over && active.id !== over.id) {
			actions.reorderWidgets(
				active.id as DashboardWidgetId,
				over.id as DashboardWidgetId,
			);
		}
	}

	return (
		<div
			className={cn("mx-auto max-w-6xl space-y-4", isMobile ? "p-3" : "p-6")}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div>
					<h1 className="text-xl font-semibold tracking-tight">Dashboard</h1>
					<p className="text-xs text-muted-foreground">
						Per-user layout ({state.role}) ·{" "}
						{state.mode === "forecast" ? "Forecast Mode" : "Zero-Based Mode"}{" "}
						stack
					</p>
				</div>

				<div className="flex items-center gap-2">
					{editMode && (
						<Button
							size="xs"
							variant="ghost"
							onClick={actions.resetWidgetsToModeDefaults}
							className="gap-1"
						>
							<RotateCcw className="size-3" /> Reset Defaults
						</Button>
					)}
					<Button
						size="sm"
						variant={editMode ? "default" : "outline"}
						onClick={() => setEditMode((v) => !v)}
						className="gap-1.5"
					>
						{editMode ? (
							<>
								<Check className="size-3.5" /> Done Customizing
							</>
						) : (
							<>
								<SlidersHorizontal className="size-3.5" /> Customize Dashboard
							</>
						)}
					</Button>
				</div>
			</div>

			{editMode && (
				<div className="rounded-xl border border-primary/30 bg-primary/5 p-3 text-xs">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span className="font-medium">
							Drag any card by its <GripVertical className="inline size-3.5" />{" "}
							handle to reorder, or hide widgets below. Works for all roles
							(including <code>viewer</code>).
						</span>
					</div>
					{hiddenWidgets.length > 0 && (
						<div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2.5">
							<span className="text-[11px] font-semibold text-muted-foreground">
								Hidden widgets:
							</span>
							{hiddenWidgets.map((w) => (
								<Button
									key={w.id}
									size="xs"
									variant="outline"
									onClick={() => actions.toggleWidgetVisibility(w.id)}
									className="gap-1 bg-background"
								>
									<Eye className="size-3" /> Show {w.label}
								</Button>
							))}
						</div>
					)}
				</div>
			)}

			<DndContext
				sensors={sensors}
				collisionDetection={closestCenter}
				onDragEnd={handleDragEnd}
			>
				<SortableContext
					items={visibleWidgets.map((w) => w.id)}
					strategy={rectSortingStrategy}
				>
					<div
						className={cn(
							"grid gap-4",
							isMobile ? "grid-cols-1" : "grid-cols-1 lg:grid-cols-2",
						)}
					>
						{visibleWidgets.map((w) => (
							<SortableBentoCard
								key={w.id}
								widget={w}
								editMode={editMode}
								state={state}
								actions={actions}
							/>
						))}
					</div>
				</SortableContext>
			</DndContext>
		</div>
	);
}
