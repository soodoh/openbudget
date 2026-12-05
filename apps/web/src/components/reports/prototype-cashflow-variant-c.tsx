/**
 * THROWAWAY PROTOTYPE VARIANT C — do not merge to main.
 * Variant C: "Full-Canvas Flow Deck & Focus Stream"
 * - Cash Flow Sankey: Minimal single-row floating command bar maximizing Sankey height,
 *   interactive Group Zoom breadcrumb, right Flow Conservation Equation rail (with
 *   Positive Inflow chips + Spend from Goal switch), IDE-style Bottom Split Transaction
 *   Drawer, and Vertical Top-to-Bottom Proportional Flow Funnel on mobile.
 * - Dashboard: Uniform Full-Width "Focus Stream" horizontal bands (zero masonry reflow
 *   jump during @dnd-kit vertical drag!) paired with a collapsible top Customization Dock.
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
	SortableContext,
	sortableKeyboardCoordinates,
	useSortable,
	verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
	Bookmark,
	ChevronRight,
	Eye,
	EyeOff,
	Filter,
	Focus,
	GripVertical,
	Lock,
	Plus,
	RotateCcw,
	SlidersHorizontal,
	Sparkles,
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
	MobileVerticalFlowFunnel,
} from "@/components/reports/prototype-cashflow-sankey";
import {
	DashboardWidgetBody,
	DeltaPill,
	DrillDownTransactionList,
	ExcludedAccountingSummary,
	ExportReportButton,
} from "@/components/reports/prototype-cashflow-shared";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface VariantProps {
	state: CashFlowPrototypeState;
	cashFlow: CashFlowComputation;
	actions: CashFlowPrototypeActions;
}

export function CashFlowVariantC({ state, cashFlow, actions }: VariantProps) {
	if (state.surface === "dashboard") {
		return <DashboardVariantC state={state} actions={actions} />;
	}
	return <SankeyVariantC state={state} cashFlow={cashFlow} actions={actions} />;
}

/* ============================================================================
 * VARIANT C: FULL-CANVAS FLOW DECK + CONSERVATION RAIL + BOTTOM SPLIT DRAWER
 * ============================================================================ */
function SankeyVariantC({ state, cashFlow, actions }: VariantProps) {
	const [filterPopoverOpen, setFilterPopoverOpen] = useState(false);
	const [focusedGroupId, setFocusedGroupId] = useState<string | null>(null);
	const [hoveredId, setHoveredId] = useState<string | null>(null);
	const [saveName, setSaveName] = useState("");
	const isMobile = state.viewportPreview === "mobile";
	const activeFilterCount = countActiveFilters(state.filters, state.mode);

	const groupings: Array<{
		id: SankeyGrouping;
		label: string;
		forecastOnly?: boolean;
	}> = [
		{ id: "category-group", label: "Groups" },
		{ id: "category", label: "Categories" },
		{ id: "group-to-category", label: "Group → Cat" },
		{ id: "flex-bucket", label: "Flex Buckets", forecastOnly: true },
	];

	const groupNodes = cashFlow.nodes.filter(
		(n) => n.kind === "group" && n.groupId,
	);

	// Breakdown rows: when zoomed into a group, show that group's leaf categories if available;
	// otherwise show all primary outflow/savings nodes plus any Deficit bridge node.
	const breakdownNodes = focusedGroupId
		? cashFlow.nodes.filter(
				(n) =>
					n.groupId === focusedGroupId &&
					(cashFlow.nodes.some(
						(c) => c.groupId === focusedGroupId && c.column === 3,
					)
						? n.column === 3
						: n.column === 2),
			)
		: cashFlow.nodes.filter((n) => n.column === 2 || n.kind === "deficit");

	return (
		<div className="flex min-h-[calc(100vh-52px)] flex-col">
			{/* Compact Floating Command Deck Bar */}
			<div className="border-b border-border bg-card/80 px-4 py-2.5 backdrop-blur-sm">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex flex-wrap items-center gap-2">
						{/* Saved Report Dropdown */}
						<div className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-2 py-1 text-xs">
							<Bookmark className="size-3.5 text-muted-foreground" />
							<select
								aria-label="Saved report"
								value={state.activeSavedReportId ?? ""}
								onChange={(e) => {
									if (e.target.value) actions.selectSavedReport(e.target.value);
								}}
								className="bg-transparent text-xs font-medium outline-none"
							>
								<option value="">Unsaved Exploration</option>
								{state.savedReports.map((sr) => (
									<option key={sr.id} value={sr.id}>
										{sr.name}
									</option>
								))}
							</select>
						</div>

						{/* Period Preset Dropdown */}
						<select
							aria-label="Date preset"
							value={state.filters.preset}
							onChange={(e) => actions.setPreset(e.target.value as DatePreset)}
							className="h-7 rounded-lg border border-border bg-background px-2 text-xs font-medium outline-none"
						>
							<option value="this-month">This Month — Mar (Surplus)</option>
							<option value="last-month">Last Month — Feb (Deficit)</option>
							<option value="last-3-months">Last 3 Months (Q1)</option>
							<option value="ytd">Year to Date</option>
							<option value="custom">Custom Range</option>
						</select>

						{/* Grouping Segmented Control */}
						<div className="inline-flex rounded-lg border border-border bg-muted/60 p-0.5 text-xs">
							{groupings.map((g) => {
								const disabled = g.forecastOnly && state.mode === "zero-based";
								return (
									<button
										key={g.id}
										type="button"
										disabled={disabled}
										onClick={() => {
											setFocusedGroupId(null);
											actions.setGrouping(g.id);
										}}
										className={cn(
											"rounded-md px-2 py-0.5 font-medium transition-colors disabled:opacity-40",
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
					</div>

					<div className="flex flex-wrap items-center gap-2">
						{/* Expandable Filter Popover Toggle */}
						<Button
							size="xs"
							variant={
								filterPopoverOpen || activeFilterCount > 0
									? "default"
									: "outline"
							}
							onClick={() => setFilterPopoverOpen((v) => !v)}
							className="gap-1.5"
						>
							<Filter className="size-3" />
							Filters {activeFilterCount > 0 ? `(${activeFilterCount})` : ""}
						</Button>

						<ExportReportButton
							size="xs"
							hideAmounts={state.hideAmounts}
							rowCount={cashFlow.filteredTransactions.length}
							onExport={(fmt) =>
								actions.notify(`Exported Flow Deck report as ${fmt}`)
							}
						/>
					</div>
				</div>

				{/* Expandable Command Filter Drawer */}
				{filterPopoverOpen && (
					<div className="mt-2.5 grid gap-3 rounded-xl border border-border bg-muted/30 p-3 text-xs md:grid-cols-4">
						<div className="space-y-1.5">
							<div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
								Custom Dates (Day-level)
							</div>
							<div className="flex items-center gap-1">
								<input
									type="date"
									value={state.filters.startDate}
									onChange={(e) =>
										actions.setCustomDates(
											e.target.value,
											state.filters.endDate,
										)
									}
									className="h-7 w-full rounded border border-input bg-background px-1.5 font-mono text-[11px]"
								/>
								<span>→</span>
								<input
									type="date"
									value={state.filters.endDate}
									onChange={(e) =>
										actions.setCustomDates(
											state.filters.startDate,
											e.target.value,
										)
									}
									className="h-7 w-full rounded border border-input bg-background px-1.5 font-mono text-[11px]"
								/>
							</div>
							{state.role !== "viewer" ? (
								<form
									onSubmit={(e) => {
										e.preventDefault();
										actions.saveCurrentReport(saveName);
										setSaveName("");
									}}
									className="flex gap-1 pt-1"
								>
									<input
										type="text"
										value={saveName}
										onChange={(e) => setSaveName(e.target.value)}
										placeholder="Save as Saved Report…"
										className="h-7 flex-1 rounded border border-input bg-background px-2 text-[11px]"
									/>
									<Button size="xs" type="submit">
										<Plus className="size-3" />
									</Button>
								</form>
							) : (
								<div className="inline-flex items-center gap-1 pt-1 text-[11px] text-muted-foreground">
									<Lock className="size-3" /> Viewer cannot save reports
								</div>
							)}
						</div>

						<div className="space-y-1.5">
							<div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
								Groups (is / is not)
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
										<span
											key={g.id}
											className={cn(
												"inline-flex items-center overflow-hidden rounded border text-[11px]",
												inc && "border-blue-500 bg-blue-500/15",
												exc && "border-rose-500 bg-rose-500/15 line-through",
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
												className="px-1.5 py-0.5"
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
												className="border-l border-border/60 px-1 py-0.5 text-muted-foreground hover:text-rose-600"
											>
												✕
											</button>
										</span>
									);
								})}
							</div>
						</div>

						<div className="space-y-1.5">
							<div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
								Accounts & Members
							</div>
							<div className="flex flex-wrap gap-1">
								{ACCOUNTS_META.map((a) => {
									const inc = state.filters.accounts.include.includes(a.id);
									return (
										<button
											key={a.id}
											type="button"
											onClick={() =>
												actions.toggleIncludeExclude(
													"accounts",
													a.id,
													"include",
												)
											}
											className={cn(
												"rounded border px-1.5 py-0.5 text-[11px]",
												inc
													? "border-blue-500 bg-blue-500/15 font-medium"
													: "border-border bg-background",
											)}
										>
											{a.name}
										</button>
									);
								})}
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
												"rounded-full border px-2 py-0.5 text-[11px]",
												inc
													? "border-primary bg-primary text-primary-foreground"
													: "border-border bg-background",
											)}
										>
											{m}
										</button>
									);
								})}
							</div>
						</div>

						<div className="space-y-1.5">
							<div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
								<span>Tags & Buckets</span>
								{activeFilterCount > 0 && (
									<button
										type="button"
										onClick={actions.clearAllFilters}
										className="text-primary hover:underline"
									>
										Clear all
									</button>
								)}
							</div>
							<div className="flex flex-wrap gap-1">
								{ALL_TAGS.slice(0, 4).map((t) => {
									const inc = state.filters.tags.include.includes(t);
									return (
										<button
											key={t}
											type="button"
											onClick={() =>
												actions.toggleIncludeExclude("tags", t, "include")
											}
											className={cn(
												"rounded border px-1.5 py-0.5 text-[10px]",
												inc
													? "border-purple-500 bg-purple-500/15 text-purple-700 dark:text-purple-300"
													: "border-border bg-background",
											)}
										>
											#{t}
										</button>
									);
								})}
								{state.mode === "forecast" &&
									ALL_FLEX_BUCKETS.map((b) => {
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
													"rounded border px-1.5 py-0.5 text-[10px]",
													inc
														? "border-blue-500 bg-blue-600 text-white"
														: "border-border bg-background",
												)}
											>
												{b}
											</button>
										);
									})}
							</div>
						</div>
					</div>
				)}
			</div>

			{/* Main Split: Edge-to-Edge Sankey Canvas + Right Conservation Rail */}
			<div
				className={cn(
					"flex flex-1",
					isMobile ? "flex-col gap-3 p-3" : "flex-col lg:flex-row",
				)}
			>
				{/* Left/Center Canvas */}
				<div className={cn("min-w-0 flex-1 space-y-3", !isMobile && "p-5")}>
					{/* Group Zoom Quick Pills (Desktop) */}
					{!isMobile && groupNodes.length > 0 && (
						<div className="flex flex-wrap items-center gap-1.5 text-[11px]">
							<span className="inline-flex items-center gap-1 font-medium text-muted-foreground">
								<Focus className="size-3" /> Isolate Group:
							</span>
							<button
								type="button"
								onClick={() => setFocusedGroupId(null)}
								className={cn(
									"rounded-full px-2 py-0.5 font-medium transition-colors",
									!focusedGroupId
										? "bg-primary text-primary-foreground"
										: "bg-muted text-muted-foreground hover:text-foreground",
								)}
							>
								All Flow
							</button>
							{groupNodes.map((g) => (
								<button
									key={g.id}
									type="button"
									onClick={() =>
										setFocusedGroupId((cur) =>
											cur === g.groupId ? null : (g.groupId ?? null),
										)
									}
									className={cn(
										"inline-flex items-center gap-1 rounded-full border px-2 py-0.5 transition-colors",
										focusedGroupId === g.groupId
											? "border-primary bg-primary text-primary-foreground"
											: "border-border bg-background hover:bg-muted",
									)}
								>
									<span
										className="size-2 rounded-full"
										style={{ backgroundColor: g.color }}
									/>
									{g.label}
								</button>
							))}
						</div>
					)}

					{/* Sankey Canvas (Desktop) or Vertical Proportional Flow Funnel (Mobile) */}
					<div
						className={cn(
							!isMobile && "rounded-2xl border border-border bg-card p-4",
						)}
					>
						{isMobile ? (
							<MobileVerticalFlowFunnel
								cashFlow={cashFlow}
								hideAmounts={state.hideAmounts}
								onSelectDrillDown={actions.setDrillDown}
							/>
						) : (
							<CashFlowSankeyDiagram
								cashFlow={cashFlow}
								hideAmounts={state.hideAmounts}
								height={state.drillDown ? 370 : 485}
								focusedGroupId={focusedGroupId}
								externalHoverId={hoveredId}
								onHoverIdChange={setHoveredId}
								onFocusGroup={setFocusedGroupId}
								onSelectDrillDown={actions.setDrillDown}
							/>
						)}
					</div>

					{/* Cross-Highlighted Flow Breakdown Table (folded in from Variant B) */}
					{!isMobile && breakdownNodes.length > 0 && (
						<div className="overflow-hidden rounded-2xl border border-border bg-card">
							<div className="flex items-center justify-between border-b border-border px-4 py-2.5 text-xs">
								<span className="font-semibold">
									Flow Breakdown
									{focusedGroupId && (
										<span className="ml-1.5 font-normal text-muted-foreground">
											(filtered to isolated group)
										</span>
									)}
								</span>
								<span className="text-[11px] text-muted-foreground">
									Hover row to highlight Sankey · Click to open bottom drawer
								</span>
							</div>
							<table className="w-full text-left text-xs">
								<thead className="bg-muted/40 text-[10px] uppercase tracking-wider text-muted-foreground">
									<tr>
										<th className="px-4 py-2">Flow Node</th>
										<th className="px-3 py-2 text-right">Amount</th>
										<th className="px-3 py-2 text-right">% of Pool</th>
										<th className="px-3 py-2 text-right">Txns</th>
										<th className="w-8 px-2 py-2" />
									</tr>
								</thead>
								<tbody className="divide-y divide-border/60">
									{breakdownNodes.map((n) => (
										<tr
											key={n.id}
											onMouseEnter={() => setHoveredId(n.id)}
											onMouseLeave={() => setHoveredId(null)}
											onClick={() =>
												actions.setDrillDown({
													id: n.id,
													title: n.label,
													subtitle: n.sublabel ?? "Cash Flow",
													totalCents: n.valueCents,
													kind:
														n.kind === "deficit"
															? "deficit"
															: n.kind === "savings"
																? "savings"
																: "expense",
													transactions: n.transactions,
												})
											}
											className={cn(
												"cursor-pointer transition-colors",
												hoveredId === n.id ? "bg-accent" : "hover:bg-muted/40",
											)}
										>
											<td className="px-4 py-2 font-medium">
												<span className="inline-flex items-center gap-2">
													<span
														className="size-2.5 shrink-0 rounded-full"
														style={{ backgroundColor: n.color }}
													/>
													<span>{n.label}</span>
													{n.sublabel && (
														<span className="text-[11px] font-normal text-muted-foreground">
															· {n.sublabel}
														</span>
													)}
												</span>
											</td>
											<td className="px-3 py-2 text-right font-mono font-semibold">
												{formatMoney(n.valueCents, state.hideAmounts)}
											</td>
											<td className="px-3 py-2 text-right font-mono text-muted-foreground">
												{formatPercent(n.percentOfFlow, state.hideAmounts)}
											</td>
											<td className="px-3 py-2 text-right font-mono text-muted-foreground">
												{n.transactions.length}
											</td>
											<td className="px-2 py-2 text-muted-foreground">
												<ChevronRight className="size-3.5" />
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}

					<ExcludedAccountingSummary
						cashFlow={cashFlow}
						mode={state.mode}
						hideAmounts={state.hideAmounts}
					/>
				</div>

				{/* Right Conservation Equation & Edge-Case Rail */}
				<aside
					className={cn(
						"shrink-0 space-y-4 border-border bg-muted/20 p-4 text-xs",
						isMobile
							? "rounded-xl border"
							: "w-full border-t lg:w-72 lg:border-t-0 lg:border-l",
					)}
				>
					<div>
						<div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
							Flow Conservation
						</div>
						<div className="mt-2 space-y-2 rounded-xl border border-border bg-card p-3">
							<div className="flex items-center justify-between">
								<span className="text-muted-foreground">Total Income</span>
								<span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
									{formatMoney(cashFlow.totalIncomeCents, state.hideAmounts)}
								</span>
							</div>
							{cashFlow.isDeficit && (
								<div className="flex items-center justify-between text-rose-600 dark:text-rose-400">
									<span>+ Deficit Bridge</span>
									<span className="font-mono font-semibold">
										{formatMoney(cashFlow.deficitCents, state.hideAmounts)}
									</span>
								</div>
							)}
							<div className="h-px bg-border" />
							<div className="flex items-center justify-between">
								<span className="text-muted-foreground">Total Expenses</span>
								<span className="font-mono font-semibold">
									{formatMoney(cashFlow.totalExpenseCents, state.hideAmounts)}
								</span>
							</div>
							{!cashFlow.isDeficit && (
								<div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400">
									<span>+ Net Savings</span>
									<span className="font-mono font-semibold">
										{formatMoney(cashFlow.surplusCents, state.hideAmounts)}
									</span>
								</div>
							)}
							<div className="h-px bg-border" />
							<div className="flex items-center justify-between font-semibold">
								<span>Balanced Pool</span>
								<span className="font-mono">
									{formatMoney(cashFlow.totalFlowCents, state.hideAmounts)}
								</span>
							</div>
						</div>
					</div>

					{/* Savings Rate & Period Delta */}
					<div className="rounded-xl border border-border bg-card p-3">
						<div className="flex items-center justify-between">
							<span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
								Savings Rate
							</span>
							<DeltaPill
								deltaText={`${cashFlow.comparison.savingsRateDeltaPts > 0 ? "+" : ""}${cashFlow.comparison.savingsRateDeltaPts.toFixed(1)}pt`}
								isPositive={cashFlow.comparison.savingsRateDeltaPts >= 0}
							/>
						</div>
						<div
							className={cn(
								"mt-1 font-mono text-2xl font-bold",
								cashFlow.savingsRatePct < 0
									? "text-rose-600 dark:text-rose-400"
									: "text-emerald-600 dark:text-emerald-400",
							)}
						>
							{formatPercent(cashFlow.savingsRatePct, state.hideAmounts)}
						</div>
						<div className="text-[11px] text-muted-foreground">
							{cashFlow.comparison.label}
						</div>
					</div>

					{/* Spend from Goal Toggle (Forecast Mode) */}
					{state.mode === "forecast" && (
						<div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
							<label className="flex cursor-pointer items-start gap-2">
								<input
									type="checkbox"
									checked={state.filters.includeSpendFromGoal}
									onChange={actions.toggleSpendFromGoal}
									className="mt-0.5"
								/>
								<div>
									<div className="font-semibold text-foreground">
										Include Spend from Goal
									</div>
									<p className="mt-0.5 text-[11px] text-muted-foreground">
										Excluded by default so one-off goal redemptions (e.g.{" "}
										{formatMoney(185000, state.hideAmounts)} Europe Trip) don’t
										distort monthly savings rate.
									</p>
								</div>
							</label>
						</div>
					)}

					{/* Positive Inflow Categories */}
					{cashFlow.positiveInflowCategories.length > 0 && (
						<div className="space-y-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
							<div className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
								<Sparkles className="size-3.5" />
								Positive Inflow Categories
							</div>
							<p className="text-[11px] text-muted-foreground">
								Excluded from expense bands; click to inspect net refunds:
							</p>
							<div className="space-y-1 pt-1">
								{cashFlow.positiveInflowCategories.map((cat) => (
									<button
										key={cat.categoryId}
										type="button"
										onClick={() =>
											actions.setDrillDown({
												id: `pos:${cat.categoryId}`,
												title: `${cat.categoryName} (Positive Inflow)`,
												subtitle: `${cat.categoryGroupName} · Net refund`,
												totalCents: cat.netCents,
												kind: "positive-inflow",
												transactions: cat.transactions,
											})
										}
										className="flex w-full items-center justify-between rounded-lg border border-emerald-500/30 bg-background px-2.5 py-1.5 text-left font-medium hover:bg-emerald-500/10"
									>
										<span>{cat.categoryName}</span>
										<span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
											{formatMoney(cat.netCents, state.hideAmounts, {
												signed: true,
											})}
										</span>
									</button>
								))}
							</div>
						</div>
					)}
				</aside>
			</div>

			{/* IDE-Style Bottom Split Transaction Drill-Down Drawer */}
			{state.drillDown && (
				<div className="h-72 shrink-0 border-t-2 border-primary/40 bg-card shadow-2xl">
					<DrillDownTransactionList
						selection={state.drillDown}
						hideAmounts={state.hideAmounts}
						onClose={() => actions.setDrillDown(null)}
						onOpenRegister={() =>
							actions.notify("Opened filtered All Accounts register")
						}
					/>
				</div>
			)}
		</div>
	);
}

/* ============================================================================
 * VARIANT C: FOCUS STREAM DASHBOARD (FULL-WIDTH REORDERABLE BANDS + TOP DOCK)
 * ============================================================================ */
function SortableStreamBand({
	widget,
	showControls,
	state,
	actions,
	isMobile,
}: {
	widget: DashboardWidgetConfig;
	showControls: boolean;
	state: CashFlowPrototypeState;
	actions: CashFlowPrototypeActions;
	isMobile: boolean;
}) {
	const {
		attributes,
		listeners,
		setNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable({ id: widget.id });

	const style = {
		transform: CSS.Transform.toString(transform),
		transition,
	};

	return (
		<section
			ref={setNodeRef}
			style={style}
			className={cn(
				"rounded-2xl border border-border bg-card transition-shadow",
				isDragging && "z-30 shadow-xl ring-2 ring-primary/40",
			)}
		>
			<div
				className={cn(
					"grid gap-4 p-4",
					isMobile
						? "grid-cols-1"
						: "grid-cols-1 md:grid-cols-12 md:items-start",
				)}
			>
				{/* Left Band Anchor + Always-Ready Drag Handle */}
				<div
					className={cn(
						"flex items-start justify-between gap-2",
						!isMobile &&
							"md:col-span-4 md:border-r md:border-border/60 md:pr-4",
					)}
				>
					<div className="flex items-start gap-2">
						<button
							type="button"
							{...attributes}
							{...listeners}
							aria-label={`Drag ${widget.label} band`}
							className="mt-0.5 cursor-grab rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground active:cursor-grabbing"
							title="Drag vertically to reorder stream"
						>
							<GripVertical className="size-4" />
						</button>
						<div>
							<h2 className="text-sm font-semibold">{widget.label}</h2>
							<p className="mt-0.5 text-[11px] text-muted-foreground">
								{widget.description}
							</p>
						</div>
					</div>
					{showControls && (
						<Button
							size="icon-xs"
							variant="ghost"
							onClick={() => actions.toggleWidgetVisibility(widget.id)}
							title={`Hide ${widget.label}`}
						>
							<EyeOff className="size-3.5" />
						</Button>
					)}
				</div>

				{/* Right Band Content */}
				<div className={cn(!isMobile && "md:col-span-8")}>
					<DashboardWidgetBody
						widgetId={widget.id}
						state={state}
						actions={actions}
					/>
				</div>
			</div>
		</section>
	);
}

function DashboardVariantC({
	state,
	actions,
}: {
	state: CashFlowPrototypeState;
	actions: CashFlowPrototypeActions;
}) {
	const [dockOpen, setDockOpen] = useState(true);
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
			className={cn("mx-auto max-w-5xl space-y-4", isMobile ? "p-3" : "p-6")}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div>
					<h1 className="text-xl font-semibold tracking-tight">Focus Stream</h1>
					<p className="text-xs text-muted-foreground">
						Full-width horizontal bands — zero grid reflow jump when dragging ·
						Drag any <GripVertical className="inline size-3" /> handle directly
					</p>
				</div>
				<Button
					size="sm"
					variant={dockOpen ? "default" : "outline"}
					onClick={() => setDockOpen((v) => !v)}
					className="gap-1.5"
				>
					<SlidersHorizontal className="size-3.5" />
					{dockOpen ? "Hide Widget Dock" : "Widget Dock"}
				</Button>
			</div>

			{/* Pinned Top Customization Dock (1-tap visibility chips + reset) */}
			{dockOpen && (
				<div className="rounded-2xl border border-border bg-muted/35 p-3 text-xs">
					<div className="mb-2 flex flex-wrap items-center justify-between gap-2">
						<span className="font-semibold">
							Toggle Widgets ({visibleWidgets.length} of{" "}
							{eligibleWidgets.length} shown · {state.role} personal layout)
						</span>
						<div className="flex items-center gap-1.5">
							<Button
								size="xs"
								variant="ghost"
								onClick={actions.resetWidgetsToModeDefaults}
								className="gap-1"
							>
								<RotateCcw className="size-3" /> Reset Mode Defaults
							</Button>
							<Button
								size="icon-xs"
								variant="ghost"
								onClick={() => setDockOpen(false)}
								aria-label="Close dock"
							>
								<X className="size-3.5" />
							</Button>
						</div>
					</div>
					<div className="flex flex-wrap gap-1.5">
						{eligibleWidgets.map((w) => (
							<button
								key={w.id}
								type="button"
								onClick={() => actions.toggleWidgetVisibility(w.id)}
								className={cn(
									"inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
									w.visible
										? "border-primary bg-primary text-primary-foreground"
										: "border-border bg-background text-muted-foreground hover:text-foreground",
								)}
							>
								{w.visible ? (
									<Eye className="size-3" />
								) : (
									<EyeOff className="size-3" />
								)}
								{w.label}
							</button>
						))}
					</div>
				</div>
			)}

			{/* Uniform Vertical Sortable Stream */}
			<DndContext
				sensors={sensors}
				collisionDetection={closestCenter}
				onDragEnd={handleDragEnd}
			>
				<SortableContext
					items={visibleWidgets.map((w) => w.id)}
					strategy={verticalListSortingStrategy}
				>
					<div className="space-y-3">
						{visibleWidgets.map((w) => (
							<SortableStreamBand
								key={w.id}
								widget={w}
								showControls={dockOpen}
								state={state}
								actions={actions}
								isMobile={isMobile}
							/>
						))}
					</div>
				</SortableContext>
			</DndContext>

			{visibleWidgets.length === 0 && (
				<div className="rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
					All widgets hidden. Toggle one back on in the Widget Dock above or
					reset to mode defaults.
				</div>
			)}
		</div>
	);
}
