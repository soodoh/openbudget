/**
 * THROWAWAY PROTOTYPE SHARED CHROME & WIDGET BODIES — do not merge to main.
 * Provides the realistic OpenBudget workspace shell (new nav from #31),
 * prototype scenario toggles, drill-down transaction list, and inner Dashboard widget views.
 */
import {
	AlertTriangle,
	ArrowDownRight,
	ArrowUpRight,
	BarChart3,
	CalendarClock,
	CheckCircle2,
	Clock,
	Download,
	ExternalLink,
	Eye,
	EyeOff,
	Landmark,
	LayoutDashboard,
	Lock,
	Monitor,
	PieChart,
	RotateCcw,
	Search,
	Settings,
	Shield,
	Smartphone,
	Sparkles,
	Target,
	TrendingUp,
	Wallet,
	X,
} from "lucide-react";
import { useState } from "react";
import {
	ACCOUNTS_META,
	CASH_FLOW_TREND_SERIES,
	type CashFlowComputation,
	type CashFlowPrototypeActions,
	type CashFlowPrototypeState,
	type DashboardWidgetId,
	type DrillDownSelection,
	GOALS_SUMMARY,
	NET_WORTH_SERIES,
	PROTO_TRANSACTIONS,
	RECURRING_ITEMS,
} from "@/components/reports/prototype-cashflow-data";
import {
	formatMoney,
	formatPercent,
} from "@/components/reports/prototype-cashflow-sankey";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/* ============================================================================
 * WORKSPACE CHROME (NEW NAV + PROTOTYPE SCENARIO BAR)
 * ============================================================================ */
export function PrototypeCashFlowChrome({
	state,
	actions,
	children,
}: {
	state: CashFlowPrototypeState;
	actions: CashFlowPrototypeActions;
	children: React.ReactNode;
}) {
	const defaultLanding =
		state.defaultLandingOverride === "auto"
			? state.mode === "forecast"
				? "dashboard"
				: "budget"
			: state.defaultLandingOverride;

	const navItems = [
		{
			id: "dashboard",
			label: "Dashboard",
			icon: LayoutDashboard,
			active: state.surface === "dashboard",
			isDefault: defaultLanding === "dashboard",
			interactive: true,
			onClick: () => actions.setSurface("dashboard"),
		},
		{
			id: "budget",
			label: "Budget",
			icon: Wallet,
			active: false,
			isDefault: defaultLanding === "budget",
			interactive: false,
			onClick: () =>
				actions.notify(
					"Budget surface validated in #34 (switch to Dashboard or Reports here)",
				),
		},
		{
			id: "recurring",
			label: "Recurring",
			icon: CalendarClock,
			active: false,
			isDefault: false,
			interactive: false,
			onClick: () =>
				actions.notify(
					"Recurring calendar shares Scheduled Transactions with the Dashboard widget",
				),
		},
		{
			id: "reports",
			label: "Reports",
			icon: BarChart3,
			active: state.surface === "reports",
			isDefault: false,
			interactive: true,
			onClick: () => actions.setSurface("reports"),
		},
		{
			id: "accounts",
			label: "All Accounts",
			icon: Landmark,
			active: false,
			isDefault: false,
			interactive: false,
			onClick: () =>
				actions.notify("All Accounts register (drill-down links target here)"),
		},
		{
			id: "settings",
			label: "Settings",
			icon: Settings,
			active: false,
			isDefault: false,
			interactive: false,
			onClick: () =>
				actions.notify("Budget Settings & Saved Default Landing Tab"),
		},
	];

	const isMobileSim = state.viewportPreview === "mobile";

	return (
		<div className="flex min-h-screen flex-col bg-background text-foreground">
			{/* Top Prototype Control Strip */}
			<header className="sticky top-0 z-40 border-b border-border bg-card/95 backdrop-blur-md">
				<div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
					<div className="flex flex-wrap items-center gap-2">
						<span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
							#37 Prototype
						</span>

						{/* Surface Switcher */}
						<div className="inline-flex rounded-lg border border-border bg-muted/60 p-0.5">
							<button
								type="button"
								onClick={() => actions.setSurface("reports")}
								className={cn(
									"inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors",
									state.surface === "reports"
										? "bg-background text-foreground shadow-xs"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								<BarChart3 className="size-3.5" />
								Cash Flow Sankey
							</button>
							<button
								type="button"
								onClick={() => actions.setSurface("dashboard")}
								className={cn(
									"inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors",
									state.surface === "dashboard"
										? "bg-background text-foreground shadow-xs"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								<LayoutDashboard className="size-3.5" />
								Dashboard
							</button>
						</div>

						{/* Budget Mode Toggle */}
						<div className="inline-flex rounded-lg border border-border bg-muted/60 p-0.5">
							<button
								type="button"
								onClick={() => actions.setMode("forecast")}
								className={cn(
									"rounded-md px-2 py-1 font-medium transition-colors",
									state.mode === "forecast"
										? "bg-blue-600 text-white shadow-xs"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								Forecast Mode
							</button>
							<button
								type="button"
								onClick={() => actions.setMode("zero-based")}
								className={cn(
									"rounded-md px-2 py-1 font-medium transition-colors",
									state.mode === "zero-based"
										? "bg-emerald-600 text-white shadow-xs"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								Zero-Based Mode
							</button>
						</div>

						{/* Role Toggle */}
						<div className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted/60 px-1.5 py-0.5">
							<Shield className="size-3 text-muted-foreground" />
							{(["owner", "editor", "viewer"] as const).map((r) => (
								<button
									key={r}
									type="button"
									onClick={() => actions.setRole(r)}
									className={cn(
										"rounded px-1.5 py-0.5 capitalize transition-colors",
										state.role === r
											? "bg-background font-semibold text-foreground shadow-xs"
											: "text-muted-foreground hover:text-foreground",
									)}
								>
									{r}
								</button>
							))}
						</div>
					</div>

					<div className="flex flex-wrap items-center gap-1.5">
						{/* Hide Amounts */}
						<Button
							size="xs"
							variant={state.hideAmounts ? "default" : "outline"}
							onClick={actions.toggleHideAmounts}
							className="gap-1.5"
						>
							{state.hideAmounts ? (
								<EyeOff className="size-3.5" />
							) : (
								<Eye className="size-3.5" />
							)}
							{state.hideAmounts ? "Amounts Hidden" : "Hide Amounts"}
						</Button>

						{/* Viewport Preview */}
						<div className="inline-flex rounded-lg border border-border bg-muted/60 p-0.5">
							<button
								type="button"
								onClick={() => actions.setViewportPreview("responsive")}
								className={cn(
									"inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium",
									state.viewportPreview === "responsive"
										? "bg-background text-foreground shadow-xs"
										: "text-muted-foreground",
								)}
								title="Full responsive desktop width"
							>
								<Monitor className="size-3" />
								Desktop
							</button>
							<button
								type="button"
								onClick={() => actions.setViewportPreview("mobile")}
								className={cn(
									"inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium",
									state.viewportPreview === "mobile"
										? "bg-background text-foreground shadow-xs"
										: "text-muted-foreground",
								)}
								title="Preview narrow 390px mobile web viewport"
							>
								<Smartphone className="size-3" />
								Mobile 390px
							</button>
						</div>

						{state.surface === "dashboard" && (
							<Button
								size="xs"
								variant={state.hasInvestments ? "outline" : "secondary"}
								onClick={actions.toggleHasInvestments}
								title="Toggle whether budget has ≥1 Investment Account"
							>
								Investments: {state.hasInvestments ? "Yes" : "0 Accts"}
							</Button>
						)}

						<Button
							size="xs"
							variant="ghost"
							onClick={actions.resetAll}
							title="Reset prototype state"
						>
							<RotateCcw className="size-3.5" />
						</Button>
					</div>
				</div>
			</header>

			{/* Main App Frame (Sidebar + Content) */}
			<div className="flex flex-1">
				{/* Realistic OpenBudget Sidebar (hidden during Mobile 390px simulation) */}
				{!isMobileSim && (
					<aside className="hidden w-56 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground md:flex">
						<div className="border-b border-sidebar-border p-3">
							<div className="flex items-center gap-2.5">
								<div className="flex size-8 items-center justify-center rounded-lg bg-primary text-xs font-bold text-primary-foreground">
									OB
								</div>
								<div className="min-w-0 flex-1">
									<div className="truncate text-sm font-semibold">
										Household Budget
									</div>
									<div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
										<span
											className={cn(
												"size-1.5 rounded-full",
												state.mode === "forecast"
													? "bg-blue-500"
													: "bg-emerald-500",
											)}
										/>
										{state.mode === "forecast"
											? "Forecast Mode"
											: "Zero-Based Mode"}
									</div>
								</div>
							</div>
						</div>

						<nav
							className="flex-1 space-y-1 p-2"
							aria-label="Workspace navigation"
						>
							<div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
								Workspace
							</div>
							{navItems.map((item) => {
								const Icon = item.icon;
								return (
									<button
										key={item.id}
										type="button"
										onClick={item.onClick}
										className={cn(
											"flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm transition-colors",
											item.active
												? "bg-sidebar-accent font-semibold text-sidebar-accent-foreground"
												: "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground",
											!item.interactive && "opacity-65",
										)}
									>
										<span className="flex items-center gap-2.5">
											<Icon className="size-4" />
											{item.label}
										</span>
										{item.isDefault && (
											<span className="rounded bg-muted px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
												Home
											</span>
										)}
									</button>
								);
							})}

							<div className="pt-4">
								<div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
									Budget Accounts
								</div>
								<div className="space-y-0.5">
									{ACCOUNTS_META.map((acc) => (
										<div
											key={acc.id}
											className="flex items-center justify-between rounded-md px-2.5 py-1.5 text-xs text-sidebar-foreground/80"
										>
											<span className="truncate">{acc.name}</span>
											<span
												className={cn(
													"font-mono text-[11px]",
													acc.balanceCents < 0
														? "text-rose-600 dark:text-rose-400"
														: "text-muted-foreground",
												)}
											>
												{formatMoney(acc.balanceCents, state.hideAmounts, {
													compact: true,
												})}
											</span>
										</div>
									))}
								</div>
							</div>
						</nav>

						{/* Default Landing Tab Override Control */}
						<div className="border-t border-sidebar-border p-3 text-[11px]">
							<div className="mb-1 font-medium text-muted-foreground">
								Default landing tab
							</div>
							<select
								value={state.defaultLandingOverride}
								onChange={(e) =>
									actions.setDefaultLandingOverride(
										e.target.value as "auto" | "dashboard" | "budget",
									)
								}
								className="w-full rounded-md border border-border bg-background px-2 py-1 text-xs"
							>
								<option value="auto">
									Mode default (
									{state.mode === "forecast" ? "Dashboard" : "Budget"})
								</option>
								<option value="dashboard">Always Dashboard</option>
								<option value="budget">Always Budget</option>
							</select>
						</div>
					</aside>
				)}

				{/* Main Workspace Area */}
				<main
					className={cn(
						"flex-1 pb-20",
						isMobileSim ? "flex justify-center bg-muted/40 py-6" : "min-w-0",
					)}
				>
					<div
						className={cn(
							isMobileSim
								? "w-[390px] overflow-hidden rounded-[28px] border-2 border-zinc-400/60 bg-background shadow-2xl dark:border-zinc-700"
								: "h-full w-full",
						)}
					>
						{isMobileSim && (
							<div className="flex items-center justify-between border-b border-border bg-card px-3 py-2 text-xs">
								<span className="font-semibold">
									{state.surface === "reports"
										? "Reports · Cash Flow"
										: "Dashboard"}
								</span>
								<div className="flex items-center gap-1">
									<button
										type="button"
										onClick={() => actions.setSurface("dashboard")}
										className={cn(
											"rounded px-2 py-0.5 text-[11px]",
											state.surface === "dashboard"
												? "bg-primary text-primary-foreground"
												: "text-muted-foreground",
										)}
									>
										Dashboard
									</button>
									<button
										type="button"
										onClick={() => actions.setSurface("reports")}
										className={cn(
											"rounded px-2 py-0.5 text-[11px]",
											state.surface === "reports"
												? "bg-primary text-primary-foreground"
												: "text-muted-foreground",
										)}
									>
										Reports
									</button>
								</div>
							</div>
						)}
						{children}
					</div>
				</main>
			</div>

			{/* Toast Feedback */}
			{state.toastMessage && (
				<div className="fixed top-14 right-4 z-50 rounded-lg border border-border bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-50 shadow-xl">
					{state.toastMessage}
				</div>
			)}
		</div>
	);
}

/* ============================================================================
 * EXPORT CSV / TSV BUTTON (RESPECTS HIDE AMOUNTS)
 * ============================================================================ */
export function ExportReportButton({
	hideAmounts,
	rowCount,
	onExport,
	size = "sm",
}: {
	hideAmounts: boolean;
	rowCount: number;
	onExport: (format: "CSV" | "TSV") => void;
	size?: "xs" | "sm";
}) {
	if (hideAmounts) {
		return (
			<Button
				size={size}
				variant="outline"
				disabled
				title="CSV/TSV report export is disabled while Hide Amounts is active"
				className="gap-1.5 opacity-60"
			>
				<Lock className="size-3.5" />
				Export Locked
			</Button>
		);
	}
	return (
		<div className="inline-flex items-center overflow-hidden rounded-lg border border-border">
			<button
				type="button"
				onClick={() => onExport("CSV")}
				className="inline-flex items-center gap-1.5 bg-background px-2.5 py-1 text-xs font-medium hover:bg-muted"
				title={`Export ${rowCount} filtered rows as CSV`}
			>
				<Download className="size-3.5" />
				CSV
			</button>
			<button
				type="button"
				onClick={() => onExport("TSV")}
				className="border-l border-border bg-background px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
				title={`Export ${rowCount} filtered rows as TSV`}
			>
				TSV
			</button>
		</div>
	);
}

/* ============================================================================
 * POSITIVE INFLOW CATEGORIES CALLOUT
 * ============================================================================ */
export function PositiveInflowCallout({
	cashFlow,
	hideAmounts,
	onSelectDrillDown,
	compact = false,
}: {
	cashFlow: CashFlowComputation;
	hideAmounts: boolean;
	onSelectDrillDown: (sel: DrillDownSelection) => void;
	compact?: boolean;
}) {
	if (cashFlow.positiveInflowCategories.length === 0) return null;

	return (
		<div
			className={cn(
				"rounded-xl border border-emerald-500/30 bg-emerald-500/5",
				compact ? "p-2.5" : "p-3.5",
			)}
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2 text-xs">
					<span className="inline-flex size-5 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
						<Sparkles className="size-3" />
					</span>
					<span className="font-semibold text-emerald-800 dark:text-emerald-300">
						Positive Inflow Categories
					</span>
					<span className="text-muted-foreground">
						Net-positive refund categories are excluded from Sankey expense
						bands per ADR-0002:
					</span>
				</div>
				<div className="flex flex-wrap items-center gap-1.5">
					{cashFlow.positiveInflowCategories.map((cat) => (
						<button
							key={cat.categoryId}
							type="button"
							onClick={() =>
								onSelectDrillDown({
									id: `pos:${cat.categoryId}`,
									title: `${cat.categoryName} (Positive Inflow)`,
									subtitle: `${cat.categoryGroupName} · Net refund exceeds spending in period`,
									totalCents: cat.netCents,
									kind: "positive-inflow",
									transactions: cat.transactions,
								})
							}
							className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-background px-2.5 py-1 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-500/10 dark:text-emerald-300"
						>
							<span>{cat.categoryName}</span>
							<span className="font-mono font-semibold">
								{formatMoney(cat.netCents, hideAmounts, { signed: true })}
							</span>
						</button>
					))}
				</div>
			</div>
		</div>
	);
}

/* ============================================================================
 * DRILL-DOWN TRANSACTION LIST (SHARED INNER VIEW FOR SHEET / DOCK / BOTTOM DRAWER)
 * ============================================================================ */
export function DrillDownTransactionList({
	selection,
	hideAmounts,
	onClose,
	onOpenRegister,
}: {
	selection: DrillDownSelection;
	hideAmounts: boolean;
	onClose: () => void;
	onOpenRegister: () => void;
}) {
	const [query, setQuery] = useState("");
	const filtered = selection.transactions.filter((tx) => {
		if (!query.trim()) return true;
		const q = query.toLowerCase();
		return (
			tx.payee.toLowerCase().includes(q) ||
			tx.categoryName.toLowerCase().includes(q) ||
			tx.accountName.toLowerCase().includes(q) ||
			tx.tags.some((t) => t.toLowerCase().includes(q))
		);
	});

	return (
		<div className="flex h-full flex-col">
			<div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
				<div className="min-w-0">
					<div className="flex items-center gap-2">
						<h3 className="truncate text-sm font-semibold">
							{selection.title}
						</h3>
						<Badge variant="secondary" className="font-mono text-[11px]">
							{formatMoney(selection.totalCents, hideAmounts, {
								signed: selection.kind === "positive-inflow",
							})}
						</Badge>
					</div>
					<p className="mt-0.5 text-xs text-muted-foreground">
						{selection.subtitle}
					</p>
				</div>
				<Button
					size="icon-xs"
					variant="ghost"
					onClick={onClose}
					aria-label="Close drill-down"
				>
					<X className="size-4" />
				</Button>
			</div>

			<div className="flex items-center justify-between gap-2 border-b border-border/70 px-4 py-2">
				<div className="relative flex-1">
					<Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
					<input
						type="text"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder="Filter drill-down rows…"
						className="h-7 w-full rounded-md border border-input bg-background pr-2 pl-8 text-xs outline-none focus:ring-2 focus:ring-ring"
					/>
				</div>
				<Button
					size="xs"
					variant="outline"
					onClick={onOpenRegister}
					className="gap-1"
				>
					Register <ExternalLink className="size-3" />
				</Button>
			</div>

			<div className="flex-1 divide-y divide-border/70 overflow-y-auto px-4">
				{filtered.length === 0 ? (
					<div className="py-8 text-center text-xs text-muted-foreground">
						No matching transactions.
					</div>
				) : (
					filtered.map((tx) => (
						<div
							key={tx.id}
							className="flex items-start justify-between gap-3 py-2.5 text-xs"
						>
							<div className="min-w-0 space-y-0.5">
								<div className="flex flex-wrap items-center gap-1.5">
									<span className="font-medium text-foreground">
										{tx.payee}
									</span>
									{tx.isSpendFromGoal && (
										<span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
											Goal: {tx.goalName}
										</span>
									)}
									{tx.reviewStatus === "needs-review" && (
										<span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-300">
											Needs Review
										</span>
									)}
								</div>
								<div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
									<span>{tx.date}</span>
									<span>·</span>
									<span>{tx.categoryName}</span>
									<span>·</span>
									<span>{tx.accountName}</span>
									<span>·</span>
									<span>{tx.member}</span>
									{tx.tags.map((tag) => (
										<span
											key={tag}
											className="rounded bg-muted px-1 py-0.2 text-[10px]"
										>
											#{tag}
										</span>
									))}
								</div>
								{tx.memo && (
									<p className="text-[11px] italic text-muted-foreground">
										{tx.memo}
									</p>
								)}
							</div>
							<div
								className={cn(
									"shrink-0 font-mono font-semibold",
									tx.amountCents > 0
										? "text-emerald-600 dark:text-emerald-400"
										: "text-foreground",
								)}
							>
								{formatMoney(tx.amountCents, hideAmounts, { signed: true })}
							</div>
						</div>
					))
				)}
			</div>
		</div>
	);
}

/* ============================================================================
 * ACCOUNTING EXCLUSION FOOTER PILL
 * ============================================================================ */
export function ExcludedAccountingSummary({
	cashFlow,
	mode,
	hideAmounts,
}: {
	cashFlow: CashFlowComputation;
	mode: CashFlowPrototypeState["mode"];
	hideAmounts: boolean;
}) {
	const ex = cashFlow.excludedCounts;
	return (
		<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
			<span className="font-medium text-foreground/80">
				Budget Accounts scope:
			</span>
			<span>Excluded {ex.transfers} transfer</span>
			<span>· {ex.ccPayments} CC payment</span>
			<span>· {ex.pending} pending</span>
			<span>· {ex.hidden} hidden</span>
			{mode === "forecast" && ex.spendFromGoal > 0 && (
				<span className="text-amber-700 dark:text-amber-400">
					· {ex.spendFromGoal} Spend from Goal (
					{formatMoney(ex.spendFromGoalCents, hideAmounts)}) hidden by default
				</span>
			)}
		</div>
	);
}

/* ============================================================================
 * DASHBOARD WIDGET INNER BODIES (MODE + ROLE + HIDE AMOUNTS AWARE)
 * ============================================================================ */
export function DashboardWidgetBody({
	widgetId,
	state,
	actions,
	dense = false,
}: {
	widgetId: DashboardWidgetId;
	state: CashFlowPrototypeState;
	actions: CashFlowPrototypeActions;
	dense?: boolean;
}) {
	const { mode, role, hideAmounts, reviewedTxIds } = state;
	const isViewer = role === "viewer";

	if (widgetId === "budget-snapshot") {
		if (mode === "zero-based") {
			return (
				<div className="space-y-3">
					<div className="flex flex-wrap items-baseline justify-between gap-2">
						<div>
							<div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
								Ready to Assign
							</div>
							<div className="font-mono text-2xl font-bold text-emerald-600 dark:text-emerald-400">
								{formatMoney(42000, hideAmounts)}
							</div>
						</div>
						{!isViewer && (
							<Button
								size="xs"
								onClick={() =>
									actions.notify("Auto-Assign triggered (prototype stub)")
								}
							>
								Auto-Assign
							</Button>
						)}
					</div>
					<div className="grid grid-cols-3 gap-2 text-xs">
						<div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2">
							<div className="text-[10px] text-muted-foreground">Overspent</div>
							<div className="mt-0.5 font-semibold text-rose-700 dark:text-rose-300">
								1 category
							</div>
						</div>
						<div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2">
							<div className="text-[10px] text-muted-foreground">
								Underfunded
							</div>
							<div className="mt-0.5 font-semibold text-amber-700 dark:text-amber-300">
								3 targets
							</div>
						</div>
						<div className="rounded-lg border border-border bg-muted/40 p-2">
							<div className="text-[10px] text-muted-foreground">
								Targets Met
							</div>
							<div className="mt-0.5 font-mono font-semibold">
								{hideAmounts ? "••%" : "78%"}
							</div>
						</div>
					</div>
				</div>
			);
		}

		// Forecast Mode Budget Snapshot
		const flexSpent = 164000;
		const flexBudget = 220000;
		const flexPct = Math.round((flexSpent / flexBudget) * 100);
		const dayOfMonthPct = 87; // Mar 27 / 31

		return (
			<div className="space-y-3">
				<div className="flex flex-wrap items-baseline justify-between gap-2">
					<div>
						<div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
							Left to Budget (Mar 2026)
						</div>
						<div className="font-mono text-2xl font-bold text-blue-600 dark:text-blue-400">
							{formatMoney(68500, hideAmounts)}
						</div>
					</div>
					<Badge variant="outline" className="text-[11px]">
						Flex Layout
					</Badge>
				</div>

				<div className="space-y-1.5">
					<div className="flex items-center justify-between text-xs">
						<span className="font-medium">Flex Budget Pacing</span>
						<span className="font-mono text-muted-foreground">
							{formatMoney(flexSpent, hideAmounts)} /{" "}
							{formatMoney(flexBudget, hideAmounts)}
						</span>
					</div>
					<div className="relative h-2.5 w-full rounded-full bg-muted">
						<div
							className="h-full rounded-full bg-blue-500"
							style={{ width: `${flexPct}%` }}
						/>
						{/* Day-of-month pacing tick */}
						<div
							className="absolute -top-0.5 h-3.5 w-0.5 rounded-full bg-foreground"
							style={{ left: `${dayOfMonthPct}%` }}
							title="Today (Day 27 of 31 — on pace)"
						/>
					</div>
					<div className="flex items-center justify-between text-[11px] text-muted-foreground">
						<span>Fixed: {formatMoney(343700, hideAmounts)}</span>
						<span className="text-emerald-600 dark:text-emerald-400">
							{hideAmounts ? "Under pace" : "$560 Flex remaining (under pace)"}
						</span>
					</div>
				</div>
			</div>
		);
	}

	if (widgetId === "net-worth") {
		const min = Math.min(...NET_WORTH_SERIES.map((p) => p.valueCents));
		const max = Math.max(...NET_WORTH_SERIES.map((p) => p.valueCents));
		const span = Math.max(1, max - min);
		const pts = NET_WORTH_SERIES.map((p, idx) => {
			const x = (idx / (NET_WORTH_SERIES.length - 1)) * 220;
			const y = 44 - ((p.valueCents - min) / span) * 34;
			return `${x},${y}`;
		}).join(" ");

		return (
			<div className="space-y-3">
				<div className="flex items-baseline justify-between gap-2">
					<div>
						<div className="font-mono text-2xl font-bold">
							{formatMoney(18465000, hideAmounts)}
						</div>
						<div className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
							<ArrowUpRight className="size-3.5" />
							{formatMoney(482000, hideAmounts, { signed: true })} (
							{hideAmounts ? "••%" : "+2.7%"} · 30d)
						</div>
					</div>
					<svg
						viewBox="0 0 220 50"
						className="h-12 w-36 overflow-visible"
						aria-label="Net worth 6 month trend"
					>
						<polyline
							fill="none"
							stroke="#10b981"
							strokeWidth="2.2"
							strokeLinecap="round"
							strokeLinejoin="round"
							points={pts}
						/>
					</svg>
				</div>
				{!dense && (
					<div className="grid grid-cols-4 gap-1.5 text-[11px]">
						{[
							{ label: "Budget", val: 1840000 },
							{ label: "Invest", val: 14281000 },
							{ label: "Tracking", val: 5200000 },
							{ label: "Loans", val: -2856000 },
						].map((f) => (
							<div key={f.label} className="rounded-md bg-muted/50 px-2 py-1">
								<div className="text-[10px] text-muted-foreground">
									{f.label}
								</div>
								<div className="font-mono font-medium">
									{formatMoney(f.val, hideAmounts, { compact: true })}
								</div>
							</div>
						))}
					</div>
				)}
			</div>
		);
	}

	if (widgetId === "cash-flow") {
		const maxVal = Math.max(
			...CASH_FLOW_TREND_SERIES.flatMap((d) => [d.incomeCents, d.expenseCents]),
		);
		return (
			<div className="space-y-3">
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-baseline gap-3">
						<div>
							<div className="text-[10px] uppercase text-muted-foreground">
								Mar Net Cash Flow
							</div>
							<div className="font-mono text-lg font-bold text-emerald-600 dark:text-emerald-400">
								{formatMoney(263000, hideAmounts, { signed: true })}
							</div>
						</div>
						<div className="text-xs text-muted-foreground">
							Savings Rate:{" "}
							<span className="font-mono font-semibold text-foreground">
								{formatPercent(27.8, hideAmounts)}
							</span>
						</div>
					</div>
					<Button
						size="xs"
						variant="outline"
						onClick={() => actions.setSurface("reports")}
						className="gap-1"
					>
						Sankey <ArrowUpRight className="size-3" />
					</Button>
				</div>

				<div className="grid grid-cols-6 items-end gap-2 pt-1">
					{CASH_FLOW_TREND_SERIES.map((m) => (
						<div key={m.month} className="flex flex-col items-center gap-1">
							<div className="flex h-16 items-end gap-1">
								<div
									className="w-2.5 rounded-t bg-emerald-500/80"
									style={{
										height: `${Math.round((m.incomeCents / maxVal) * 60)}px`,
									}}
									title={`${m.month} Income: ${formatMoney(m.incomeCents, hideAmounts)}`}
								/>
								<div
									className={cn(
										"w-2.5 rounded-t",
										m.expenseCents > m.incomeCents
											? "bg-rose-500"
											: "bg-slate-400 dark:bg-slate-500",
									)}
									style={{
										height: `${Math.round((m.expenseCents / maxVal) * 60)}px`,
									}}
									title={`${m.month} Expenses: ${formatMoney(m.expenseCents, hideAmounts)}`}
								/>
							</div>
							<span className="text-[10px] text-muted-foreground">
								{m.month}
							</span>
						</div>
					))}
				</div>
			</div>
		);
	}

	if (widgetId === "upcoming-recurring") {
		const statusMeta = {
			paid: {
				label: "Paid as expected",
				cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
				icon: CheckCircle2,
			},
			changed: {
				label: "Amount changed",
				cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
				icon: AlertTriangle,
			},
			"due-awaiting": {
				label: "Due · Awaiting confirmation",
				cls: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
				icon: Clock,
			},
			missed: {
				label: "Missed · Past due",
				cls: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
				icon: AlertTriangle,
			},
			upcoming: {
				label: "Upcoming",
				cls: "bg-muted text-muted-foreground",
				icon: CalendarClock,
			},
		};

		return (
			<div className="divide-y divide-border/60 text-xs">
				{RECURRING_ITEMS.slice(0, dense ? 4 : 5).map((item) => {
					const st = statusMeta[item.status];
					const Icon = st.icon;
					return (
						<div
							key={item.id}
							className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
						>
							<div className="min-w-0">
								<div className="flex items-center gap-1.5">
									<span className="truncate font-medium">{item.payee}</span>
									<span className="text-[10px] text-muted-foreground">
										{item.dueDate}
									</span>
								</div>
								<span
									className={cn(
										"mt-0.5 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium",
										st.cls,
									)}
								>
									<Icon className="size-2.5" />
									{st.label}
								</span>
							</div>
							<div className="flex items-center gap-2">
								<span
									className={cn(
										"font-mono font-semibold",
										item.expectedCents > 0
											? "text-emerald-600 dark:text-emerald-400"
											: "text-foreground",
									)}
								>
									{formatMoney(
										item.actualCents ?? item.expectedCents,
										hideAmounts,
									)}
								</span>
								{!isViewer && item.status === "missed" && (
									<Button
										size="xs"
										variant="outline"
										onClick={() =>
											actions.notify(`Entered "${item.payee}" (prototype stub)`)
										}
									>
										Enter Now
									</Button>
								)}
							</div>
						</div>
					);
				})}
			</div>
		);
	}

	if (widgetId === "recent-transactions") {
		const recent = PROTO_TRANSACTIONS.filter(
			(t) =>
				t.date >= "2026-03-16" &&
				t.kind !== "transfer" &&
				t.kind !== "cc-payment" &&
				!t.isPending &&
				!t.isHidden,
		).slice(0, dense ? 4 : 5);
		const unreviewedCount = recent.filter(
			(t) => t.reviewStatus === "needs-review" && !reviewedTxIds.includes(t.id),
		).length;

		return (
			<div className="space-y-2">
				<div className="flex items-center justify-between text-xs">
					<span className="inline-flex items-center gap-1.5 rounded-full bg-blue-500/15 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:text-blue-300">
						{unreviewedCount} Needs Review
					</span>
					{isViewer && (
						<span className="text-[10px] text-muted-foreground">
							Viewer: read-only
						</span>
					)}
				</div>
				<div className="divide-y divide-border/60 text-xs">
					{recent.map((tx) => {
						const needsReview =
							tx.reviewStatus === "needs-review" &&
							!reviewedTxIds.includes(tx.id);
						return (
							<div
								key={tx.id}
								className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
							>
								<div className="min-w-0">
									<div className="truncate font-medium">{tx.payee}</div>
									<div className="text-[11px] text-muted-foreground">
										{tx.date} · {tx.categoryName} · {tx.member}
									</div>
								</div>
								<div className="flex items-center gap-2">
									<span
										className={cn(
											"font-mono font-semibold",
											tx.amountCents > 0
												? "text-emerald-600 dark:text-emerald-400"
												: "text-foreground",
										)}
									>
										{formatMoney(tx.amountCents, hideAmounts, { signed: true })}
									</span>
									{!isViewer && needsReview && (
										<Button
											size="xs"
											variant="secondary"
											onClick={() => actions.markTransactionReviewed(tx.id)}
										>
											Review
										</Button>
									)}
								</div>
							</div>
						);
					})}
				</div>
			</div>
		);
	}

	if (widgetId === "goals-progress") {
		return (
			<div className="space-y-3 text-xs">
				{GOALS_SUMMARY.map((g) => {
					const pct = Math.min(
						100,
						Math.round((g.currentCents / g.targetCents) * 100),
					);
					return (
						<div key={g.id} className="space-y-1">
							<div className="flex items-center justify-between gap-2">
								<div className="flex items-center gap-1.5 font-medium">
									<Target className="size-3.5" style={{ color: g.color }} />
									<span>{g.name}</span>
									<span className="rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
										{g.kind === "save-up" ? "Save Up" : "Pay Down"}
									</span>
								</div>
								<span className="font-mono font-semibold">
									{formatMoney(g.currentCents, hideAmounts, { compact: true })}{" "}
									/ {formatMoney(g.targetCents, hideAmounts, { compact: true })}
								</span>
							</div>
							<div className="h-2 w-full overflow-hidden rounded-full bg-muted">
								<div
									className="h-full rounded-full"
									style={{ width: `${pct}%`, backgroundColor: g.color }}
								/>
							</div>
							<div className="flex items-center justify-between text-[10px] text-muted-foreground">
								<span>
									{hideAmounts ? "••%" : `${pct}%`} · {g.status}
								</span>
								<span>
									{formatMoney(g.monthlyPlannedCents, hideAmounts)}/mo planned
								</span>
							</div>
						</div>
					);
				})}
			</div>
		);
	}

	// investments-summary
	return (
		<div className="space-y-3">
			<div className="flex items-baseline justify-between">
				<div>
					<div className="font-mono text-2xl font-bold">
						{formatMoney(14281000, hideAmounts)}
					</div>
					<div className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
						<TrendingUp className="size-3.5" />
						{formatMoney(194000, hideAmounts, { signed: true })} (
						{hideAmounts ? "••%" : "+1.38%"} today)
					</div>
				</div>
				<PieChart className="size-5 text-muted-foreground" />
			</div>
			<div className="flex h-2.5 w-full overflow-hidden rounded-full">
				<div
					className="bg-blue-500"
					style={{ width: "68%" }}
					title="Equities 68%"
				/>
				<div
					className="bg-emerald-500"
					style={{ width: "18%" }}
					title="Bonds 18%"
				/>
				<div className="bg-amber-500" style={{ width: "9%" }} title="Cash 9%" />
				<div
					className="bg-purple-500"
					style={{ width: "5%" }}
					title="Crypto 5%"
				/>
			</div>
			<div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
				<span>● Equities 68%</span>
				<span>● Bonds 18%</span>
				<span>● Cash 9%</span>
				<span>● Crypto 5%</span>
			</div>
		</div>
	);
}

/* ============================================================================
 * DELTA BADGE FOR KPI CARDS
 * ============================================================================ */
export function DeltaPill({
	deltaText,
	positiveGood = true,
	isPositive,
}: {
	deltaText: string;
	positiveGood?: boolean;
	isPositive: boolean;
}) {
	const good = positiveGood ? isPositive : !isPositive;
	return (
		<span
			className={cn(
				"inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
				good
					? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
					: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
			)}
		>
			{isPositive ? (
				<ArrowUpRight className="size-3" />
			) : (
				<ArrowDownRight className="size-3" />
			)}
			{deltaText}
		</span>
	);
}
