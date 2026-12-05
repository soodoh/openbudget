/**
 * THROWAWAY PROTOTYPE VARIANT B — do not merge to main.
 * Variant B: "Filter Rail Workbench & Executive Brief"
 * - Cash Flow Sankey: Persistent left Saved Reports + Filter Rail, slim top KPI ribbon
 *   (maximizing vertical space for Sankey), cross-highlighted Flow Breakdown Table below
 *   the diagram, right-docked non-modal Transaction Inspector, and Step-Through Column
 *   Explorer on mobile.
 * - Dashboard: Asymmetric Executive Brief (Pinned Hero Financial Pulse strip + 65/35
 *   editorial columns) customized via a compact live @dnd-kit Sortable Checklist popover
 *   (no separate Edit Mode chrome on the dashboard cards).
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
	GripVertical,
	ListFilter,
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
	MobileColumnStepExplorer,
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
import { cn } from "@/lib/utils";

interface VariantProps {
	state: CashFlowPrototypeState;
	cashFlow: CashFlowComputation;
	actions: CashFlowPrototypeActions;
}

export function CashFlowVariantB({ state, cashFlow, actions }: VariantProps) {
	if (state.surface === "dashboard") {
		return <DashboardVariantB state={state} actions={actions} />;
	}
	return <SankeyVariantB state={state} cashFlow={cashFlow} actions={actions} />;
}

/* ============================================================================
 * VARIANT B: 3-ZONE ANALYTICAL WORKBENCH (PERSISTENT FILTER RAIL + DOCKED INSPECTOR)
 * ============================================================================ */
function SankeyVariantB({ state, cashFlow, actions }: VariantProps) {
	const [hoveredId, setHoveredId] = useState<string | null>(null);
	const [mobileRailOpen, setMobileRailOpen] = useState(false);
	const [saveName, setSaveName] = useState("");
	const isMobile = state.viewportPreview === "mobile";
	const activeFilterCount = countActiveFilters(state.filters, state.mode);

	const groupings: Array<{
		id: SankeyGrouping;
		label: string;
		forecastOnly?: boolean;
	}> = [
		{ id: "category-group", label: "Group" },
		{ id: "category", label: "Category" },
		{ id: "group-to-category", label: "Group → Cat" },
		{ id: "flex-bucket", label: "Flex Bucket", forecastOnly: true },
	];

	const presets: Array<{ id: DatePreset; label: string }> = [
		{ id: "this-month", label: "Mar (Surplus)" },
		{ id: "last-month", label: "Feb (Deficit)" },
		{ id: "last-3-months", label: "Last 3 Mo" },
		{ id: "ytd", label: "YTD" },
	];

	const railContent = (
		<div className="space-y-4 p-3.5 text-xs">
			{/* Saved Reports */}
			<div className="space-y-1.5">
				<div className="flex items-center justify-between">
					<span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
						<Bookmark className="size-3" /> Saved Reports
					</span>
					{state.role === "viewer" && (
						<span className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground">
							<Lock className="size-2.5" /> Read-only
						</span>
					)}
				</div>
				<div className="space-y-1">
					{state.savedReports.map((sr) => {
						const active = state.activeSavedReportId === sr.id;
						return (
							<div
								key={sr.id}
								className={cn(
									"group flex items-center justify-between rounded-lg px-2 py-1.5 transition-colors",
									active
										? "bg-primary text-primary-foreground"
										: "hover:bg-muted",
								)}
							>
								<button
									type="button"
									onClick={() => actions.selectSavedReport(sr.id)}
									className="min-w-0 flex-1 text-left"
								>
									<div className="truncate font-medium">{sr.name}</div>
								</button>
								{state.role !== "viewer" && sr.id.startsWith("sr-custom-") && (
									<button
										type="button"
										onClick={() => actions.deleteSavedReport(sr.id)}
										className="ml-1 opacity-70 hover:opacity-100"
										aria-label={`Delete ${sr.name}`}
									>
										<Trash2 className="size-3" />
									</button>
								)}
							</div>
						);
					})}
				</div>
				{state.role !== "viewer" && (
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
							placeholder="Save current view…"
							className="h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-[11px] outline-none focus:ring-1 focus:ring-ring"
						/>
						<Button
							size="icon-xs"
							type="submit"
							variant="outline"
							title="Save report"
						>
							<Plus className="size-3.5" />
						</Button>
					</form>
				)}
			</div>

			<div className="h-px bg-border" />

			{/* Date Window */}
			<div className="space-y-1.5">
				<div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
					Date Window
				</div>
				<div className="grid grid-cols-2 gap-1">
					{presets.map((p) => (
						<button
							key={p.id}
							type="button"
							onClick={() => actions.setPreset(p.id)}
							className={cn(
								"rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
								state.filters.preset === p.id
									? "border-primary bg-primary text-primary-foreground"
									: "border-border bg-background hover:bg-muted",
							)}
						>
							{p.label}
						</button>
					))}
				</div>
				<div className="grid grid-cols-2 gap-1 pt-1">
					<input
						type="date"
						aria-label="Start date"
						value={state.filters.startDate}
						onChange={(e) =>
							actions.setCustomDates(e.target.value, state.filters.endDate)
						}
						className="h-7 rounded border border-input bg-background px-1 font-mono text-[10px]"
					/>
					<input
						type="date"
						aria-label="End date"
						value={state.filters.endDate}
						onChange={(e) =>
							actions.setCustomDates(state.filters.startDate, e.target.value)
						}
						className="h-7 rounded border border-input bg-background px-1 font-mono text-[10px]"
					/>
				</div>
			</div>

			<div className="h-px bg-border" />

			{/* Include / Exclude Groups */}
			<div className="space-y-2">
				<div className="flex items-center justify-between">
					<span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
						Category Groups
					</span>
					{activeFilterCount > 0 && (
						<button
							type="button"
							onClick={actions.clearAllFilters}
							className="text-[10px] font-medium text-primary hover:underline"
						>
							Reset ({activeFilterCount})
						</button>
					)}
				</div>
				<div className="space-y-1">
					{ALL_CATEGORY_GROUPS.map((g) => {
						const inc = state.filters.categoryGroups.include.includes(g.id);
						const exc = state.filters.categoryGroups.exclude.includes(g.id);
						return (
							<div
								key={g.id}
								className="flex items-center justify-between gap-1 rounded-md border border-border/70 bg-background px-2 py-1"
							>
								<span
									className={cn(
										"flex items-center gap-1.5 truncate text-[11px]",
										exc && "text-muted-foreground line-through",
									)}
								>
									<span
										className="size-2 shrink-0 rounded-full"
										style={{ backgroundColor: g.color }}
									/>
									{g.name}
								</span>
								<div className="flex items-center gap-0.5 text-[10px]">
									<button
										type="button"
										onClick={() =>
											actions.toggleIncludeExclude(
												"categoryGroups",
												g.id,
												"include",
											)
										}
										className={cn(
											"rounded px-1.5 py-0.5 font-medium",
											inc
												? "bg-blue-600 text-white"
												: "bg-muted text-muted-foreground hover:text-foreground",
										)}
									>
										is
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
										className={cn(
											"rounded px-1.5 py-0.5 font-medium",
											exc
												? "bg-rose-600 text-white"
												: "bg-muted text-muted-foreground hover:text-foreground",
										)}
									>
										not
									</button>
								</div>
							</div>
						);
					})}
				</div>
			</div>

			{/* Accounts, Members, Tags */}
			<div className="space-y-1.5">
				<div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
					Accounts & Members
				</div>
				<div className="flex flex-wrap gap-1">
					{ACCOUNTS_META.map((a) => {
						const exc = state.filters.accounts.exclude.includes(a.id);
						const inc = state.filters.accounts.include.includes(a.id);
						return (
							<button
								key={a.id}
								type="button"
								onClick={() =>
									actions.toggleIncludeExclude("accounts", a.id, "include")
								}
								onContextMenu={(e) => {
									e.preventDefault();
									actions.toggleIncludeExclude("accounts", a.id, "exclude");
								}}
								title="Click to include · Right-click to exclude"
								className={cn(
									"rounded border px-1.5 py-0.5 text-[10px]",
									inc && "border-blue-500 bg-blue-500/15 font-medium",
									exc && "border-rose-500 bg-rose-500/15 line-through",
									!inc && !exc && "border-border bg-background",
								)}
							>
								{a.name}
							</button>
						);
					})}
				</div>
				<div className="flex flex-wrap gap-1 pt-0.5">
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
									"rounded-full border px-2 py-0.5 text-[10px]",
									inc
										? "border-primary bg-primary text-primary-foreground"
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
									"rounded-full border px-2 py-0.5 text-[10px]",
									inc
										? "border-purple-500 bg-purple-500/15 text-purple-700 dark:text-purple-300"
										: "border-border bg-background text-muted-foreground",
								)}
							>
								#{tag}
							</button>
						);
					})}
				</div>
			</div>

			{/* Forecast Mode Controls */}
			{state.mode === "forecast" && (
				<div className="space-y-1.5 rounded-lg border border-blue-500/25 bg-blue-500/5 p-2.5">
					<div className="text-[10px] font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
						Forecast Mode Filters
					</div>
					<div className="flex flex-wrap gap-1">
						{ALL_FLEX_BUCKETS.map((b) => {
							const inc = state.filters.flexBuckets.include.includes(b);
							return (
								<button
									key={b}
									type="button"
									onClick={() =>
										actions.toggleIncludeExclude("flexBuckets", b, "include")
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
					<label className="flex cursor-pointer items-center gap-2 pt-1 text-[11px]">
						<input
							type="checkbox"
							checked={state.filters.includeSpendFromGoal}
							onChange={actions.toggleSpendFromGoal}
						/>
						<span>Include Spend from Goal</span>
					</label>
				</div>
			)}
		</div>
	);

	// Breakdown rows (all column 2 expense + savings nodes + deficit)
	const breakdownNodes = cashFlow.nodes.filter(
		(n) => n.column === 2 || n.kind === "deficit",
	);

	return (
		<div className="flex min-h-[calc(100vh-52px)]">
			{/* Persistent Left Filter & Saved Reports Rail (Desktop) */}
			{!isMobile && (
				<aside className="hidden w-64 shrink-0 overflow-y-auto border-r border-border bg-muted/20 lg:block">
					{railContent}
				</aside>
			)}

			{/* Center Analytical Stage */}
			<div className={cn("min-w-0 flex-1 space-y-4", isMobile ? "p-3" : "p-5")}>
				{/* Compact Header + Slim KPI Ribbon */}
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<h1 className="text-lg font-semibold">Cash Flow Workbench</h1>
						{isMobile && (
							<Button
								size="xs"
								variant="outline"
								onClick={() => setMobileRailOpen((v) => !v)}
								className="gap-1"
							>
								<Filter className="size-3" />
								Filters {activeFilterCount > 0 ? `(${activeFilterCount})` : ""}
							</Button>
						)}
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<div className="inline-flex rounded-lg border border-border bg-muted/60 p-0.5 text-xs">
							{groupings.map((g) => {
								const disabled = g.forecastOnly && state.mode === "zero-based";
								return (
									<button
										key={g.id}
										type="button"
										disabled={disabled}
										onClick={() => actions.setGrouping(g.id)}
										className={cn(
											"rounded-md px-2 py-1 font-medium transition-colors disabled:opacity-40",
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
						<ExportReportButton
							size="xs"
							hideAmounts={state.hideAmounts}
							rowCount={cashFlow.filteredTransactions.length}
							onExport={(fmt) =>
								actions.notify(`Exported filtered workbench as ${fmt}`)
							}
						/>
					</div>
				</div>

				{/* Collapsible Mobile Rail */}
				{isMobile && mobileRailOpen && (
					<div className="rounded-xl border border-border bg-muted/20">
						{railContent}
					</div>
				)}

				{/* Slim Single-Band KPI Ribbon */}
				<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-2.5 text-xs">
					<div className="flex items-center gap-2">
						<span className="text-muted-foreground">Income</span>
						<span className="font-mono text-sm font-bold text-emerald-600 dark:text-emerald-400">
							{formatMoney(cashFlow.totalIncomeCents, state.hideAmounts)}
						</span>
						<DeltaPill
							deltaText={`${cashFlow.comparison.incomeDeltaPct > 0 ? "+" : ""}${cashFlow.comparison.incomeDeltaPct}%`}
							isPositive={cashFlow.comparison.incomeDeltaPct >= 0}
						/>
					</div>
					<div className="hidden h-4 w-px bg-border sm:block" />
					<div className="flex items-center gap-2">
						<span className="text-muted-foreground">Expenses</span>
						<span className="font-mono text-sm font-bold">
							{formatMoney(cashFlow.totalExpenseCents, state.hideAmounts)}
						</span>
						<DeltaPill
							deltaText={`${cashFlow.comparison.expenseDeltaPct > 0 ? "+" : ""}${cashFlow.comparison.expenseDeltaPct}%`}
							isPositive={cashFlow.comparison.expenseDeltaPct >= 0}
							positiveGood={false}
						/>
					</div>
					<div className="hidden h-4 w-px bg-border sm:block" />
					<div className="flex items-center gap-2">
						<span className="text-muted-foreground">
							{cashFlow.isDeficit ? "Deficit" : "Net Savings"}
						</span>
						<span
							className={cn(
								"font-mono text-sm font-bold",
								cashFlow.isDeficit
									? "text-rose-600 dark:text-rose-400"
									: "text-emerald-600 dark:text-emerald-400",
							)}
						>
							{formatMoney(cashFlow.netCashFlowCents, state.hideAmounts, {
								signed: true,
							})}
						</span>
						<span className="font-mono text-[11px] text-muted-foreground">
							({formatPercent(cashFlow.savingsRatePct, state.hideAmounts)})
						</span>
					</div>
				</div>

				{/* Sankey Stage (Desktop) or Step-Through Column Explorer (Mobile) */}
				<div className="rounded-xl border border-border bg-card p-4">
					{isMobile ? (
						<MobileColumnStepExplorer
							cashFlow={cashFlow}
							hideAmounts={state.hideAmounts}
							onSelectDrillDown={actions.setDrillDown}
						/>
					) : (
						<CashFlowSankeyDiagram
							cashFlow={cashFlow}
							hideAmounts={state.hideAmounts}
							height={430}
							externalHoverId={hoveredId}
							onHoverIdChange={setHoveredId}
							onSelectDrillDown={actions.setDrillDown}
						/>
					)}
				</div>

				{/* Positive Inflow Callout */}
				<PositiveInflowCallout
					cashFlow={cashFlow}
					hideAmounts={state.hideAmounts}
					onSelectDrillDown={actions.setDrillDown}
					compact
				/>

				{/* Cross-Highlighted Flow Breakdown Table */}
				{!isMobile && (
					<div className="overflow-hidden rounded-xl border border-border bg-card">
						<div className="flex items-center justify-between border-b border-border px-3.5 py-2 text-xs">
							<span className="font-semibold">
								Flow Breakdown (hover row to highlight Sankey · click to
								inspect)
							</span>
							<span className="text-muted-foreground">
								{breakdownNodes.length} flows
							</span>
						</div>
						<table className="w-full text-left text-xs">
							<thead className="bg-muted/40 text-[10px] uppercase tracking-wider text-muted-foreground">
								<tr>
									<th className="px-3.5 py-2">Flow Node</th>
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
										<td className="px-3.5 py-2 font-medium">
											<span className="inline-flex items-center gap-2">
												<span
													className="size-2.5 rounded-full"
													style={{ backgroundColor: n.color }}
												/>
												{n.label}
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

				{/* Mobile inline drill-down panel */}
				{isMobile && state.drillDown && (
					<div className="overflow-hidden rounded-xl border border-border bg-card shadow-lg">
						<DrillDownTransactionList
							selection={state.drillDown}
							hideAmounts={state.hideAmounts}
							onClose={() => actions.setDrillDown(null)}
							onOpenRegister={() =>
								actions.notify("Navigated to filtered All Accounts register")
							}
						/>
					</div>
				)}
			</div>

			{/* Right-Docked Non-Modal Persistent Inspector Pane (Desktop) */}
			{!isMobile && state.drillDown && (
				<aside className="hidden w-96 shrink-0 border-l border-border bg-card xl:block">
					<div className="sticky top-[49px] h-[calc(100vh-49px)]">
						<DrillDownTransactionList
							selection={state.drillDown}
							hideAmounts={state.hideAmounts}
							onClose={() => actions.setDrillDown(null)}
							onOpenRegister={() =>
								actions.notify("Navigated to filtered All Accounts register")
							}
						/>
					</div>
				</aside>
			)}
		</div>
	);
}

/* ============================================================================
 * VARIANT B: ASYMMETRIC EXECUTIVE BRIEF DASHBOARD + POPOVER SORTABLE CHECKLIST
 * ============================================================================ */
function SortableChecklistRow({
	widget,
	onToggle,
}: {
	widget: DashboardWidgetConfig;
	onToggle: () => void;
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
		<div
			ref={setNodeRef}
			style={style}
			className={cn(
				"flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-2.5 py-2 text-xs",
				isDragging && "z-40 shadow-md ring-2 ring-primary/40",
				!widget.visible && "opacity-60",
			)}
		>
			<div className="flex min-w-0 items-center gap-2">
				<button
					type="button"
					{...attributes}
					{...listeners}
					aria-label={`Reorder ${widget.label}`}
					className="cursor-grab rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground active:cursor-grabbing"
				>
					<GripVertical className="size-3.5" />
				</button>
				<span className="truncate font-medium">{widget.label}</span>
			</div>
			<button
				type="button"
				onClick={onToggle}
				className={cn(
					"inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium",
					widget.visible
						? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
						: "bg-muted text-muted-foreground",
				)}
			>
				{widget.visible ? (
					<Eye className="size-3" />
				) : (
					<EyeOff className="size-3" />
				)}
				{widget.visible ? "On" : "Off"}
			</button>
		</div>
	);
}

function DashboardVariantB({
	state,
	actions,
}: {
	state: CashFlowPrototypeState;
	actions: CashFlowPrototypeActions;
}) {
	const [layoutPopoverOpen, setLayoutPopoverOpen] = useState(false);
	const isMobile = state.viewportPreview === "mobile";

	const sensors = useSensors(
		useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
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

	// Split visible widgets into 65% primary stream and 35% right brief column based on user order
	const primaryIds = new Set<DashboardWidgetId>([
		"budget-snapshot",
		"cash-flow",
		"recent-transactions",
		"net-worth",
	]);
	const mainColumn = visibleWidgets.filter((w) => primaryIds.has(w.id));
	const sideColumn = visibleWidgets.filter((w) => !primaryIds.has(w.id));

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
			className={cn("mx-auto max-w-6xl space-y-5", isMobile ? "p-3" : "p-6")}
		>
			{/* Header + Popover Layout Customizer (No Edit Mode clutter on cards!) */}
			<div className="relative flex flex-wrap items-center justify-between gap-2">
				<div>
					<h1 className="text-xl font-semibold tracking-tight">
						Executive Brief
					</h1>
					<p className="text-xs text-muted-foreground">
						Editorial 65/35 layout · Customize order & visibility from the live
						checklist
					</p>
				</div>

				<div className="relative">
					<Button
						size="sm"
						variant={layoutPopoverOpen ? "default" : "outline"}
						onClick={() => setLayoutPopoverOpen((v) => !v)}
						className="gap-1.5"
					>
						<SlidersHorizontal className="size-3.5" />
						Layout & Widgets ({visibleWidgets.length}/{eligibleWidgets.length})
					</Button>

					{layoutPopoverOpen && (
						<div className="absolute right-0 z-40 mt-2 w-80 rounded-xl border border-border bg-popover p-3 shadow-2xl">
							<div className="mb-2 flex items-center justify-between">
								<div className="flex items-center gap-1.5 text-xs font-semibold">
									<ListFilter className="size-3.5" />
									Drag to Reorder · Toggle Visibility
								</div>
								<Button
									size="icon-xs"
									variant="ghost"
									onClick={() => setLayoutPopoverOpen(false)}
								>
									<X className="size-3.5" />
								</Button>
							</div>
							<p className="mb-2.5 text-[11px] text-muted-foreground">
								Saved per-user for this Budget ({state.role} can personalize).
							</p>
							<DndContext
								sensors={sensors}
								collisionDetection={closestCenter}
								onDragEnd={handleDragEnd}
							>
								<SortableContext
									items={eligibleWidgets.map((w) => w.id)}
									strategy={verticalListSortingStrategy}
								>
									<div className="space-y-1.5">
										{eligibleWidgets.map((w) => (
											<SortableChecklistRow
												key={w.id}
												widget={w}
												onToggle={() => actions.toggleWidgetVisibility(w.id)}
											/>
										))}
									</div>
								</SortableContext>
							</DndContext>
							<div className="mt-3 flex justify-between border-t border-border pt-2">
								<Button
									size="xs"
									variant="ghost"
									onClick={actions.resetWidgetsToModeDefaults}
									className="gap-1"
								>
									<RotateCcw className="size-3" /> Mode Defaults
								</Button>
								<Button size="xs" onClick={() => setLayoutPopoverOpen(false)}>
									Done
								</Button>
							</div>
						</div>
					)}
				</div>
			</div>

			{/* Pinned Full-Width Hero Financial Pulse Strip */}
			<div className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:grid-cols-3">
				<div>
					<div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
						{state.mode === "forecast" ? "Left to Budget" : "Ready to Assign"}
					</div>
					<div className="mt-0.5 font-mono text-xl font-bold">
						{formatMoney(
							state.mode === "forecast" ? 68500 : 42000,
							state.hideAmounts,
						)}
					</div>
					<div className="text-[11px] text-muted-foreground">
						{state.mode === "forecast"
							? "Flex Budget under pace"
							: "1 overspent · 3 underfunded"}
					</div>
				</div>
				<div className="sm:border-l sm:border-border sm:pl-4">
					<div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
						Net Worth (All Families)
					</div>
					<div className="mt-0.5 font-mono text-xl font-bold">
						{formatMoney(18465000, state.hideAmounts)}
					</div>
					<div className="text-[11px] text-emerald-600 dark:text-emerald-400">
						{formatMoney(482000, state.hideAmounts, { signed: true })} last 30d
					</div>
				</div>
				<div className="sm:border-l sm:border-border sm:pl-4">
					<div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
						Mar Cash Flow Pulse
					</div>
					<div className="mt-0.5 flex items-baseline gap-2">
						<span className="font-mono text-xl font-bold text-emerald-600 dark:text-emerald-400">
							{formatMoney(263000, state.hideAmounts, { signed: true })}
						</span>
						<button
							type="button"
							onClick={() => actions.setSurface("reports")}
							className="text-[11px] font-medium text-primary underline-offset-2 hover:underline"
						>
							Open Sankey →
						</button>
					</div>
					<div className="text-[11px] text-muted-foreground">
						Savings rate {formatPercent(27.8, state.hideAmounts)}
					</div>
				</div>
			</div>

			{/* Asymmetric 65 / 35 Editorial Layout */}
			<div
				className={cn(
					"grid gap-6",
					isMobile ? "grid-cols-1" : "grid-cols-1 lg:grid-cols-12",
				)}
			>
				{/* Main 65% Column (8 cols) */}
				<div className={cn("space-y-5", !isMobile && "lg:col-span-8")}>
					{mainColumn.map((w) => (
						<section
							key={w.id}
							className="border-b border-border/80 pb-5 last:border-b-0"
						>
							<div className="mb-3 flex items-center justify-between">
								<h2 className="text-sm font-semibold tracking-tight">
									{w.label}
								</h2>
								<Badge variant="secondary" className="text-[10px]">
									Primary
								</Badge>
							</div>
							<DashboardWidgetBody
								widgetId={w.id}
								state={state}
								actions={actions}
							/>
						</section>
					))}
				</div>

				{/* Secondary 35% Sidebar Column (4 cols) */}
				<div className={cn("space-y-4", !isMobile && "lg:col-span-4")}>
					{sideColumn.map((w) => (
						<section
							key={w.id}
							className="rounded-xl border border-border bg-muted/25 p-4"
						>
							<h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
								{w.label}
							</h2>
							<DashboardWidgetBody
								widgetId={w.id}
								state={state}
								actions={actions}
								dense
							/>
						</section>
					))}
				</div>
			</div>
		</div>
	);
}
