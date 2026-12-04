/**
 * THROWAWAY PROTOTYPE SHARED PRIMITIVES — do not merge to main.
 * Provides realistic OpenBudget chrome, pure-SVG interactive payoff/projection charts,
 * Account Allocation Meter, Double-Count Guard banner, and Zero-Based mode notice.
 * Layouts live exclusively in Variants A, B, and C.
 */
import {
	AlertTriangle,
	BarChart3,
	CalendarClock,
	ChevronRight,
	CreditCard,
	Eye,
	EyeOff,
	Home,
	Landmark,
	LayoutDashboard,
	Lock,
	Monitor,
	Moon,
	Plane,
	RotateCcw,
	Settings,
	Shield,
	ShieldAlert,
	Sparkles,
	Sun,
	Target,
	TrendingDown,
	Wallet,
} from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
	Sidebar,
	SidebarContent,
	SidebarFooter,
	SidebarGroup,
	SidebarGroupContent,
	SidebarGroupLabel,
	SidebarHeader,
	SidebarInset,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarProvider,
	SidebarRail,
	SidebarTrigger,
} from "@/components/ui/sidebar";
import { formatCurrency } from "@/lib/currency";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import type {
	ComputedAccountAllocation,
	ComputedGoalsView,
	ComputedMultiDebtSim,
	ComputedSaveUpGoal,
	ComputedSingleLoanSim,
	DebtAccount,
	GoalStatus,
	GoalsPrototypeActions,
	GoalsPrototypeState,
	SaveUpGoal,
} from "./prototype-goals-data";

export function fmtMoney(
	minor: number,
	currency: string,
	hidden: boolean,
): string {
	if (hidden) return "••••";
	return formatCurrency(minor, currency);
}

export function fmtCompactMoney(
	minor: number,
	currency: string,
	hidden: boolean,
): string {
	if (hidden) return "••••";
	const dollars = minor / 100;
	if (Math.abs(dollars) >= 100000) {
		return `$${(dollars / 1000).toFixed(0)}k`;
	}
	if (Math.abs(dollars) >= 10000) {
		return `$${(dollars / 1000).toFixed(1)}k`;
	}
	return formatCurrency(minor, currency).replace(/\.00$/, "");
}

export function GoalIcon({
	icon,
	className,
}: {
	icon: SaveUpGoal["icon"];
	className?: string;
}) {
	if (icon === "shield") return <Shield className={className} />;
	if (icon === "plane") return <Plane className={className} />;
	return <Home className={className} />;
}

export const GOAL_ACCENT: Record<
	SaveUpGoal["accentColor"],
	{
		bar: string;
		softBg: string;
		text: string;
		ring: string;
		dot: string;
		stroke: string;
	}
> = {
	emerald: {
		bar: "bg-emerald-500",
		softBg: "bg-emerald-500/10",
		text: "text-emerald-700 dark:text-emerald-300",
		ring: "ring-emerald-500/30",
		dot: "bg-emerald-500",
		stroke: "#10b981",
	},
	sky: {
		bar: "bg-sky-500",
		softBg: "bg-sky-500/10",
		text: "text-sky-700 dark:text-sky-300",
		ring: "ring-sky-500/30",
		dot: "bg-sky-500",
		stroke: "#0ea5e9",
	},
	violet: {
		bar: "bg-violet-500",
		softBg: "bg-violet-500/10",
		text: "text-violet-700 dark:text-violet-300",
		ring: "ring-violet-500/30",
		dot: "bg-violet-500",
		stroke: "#8b5cf6",
	},
};

export function GoalStatusBadge({ status }: { status: GoalStatus }) {
	if (status === "ahead") {
		return (
			<Badge className="border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300">
				Ahead
			</Badge>
		);
	}
	if (status === "on-track") {
		return (
			<Badge className="border-sky-500/30 bg-sky-500/10 text-sky-700 hover:bg-sky-500/15 dark:text-sky-300">
				On track
			</Badge>
		);
	}
	return (
		<Badge className="border-amber-500/40 bg-amber-500/15 text-amber-800 hover:bg-amber-500/20 dark:text-amber-300">
			At risk
		</Badge>
	);
}

// ---------------------------------------------------------------------------
// App Chrome
// ---------------------------------------------------------------------------

const themeOrder: Array<"light" | "dark" | "system"> = [
	"light",
	"dark",
	"system",
];
const themeIcons: Record<string, typeof Sun> = {
	light: Sun,
	dark: Moon,
	system: Monitor,
};

export function PrototypeGoalsChrome({
	state,
	goalsView,
	actions,
	children,
}: {
	state: GoalsPrototypeState;
	goalsView: ComputedGoalsView;
	actions: GoalsPrototypeActions;
	children: React.ReactNode;
}) {
	const { theme, setTheme } = useTheme();
	const ThemeIcon = themeIcons[theme] ?? Monitor;

	function cycleTheme() {
		const idx = themeOrder.indexOf(theme as "light" | "dark" | "system");
		setTheme(themeOrder[(idx + 1) % themeOrder.length]);
	}

	const navItems = [
		{ label: "Dashboard", icon: LayoutDashboard, active: false },
		{ label: "Budget", icon: Wallet, active: false },
		{
			label:
				state.budgetMode === "forecast"
					? "Goals & Loan Planner"
					: "Loan Planner",
			icon: Target,
			active: true,
		},
		{ label: "Recurring", icon: CalendarClock, active: false },
		{ label: "Reports", icon: BarChart3, active: false },
		{ label: "Settings", icon: Settings, active: false },
	];

	return (
		<SidebarProvider>
			<Sidebar collapsible="icon">
				<SidebarHeader>
					<SidebarMenu>
						<SidebarMenuItem>
							<SidebarMenuButton size="lg" className="cursor-default">
								<div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
									<span className="text-sm font-bold">OB</span>
								</div>
								<div className="grid flex-1 text-left text-sm leading-tight">
									<span className="truncate font-semibold">Household 2026</span>
									<span className="truncate text-xs text-muted-foreground">
										{state.budgetMode === "forecast"
											? "Forecast Mode"
											: "Zero-Based Mode"}
									</span>
								</div>
							</SidebarMenuButton>
						</SidebarMenuItem>
					</SidebarMenu>
				</SidebarHeader>

				<SidebarContent>
					<SidebarGroup>
						<SidebarGroupLabel>Workspace</SidebarGroupLabel>
						<SidebarGroupContent>
							<SidebarMenu>
								{navItems.map((item) => (
									<SidebarMenuItem key={item.label}>
										<SidebarMenuButton
											tooltip={item.label}
											isActive={item.active}
											className={cn(!item.active && "opacity-75")}
										>
											<item.icon />
											<span>{item.label}</span>
										</SidebarMenuButton>
									</SidebarMenuItem>
								))}
							</SidebarMenu>
						</SidebarGroupContent>
					</SidebarGroup>

					<SidebarGroup>
						<SidebarGroupLabel>Funding Accounts</SidebarGroupLabel>
						<SidebarGroupContent>
							<div className="space-y-1 px-2 text-xs text-muted-foreground">
								{goalsView.accountAllocations.map((aa) => (
									<div
										key={aa.account.id}
										className="flex items-center justify-between gap-2 py-1"
									>
										<span className="flex min-w-0 items-center gap-1.5 truncate">
											{aa.overAllocatedMinor > 0 && (
												<span
													className="size-1.5 shrink-0 rounded-full bg-red-500"
													title="Over-allocated"
												/>
											)}
											<span className="truncate">{aa.account.name}</span>
										</span>
										<span className="shrink-0 font-medium tabular-nums text-foreground">
											{fmtCompactMoney(
												aa.account.balanceMinor,
												state.currency,
												state.hideAmounts,
											)}
										</span>
									</div>
								))}
							</div>
						</SidebarGroupContent>
					</SidebarGroup>

					<SidebarGroup>
						<SidebarGroupLabel>Loan & Card Debts</SidebarGroupLabel>
						<SidebarGroupContent>
							<div className="space-y-1 px-2 text-xs text-muted-foreground">
								{state.debts.map((debt) => (
									<div
										key={debt.id}
										className="flex items-center justify-between gap-2 py-1"
									>
										<span className="flex min-w-0 items-center gap-1.5 truncate">
											{debt.isCreditCard ? (
												<CreditCard className="size-3 shrink-0 opacity-70" />
											) : (
												<Landmark className="size-3 shrink-0 opacity-70" />
											)}
											<span className="truncate">{debt.name}</span>
										</span>
										<span className="shrink-0 font-medium tabular-nums text-rose-600 dark:text-rose-400">
											{fmtCompactMoney(
												debt.balanceMinor,
												state.currency,
												state.hideAmounts,
											)}
										</span>
									</div>
								))}
							</div>
						</SidebarGroupContent>
					</SidebarGroup>
				</SidebarContent>

				<SidebarFooter>
					<div className="rounded-lg border border-dashed border-amber-500/40 bg-amber-500/5 p-2 text-[11px] text-muted-foreground group-data-[collapsible=icon]:hidden">
						<div className="font-medium text-amber-700 dark:text-amber-300">
							Goals & Loan Planner Proto
						</div>
						<p className="mt-0.5 leading-snug">
							In-memory demo · Shared state persists as you flip A / B / C with
							the bottom bar or ← / → keys.
						</p>
					</div>
				</SidebarFooter>
				<SidebarRail />
			</Sidebar>

			<SidebarInset className="min-w-0">
				<header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b bg-background/95 px-3 backdrop-blur sm:px-4">
					<SidebarTrigger className="-ml-1" />
					<Separator orientation="vertical" className="mr-1 !h-4" />
					<nav
						aria-label="Breadcrumb"
						className="flex min-w-0 items-center gap-1.5 text-sm"
					>
						<span className="hidden truncate text-muted-foreground sm:inline">
							Household 2026
						</span>
						<ChevronRight
							aria-hidden="true"
							className="hidden size-4 shrink-0 text-muted-foreground sm:inline"
						/>
						<span aria-current="page" className="truncate font-semibold">
							{state.budgetMode === "forecast"
								? "Goals & Loan Planner"
								: "Loan Planner"}
						</span>
					</nav>

					{/* Mode switcher to test ADR-0005 mode boundary */}
					<div className="ml-auto flex items-center gap-1.5">
						<fieldset
							aria-label="Budget Mode preview"
							className="hidden items-center rounded-lg border bg-muted/50 p-0.5 text-xs md:flex"
						>
							<button
								type="button"
								onClick={() => actions.setBudgetMode("forecast")}
								className={cn(
									"rounded-md px-2 py-1 font-medium transition-colors",
									state.budgetMode === "forecast"
										? "bg-background text-foreground shadow-xs"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								Forecast Mode
							</button>
							<button
								type="button"
								onClick={() => actions.setBudgetMode("zero-based")}
								className={cn(
									"rounded-md px-2 py-1 font-medium transition-colors",
									state.budgetMode === "zero-based"
										? "bg-background text-foreground shadow-xs"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								Zero-Based
							</button>
						</fieldset>

						<Button
							variant={state.role === "viewer" ? "secondary" : "outline"}
							size="sm"
							onClick={() =>
								actions.setRole(state.role === "owner" ? "viewer" : "owner")
							}
							className="h-8 gap-1 px-2 text-xs"
							title="Toggle Owner vs Viewer RBAC (Viewer can run local payoff sims only)"
						>
							{state.role === "viewer" ? (
								<Lock className="size-3.5 text-amber-600 dark:text-amber-400" />
							) : (
								<Sparkles className="size-3.5 text-emerald-600 dark:text-emerald-400" />
							)}
							<span className="hidden sm:inline">
								{state.role === "owner" ? "Owner" : "Viewer"}
							</span>
						</Button>

						<Button
							variant={state.hideAmounts ? "secondary" : "ghost"}
							size="icon-sm"
							onClick={actions.toggleHideAmounts}
							title="Toggle Hide Amounts"
							aria-label="Toggle Hide Amounts"
						>
							{state.hideAmounts ? (
								<EyeOff className="size-4" />
							) : (
								<Eye className="size-4" />
							)}
						</Button>

						<Button
							variant="ghost"
							size="icon-sm"
							onClick={cycleTheme}
							title={`Theme: ${theme}`}
							aria-label="Cycle theme"
						>
							<ThemeIcon className="size-4" />
						</Button>

						<Button
							variant="ghost"
							size="sm"
							onClick={actions.resetDemo}
							className="h-8 gap-1 px-2 text-xs"
							title="Reset prototype state"
						>
							<RotateCcw className="size-3.5" />
							<span className="hidden lg:inline">Reset</span>
						</Button>
					</div>
				</header>

				{/* Live state strip — surfaces state changes across all variants */}
				<div className="border-b bg-muted/30 px-3 py-2 text-xs sm:px-6">
					<div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
						<div className="flex flex-wrap items-center gap-x-4 gap-y-1">
							{state.budgetMode === "forecast" ? (
								<>
									<div className="flex items-center gap-1.5">
										<span className="text-muted-foreground">
											Left to Budget:
										</span>
										<span
											className={cn(
												"font-semibold tabular-nums",
												goalsView.leftToBudgetMinor < 0
													? "text-red-600 dark:text-red-400"
													: "text-emerald-600 dark:text-emerald-400",
											)}
										>
											{fmtMoney(
												goalsView.leftToBudgetMinor,
												state.currency,
												state.hideAmounts,
											)}
										</span>
									</div>
									<div className="flex items-center gap-1.5">
										<span className="text-muted-foreground">
											Planned Goals:
										</span>
										<span className="font-medium tabular-nums">
											{fmtMoney(
												goalsView.totalPlannedGoalsMinor,
												state.currency,
												state.hideAmounts,
											)}
											/mo
										</span>
									</div>
									<div className="hidden items-center gap-1.5 sm:flex">
										<span className="text-muted-foreground">
											Spend-from-Goal excluded:
										</span>
										<span className="font-medium tabular-nums text-sky-700 dark:text-sky-300">
											{fmtMoney(
												goalsView.totalSpendFromGoalExcludedMinor,
												state.currency,
												state.hideAmounts,
											)}
										</span>
									</div>
								</>
							) : (
								<div className="flex items-center gap-1.5 text-muted-foreground">
									<Badge variant="outline" className="text-[10px]">
										Zero-Based Mode
									</Badge>
									<span>
										Targets stay on Budget Categories · Loan Planner bridges via
										1:1 paired expense Categories
									</span>
								</div>
							)}
						</div>

						<div className="flex flex-wrap items-center gap-2">
							{goalsView.overAllocatedAccounts.length > 0 &&
								state.budgetMode === "forecast" && (
									<Badge className="gap-1 border-red-500/40 bg-red-500/15 text-red-700 hover:bg-red-500/20 dark:text-red-300">
										<AlertTriangle className="size-3" />
										{goalsView.overAllocatedAccounts.length} Over-Allocated
									</Badge>
								)}
							{goalsView.doubleCountConflicts.length > 0 &&
								state.budgetMode === "forecast" && (
									<Badge className="gap-1 border-amber-500/40 bg-amber-500/15 text-amber-800 hover:bg-amber-500/20 dark:text-amber-300">
										<ShieldAlert className="size-3" />
										{goalsView.doubleCountConflicts.length} Double-Count
										Conflict
									</Badge>
								)}
							<span className="hidden max-w-md truncate text-[11px] text-muted-foreground xl:inline">
								{state.lastActionNote}
							</span>
						</div>
					</div>
				</div>

				<main className="mx-auto w-full max-w-7xl flex-1 px-3 pt-4 pb-24 sm:px-6 sm:pt-6">
					{children}
				</main>
			</SidebarInset>
		</SidebarProvider>
	);
}

// ---------------------------------------------------------------------------
// Account Allocation Meter (Stacked Multi-Goal Bar + Over-Allocation Warning)
// ---------------------------------------------------------------------------

export function AccountAllocationMeter({
	item,
	currency,
	hideAmounts,
	onTrim,
	readOnly,
	compact = false,
}: {
	item: ComputedAccountAllocation;
	currency: string;
	hideAmounts: boolean;
	onTrim?: () => void;
	readOnly?: boolean;
	compact?: boolean;
}) {
	const isOver = item.overAllocatedMinor > 0;
	const totalDenominator = Math.max(
		item.account.balanceMinor,
		item.allocatedTotalMinor,
		1,
	);

	return (
		<div
			className={cn(
				"rounded-lg border p-3 transition-colors",
				isOver ? "border-red-500/50 bg-red-500/5" : "border-border bg-card/60",
				compact && "p-2.5",
			)}
		>
			<div className="flex items-start justify-between gap-2">
				<div className="min-w-0">
					<div className="flex items-center gap-1.5">
						<span className="truncate text-sm font-medium">
							{item.account.name}
						</span>
						<span className="text-[11px] text-muted-foreground">
							· {item.account.kind}
						</span>
					</div>
					<div className="mt-0.5 text-xs text-muted-foreground">
						Balance:{" "}
						<span className="font-medium tabular-nums text-foreground">
							{fmtMoney(item.account.balanceMinor, currency, hideAmounts)}
						</span>
						{item.account.apyLabel && (
							<span className="ml-2 text-[11px] text-emerald-700 dark:text-emerald-400">
								{item.account.apyLabel}
							</span>
						)}
					</div>
				</div>
				{isOver ? (
					<Badge className="shrink-0 gap-1 border-red-500/40 bg-red-500/15 text-red-700 dark:text-red-300">
						<AlertTriangle className="size-3" />+
						{fmtMoney(item.overAllocatedMinor, currency, hideAmounts)} over
					</Badge>
				) : (
					<span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
						{fmtMoney(item.unallocatedMinor, currency, hideAmounts)} free
					</span>
				)}
			</div>

			{/* Stacked proportional bar with 100% capacity tick when over-allocated */}
			<div className="relative mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-muted">
				<div className="flex h-full w-full">
					{item.slices.map((slice) => (
						<div
							key={slice.goalId}
							style={{
								width: `${(slice.amountMinor / totalDenominator) * 100}%`,
							}}
							className={cn(
								GOAL_ACCENT[slice.accentColor].bar,
								"h-full border-r border-background/60 transition-all last:border-r-0",
							)}
							title={`${slice.goalName}: ${fmtMoney(slice.amountMinor, currency, hideAmounts)}`}
						/>
					))}
				</div>
				{isOver && (
					<div
						style={{
							left: `${(item.account.balanceMinor / totalDenominator) * 100}%`,
						}}
						className="absolute inset-y-0 w-0.5 bg-red-700 dark:bg-red-300"
						title="100% actual account balance"
					/>
				)}
			</div>

			{/* Slice legend */}
			<div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
				<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
					{item.slices.map((slice) => (
						<span key={slice.goalId} className="inline-flex items-center gap-1">
							<span
								className={cn(
									"size-2 rounded-full",
									GOAL_ACCENT[slice.accentColor].dot,
								)}
							/>
							<span className="text-muted-foreground">{slice.goalName}</span>
							<span className="font-medium tabular-nums">
								{fmtCompactMoney(slice.amountMinor, currency, hideAmounts)}
							</span>
							{slice.fullBalance && (
								<span className="rounded bg-muted px-1 text-[10px] text-muted-foreground">
									100%
								</span>
							)}
						</span>
					))}
				</div>
				{isOver && onTrim && (
					<Button
						size="sm"
						variant="destructive"
						disabled={readOnly}
						onClick={onTrim}
						className="h-6 px-2 text-[11px]"
					>
						Trim {fmtMoney(item.overAllocatedMinor, currency, hideAmounts)} to
						fit
					</Button>
				)}
			</div>
		</div>
	);
}

// ---------------------------------------------------------------------------
// Double-Count Guard Banner
// ---------------------------------------------------------------------------

export function DoubleCountGuardBanner({
	conflicts,
	currency,
	hideAmounts,
	readOnly,
	onResolveToGoal,
	onResolveToExpense,
}: {
	conflicts: DebtAccount[];
	currency: string;
	hideAmounts: boolean;
	readOnly: boolean;
	onResolveToGoal: (debtId: string) => void;
	onResolveToExpense: (debtId: string) => void;
}) {
	if (conflicts.length === 0) return null;

	return (
		<div
			role="alert"
			className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-3.5 text-sm"
		>
			<div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
				<div className="flex items-start gap-2.5">
					<ShieldAlert className="mt-0.5 size-5 shrink-0 text-amber-700 dark:text-amber-300" />
					<div>
						<div className="font-semibold text-amber-950 dark:text-amber-100">
							Double-Count Guard: Liability tracked in both Expense Category and
							Pay Down Goal
						</div>
						{conflicts.map((debt) => (
							<p
								key={debt.id}
								className="mt-1 text-xs leading-relaxed text-amber-900/90 dark:text-amber-200/90"
							>
								<strong>{debt.name}</strong> is currently counted twice in{" "}
								<strong>Left to Budget</strong> (
								{fmtMoney(
									debt.expenseCategoryPlannedMinor,
									currency,
									hideAmounts,
								)}
								/mo in <em>{debt.expenseCategoryName}</em> AND in your{" "}
								<strong>Pay Down Goal</strong>). Per ADR-0005, pick one tracking
								path:
							</p>
						))}
					</div>
				</div>
				<div className="flex flex-wrap items-center gap-2 sm:shrink-0">
					{conflicts.map((debt) => (
						<div key={debt.id} className="flex flex-wrap gap-1.5">
							<Button
								size="sm"
								disabled={readOnly}
								onClick={() => onResolveToGoal(debt.id)}
								className="h-7 text-xs"
							>
								Use Pay Down Goal (zero Category)
							</Button>
							<Button
								size="sm"
								variant="outline"
								disabled={readOnly}
								onClick={() => onResolveToExpense(debt.id)}
								className="h-7 text-xs"
							>
								Keep {debt.expenseCategoryName}
							</Button>
						</div>
					))}
				</div>
			</div>
		</div>
	);
}

// ---------------------------------------------------------------------------
// Zero-Based Mode Notice (ADR-0005)
// ---------------------------------------------------------------------------

export function ZeroBasedGoalsNotice({
	onSwitchToForecast,
	onOpenLoanPlanner,
}: {
	onSwitchToForecast: () => void;
	onOpenLoanPlanner?: () => void;
}) {
	return (
		<div className="rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-5">
			<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div className="space-y-1">
					<div className="flex items-center gap-2">
						<Badge className="bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
							Zero-Based Mode · ADR-0005
						</Badge>
						<span className="text-sm font-semibold">
							Account-backed Goals live exclusively in Forecast Mode
						</span>
					</div>
					<p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
						In <strong>Zero-Based Mode</strong>, every cash dollar in{" "}
						<strong>Budget Accounts</strong> is assigned via{" "}
						<strong>Categories</strong> and <strong>Targets</strong> so dollars
						are never double-claimed by account balances. The shared{" "}
						<strong>Loan Planner</strong> remains fully available and pairs each{" "}
						<strong>Loan Account</strong> 1:1 with an expense{" "}
						<strong>Category</strong> +{" "}
						<code className="rounded bg-muted px-1">Monthly Debt Payment</code>{" "}
						<strong>Target</strong>.
					</p>
				</div>
				<div className="flex shrink-0 flex-wrap gap-2">
					{onOpenLoanPlanner && (
						<Button size="sm" onClick={onOpenLoanPlanner} className="gap-1.5">
							<TrendingDown className="size-3.5" />
							Open Loan Planner
						</Button>
					)}
					<Button size="sm" variant="outline" onClick={onSwitchToForecast}>
						Switch to Forecast Mode
					</Button>
				</div>
			</div>
		</div>
	);
}

// ---------------------------------------------------------------------------
// Pure SVG Multi-Debt Payoff Comparison Chart (with Hover Month Scrubber)
// ---------------------------------------------------------------------------

export function PayoffComparisonChart({
	multiDebt,
	highlightedStrategy,
	currency,
	hideAmounts,
	height = 240,
}: {
	multiDebt: ComputedMultiDebtSim;
	highlightedStrategy: "avalanche" | "snowball";
	currency: string;
	hideAmounts: boolean;
	height?: number;
}) {
	const [hoverMonth, setHoverMonth] = useState<number | null>(null);

	const maxMonths = Math.max(
		multiDebt.minimums.totalMonths,
		multiDebt.avalanche.totalMonths,
		multiDebt.snowball.totalMonths,
		1,
	);
	const maxBalance = Math.max(multiDebt.totalStartingBalanceMinor, 100);

	const width = 680;
	const padL = 56;
	const padR = 20;
	const padT = 18;
	const padB = 30;
	const plotW = width - padL - padR;
	const plotH = height - padT - padB;

	function toX(month: number): number {
		return padL + (Math.min(month, maxMonths) / maxMonths) * plotW;
	}
	function toY(bal: number): number {
		return padT + (1 - Math.max(0, bal) / maxBalance) * plotH;
	}

	function buildPath(
		series: Array<{ month: number; totalRemainingMinor: number }>,
	): string {
		if (series.length === 0) return "";
		// Downsample smoothly for long mortgages so SVG stays crisp and fast
		const step = Math.max(1, Math.floor(series.length / 90));
		const pts: string[] = [];
		for (let i = 0; i < series.length; i += step) {
			pts.push(
				`${i === 0 ? "M" : "L"}${toX(series[i].month).toFixed(1)},${toY(series[i].totalRemainingMinor).toFixed(1)}`,
			);
		}
		const last = series[series.length - 1];
		pts.push(
			`L${toX(last.month).toFixed(1)},${toY(last.totalRemainingMinor).toFixed(1)}`,
		);
		return pts.join(" ");
	}

	const minPath = buildPath(multiDebt.minimums.series);
	const avPath = buildPath(multiDebt.avalanche.series);
	const sbPath = buildPath(multiDebt.snowball.series);

	function lookupAtMonth(
		series: ComputedMultiDebtSim["avalanche"]["series"],
		m: number,
	) {
		if (series.length === 0) return null;
		const idx = Math.min(Math.max(0, Math.round(m)), series.length - 1);
		return series[idx];
	}

	const activeMonth =
		hoverMonth ?? Math.min(Math.round(maxMonths * 0.45), maxMonths);
	const minAt = lookupAtMonth(multiDebt.minimums.series, activeMonth);
	const avAt = lookupAtMonth(multiDebt.avalanche.series, activeMonth);
	const sbAt = lookupAtMonth(multiDebt.snowball.series, activeMonth);

	const yTicks = [0, 0.25, 0.5, 0.75, 1];
	const xTicks = [0, 0.25, 0.5, 0.75, 1];

	if (multiDebt.selectedDebts.length === 0) {
		return (
			<div className="flex h-48 items-center justify-center rounded-lg border border-dashed text-xs text-muted-foreground">
				Select at least one loan or credit card to run the payoff comparison.
			</div>
		);
	}

	return (
		<div className="space-y-2">
			<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
				<div className="flex flex-wrap items-center gap-3">
					<span className="inline-flex items-center gap-1.5">
						<span className="h-0.5 w-4 rounded bg-emerald-500" />
						<span
							className={cn(
								highlightedStrategy === "avalanche"
									? "font-semibold text-foreground"
									: "text-muted-foreground",
							)}
						>
							Avalanche ({multiDebt.avalanche.debtFreeLabel})
						</span>
					</span>
					<span className="inline-flex items-center gap-1.5">
						<span className="h-0.5 w-4 rounded bg-sky-500" />
						<span
							className={cn(
								highlightedStrategy === "snowball"
									? "font-semibold text-foreground"
									: "text-muted-foreground",
							)}
						>
							Snowball ({multiDebt.snowball.debtFreeLabel})
						</span>
					</span>
					<span className="inline-flex items-center gap-1.5">
						<span className="h-0.5 w-4 border-t-2 border-dashed border-muted-foreground/60" />
						<span className="text-muted-foreground">
							Minimums ({multiDebt.minimums.debtFreeLabel})
						</span>
					</span>
				</div>
				<span className="text-[11px] text-muted-foreground">
					Hover or scrub chart to inspect month {activeMonth} (
					{minAt?.dateLabel ?? avAt?.dateLabel})
				</span>
			</div>

			<div className="relative rounded-lg border bg-card/50 p-2">
				<svg
					viewBox={`0 0 ${width} ${height}`}
					className="h-auto w-full select-none overflow-visible"
					role="img"
					aria-label="Multi-debt payoff comparison chart comparing Minimums, Avalanche, and Snowball strategies"
					onMouseMove={(e) => {
						const rect = e.currentTarget.getBoundingClientRect();
						const relX = ((e.clientX - rect.left) / rect.width) * width;
						const ratio = Math.max(0, Math.min(1, (relX - padL) / plotW));
						setHoverMonth(Math.round(ratio * maxMonths));
					}}
					onMouseLeave={() => setHoverMonth(null)}
				>
					{/* Horizontal gridlines */}
					{yTicks.map((t) => {
						const y = padT + (1 - t) * plotH;
						const val = Math.round(maxBalance * t);
						return (
							<g key={t}>
								<line
									x1={padL}
									x2={width - padR}
									y1={y}
									y2={y}
									className="stroke-border"
									strokeWidth={1}
									strokeDasharray={t === 0 ? undefined : "3 3"}
								/>
								<text
									x={padL - 8}
									y={y + 3}
									textAnchor="end"
									className="fill-muted-foreground text-[10px] tabular-nums"
								>
									{fmtCompactMoney(val, currency, hideAmounts)}
								</text>
							</g>
						);
					})}

					{/* X ticks */}
					{xTicks.map((t) => {
						const m = Math.round(maxMonths * t);
						const x = toX(m);
						return (
							<text
								key={t}
								x={x}
								y={height - 8}
								textAnchor={t === 0 ? "start" : t === 1 ? "end" : "middle"}
								className="fill-muted-foreground text-[10px] tabular-nums"
							>
								{m === 0 ? "Now" : `Mo ${m}`}
							</text>
						);
					})}

					{/* Minimums dashed curve */}
					<path
						d={minPath}
						fill="none"
						stroke="currentColor"
						className="text-muted-foreground/60"
						strokeWidth={1.75}
						strokeDasharray="5 4"
					/>

					{/* Snowball curve */}
					<path
						d={sbPath}
						fill="none"
						stroke="#0ea5e9"
						strokeWidth={highlightedStrategy === "snowball" ? 3 : 2}
						strokeOpacity={highlightedStrategy === "snowball" ? 1 : 0.7}
					/>

					{/* Avalanche curve */}
					<path
						d={avPath}
						fill="none"
						stroke="#10b981"
						strokeWidth={highlightedStrategy === "avalanche" ? 3 : 2}
						strokeOpacity={highlightedStrategy === "avalanche" ? 1 : 0.7}
					/>

					{/* Scrubber vertical line & dots */}
					<line
						x1={toX(activeMonth)}
						x2={toX(activeMonth)}
						y1={padT}
						y2={padT + plotH}
						className="stroke-foreground/30"
						strokeWidth={1}
					/>
					{minAt && (
						<circle
							cx={toX(activeMonth)}
							cy={toY(minAt.totalRemainingMinor)}
							r={3.5}
							className="fill-muted-foreground"
						/>
					)}
					{sbAt && (
						<circle
							cx={toX(activeMonth)}
							cy={toY(sbAt.totalRemainingMinor)}
							r={4}
							fill="#0ea5e9"
						/>
					)}
					{avAt && (
						<circle
							cx={toX(activeMonth)}
							cy={toY(avAt.totalRemainingMinor)}
							r={4.5}
							fill="#10b981"
						/>
					)}
				</svg>

				{/* Scrubber readout footer */}
				<div className="mt-1.5 grid grid-cols-3 gap-2 border-t pt-2 text-[11px]">
					<div className="rounded bg-emerald-500/10 px-2 py-1">
						<div className="text-muted-foreground">
							Avalanche · Mo {activeMonth}
						</div>
						<div className="font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
							{fmtMoney(avAt?.totalRemainingMinor ?? 0, currency, hideAmounts)}{" "}
							left
						</div>
					</div>
					<div className="rounded bg-sky-500/10 px-2 py-1">
						<div className="text-muted-foreground">
							Snowball · Mo {activeMonth}
						</div>
						<div className="font-semibold tabular-nums text-sky-700 dark:text-sky-300">
							{fmtMoney(sbAt?.totalRemainingMinor ?? 0, currency, hideAmounts)}{" "}
							left
						</div>
					</div>
					<div className="rounded bg-muted/60 px-2 py-1">
						<div className="text-muted-foreground">
							Minimums · Mo {activeMonth}
						</div>
						<div className="font-semibold tabular-nums">
							{fmtMoney(minAt?.totalRemainingMinor ?? 0, currency, hideAmounts)}{" "}
							left
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}

// ---------------------------------------------------------------------------
// Single-Loan Baseline vs Simulated Amortization Chart
// ---------------------------------------------------------------------------

export function SingleLoanAmortizationChart({
	sim,
	currency,
	hideAmounts,
	height = 200,
}: {
	sim: ComputedSingleLoanSim;
	currency: string;
	hideAmounts: boolean;
	height?: number;
}) {
	const [hoverMonth, setHoverMonth] = useState<number | null>(null);
	const maxMonths = Math.max(sim.baseline.months, sim.simulated.months, 1);
	const maxBal = Math.max(sim.debt.balanceMinor, 100);

	const width = 620;
	const padL = 54;
	const padR = 16;
	const padT = 14;
	const padB = 26;
	const plotW = width - padL - padR;
	const plotH = height - padT - padB;

	const toX = (m: number) =>
		padL + (Math.min(m, maxMonths) / maxMonths) * plotW;
	const toY = (b: number) => padT + (1 - Math.max(0, b) / maxBal) * plotH;

	function pathFromRows(
		rows: ComputedSingleLoanSim["baseline"]["rows"],
		startBal: number,
	): string {
		const pts = [`M${toX(0).toFixed(1)},${toY(startBal).toFixed(1)}`];
		const step = Math.max(1, Math.floor(rows.length / 80));
		for (let i = 0; i < rows.length; i += step) {
			pts.push(
				`L${toX(rows[i].month).toFixed(1)},${toY(rows[i].endingBalanceMinor).toFixed(1)}`,
			);
		}
		if (rows.length > 0) {
			const last = rows[rows.length - 1];
			pts.push(
				`L${toX(last.month).toFixed(1)},${toY(last.endingBalanceMinor).toFixed(1)}`,
			);
		}
		return pts.join(" ");
	}

	const basePath = pathFromRows(sim.baseline.rows, sim.debt.balanceMinor);
	const simPath = pathFromRows(sim.simulated.rows, sim.debt.balanceMinor);

	const activeM = hoverMonth ?? Math.min(12, maxMonths);
	const simRow =
		sim.simulated.rows[
			Math.min(Math.max(0, activeM - 1), sim.simulated.rows.length - 1)
		];
	const baseRow =
		sim.baseline.rows[
			Math.min(Math.max(0, activeM - 1), sim.baseline.rows.length - 1)
		];

	return (
		<div className="space-y-1.5">
			<div className="rounded-lg border bg-card/50 p-2">
				<svg
					viewBox={`0 0 ${width} ${height}`}
					className="h-auto w-full select-none overflow-visible"
					role="img"
					aria-label="Single loan baseline vs simulated payoff balance chart"
					onMouseMove={(e) => {
						const rect = e.currentTarget.getBoundingClientRect();
						const relX = ((e.clientX - rect.left) / rect.width) * width;
						const ratio = Math.max(0, Math.min(1, (relX - padL) / plotW));
						setHoverMonth(Math.max(1, Math.round(ratio * maxMonths)));
					}}
					onMouseLeave={() => setHoverMonth(null)}
				>
					{[0, 0.5, 1].map((t) => {
						const y = padT + (1 - t) * plotH;
						return (
							<g key={t}>
								<line
									x1={padL}
									x2={width - padR}
									y1={y}
									y2={y}
									className="stroke-border"
									strokeDasharray={t === 0 ? undefined : "3 3"}
								/>
								<text
									x={padL - 8}
									y={y + 3}
									textAnchor="end"
									className="fill-muted-foreground text-[10px] tabular-nums"
								>
									{fmtCompactMoney(
										Math.round(maxBal * t),
										currency,
										hideAmounts,
									)}
								</text>
							</g>
						);
					})}

					<path
						d={basePath}
						fill="none"
						stroke="currentColor"
						className="text-muted-foreground/60"
						strokeWidth={1.75}
						strokeDasharray="5 4"
					/>
					<path
						d={simPath}
						fill="none"
						stroke={sim.debt.color}
						strokeWidth={2.75}
					/>

					<line
						x1={toX(activeM)}
						x2={toX(activeM)}
						y1={padT}
						y2={padT + plotH}
						className="stroke-foreground/25"
					/>
					{simRow && (
						<circle
							cx={toX(Math.min(activeM, sim.simulated.months))}
							cy={toY(
								activeM > sim.simulated.months ? 0 : simRow.endingBalanceMinor,
							)}
							r={4}
							fill={sim.debt.color}
						/>
					)}
					<text
						x={padL}
						y={height - 6}
						className="fill-muted-foreground text-[10px]"
					>
						Today
					</text>
					<text
						x={toX(sim.simulated.months)}
						y={height - 6}
						textAnchor="middle"
						className="fill-foreground text-[10px] font-medium"
					>
						Sim: {sim.simulated.payoffLabel}
					</text>
					<text
						x={width - padR}
						y={height - 6}
						textAnchor="end"
						className="fill-muted-foreground text-[10px]"
					>
						Base: {sim.baseline.payoffLabel}
					</text>
				</svg>

				<div className="mt-1 flex flex-wrap items-center justify-between gap-2 border-t pt-1.5 text-[11px] text-muted-foreground">
					<span>
						Month {activeM} ({baseRow?.dateLabel ?? simRow?.dateLabel}):
					</span>
					<div className="flex flex-wrap gap-3 tabular-nums">
						<span>
							Simulated:{" "}
							<strong className="text-foreground">
								{fmtMoney(
									activeM > sim.simulated.months
										? 0
										: (simRow?.endingBalanceMinor ?? 0),
									currency,
									hideAmounts,
								)}
							</strong>
						</span>
						<span>
							Baseline:{" "}
							<strong>
								{fmtMoney(
									activeM > sim.baseline.months
										? 0
										: (baseRow?.endingBalanceMinor ?? 0),
									currency,
									hideAmounts,
								)}
							</strong>
						</span>
					</div>
				</div>
			</div>
		</div>
	);
}

// ---------------------------------------------------------------------------
// Goal Projection Sparkline SVG
// ---------------------------------------------------------------------------

export function GoalProjectionSparkChart({
	item,
	currency,
	hideAmounts,
}: {
	item: ComputedSaveUpGoal;
	currency: string;
	hideAmounts: boolean;
}) {
	const width = 420;
	const height = 110;
	const padL = 48;
	const padR = 14;
	const padT = 12;
	const padB = 22;
	const plotW = width - padL - padR;
	const plotH = height - padT - padB;

	const maxVal = Math.max(
		item.goal.targetMinor * 1.1,
		item.projectedAtTargetMinor * 1.05,
		item.netFundedMinor * 1.1,
		100,
	);
	const maxM = Math.max(item.monthsRemaining, 1);
	const toX = (m: number) => padL + (m / maxM) * plotW;
	const toY = (v: number) => padT + (1 - Math.max(0, v) / maxVal) * plotH;

	const path = item.projectionCurve
		.map(
			(pt, i) =>
				`${i === 0 ? "M" : "L"}${toX(pt.monthOffset).toFixed(1)},${toY(pt.balanceMinor).toFixed(1)}`,
		)
		.join(" ");

	const targetY = toY(item.goal.targetMinor);
	const stroke = GOAL_ACCENT[item.goal.accentColor].stroke;

	return (
		<svg
			viewBox={`0 0 ${width} ${height}`}
			className="h-auto w-full select-none"
			role="img"
			aria-label={`${item.goal.name} savings projection curve`}
		>
			{/* Target line */}
			<line
				x1={padL}
				x2={width - padR}
				y1={targetY}
				y2={targetY}
				stroke="#94a3b8"
				strokeWidth={1.25}
				strokeDasharray="4 3"
			/>
			<text
				x={padL - 6}
				y={targetY + 3}
				textAnchor="end"
				className="fill-muted-foreground text-[10px] tabular-nums"
			>
				{fmtCompactMoney(item.goal.targetMinor, currency, hideAmounts)}
			</text>

			{/* Projection line */}
			<path d={path} fill="none" stroke={stroke} strokeWidth={2.5} />
			{item.projectionCurve.map((pt, idx) =>
				idx === 0 || idx === item.projectionCurve.length - 1 ? (
					<circle
						key={pt.monthOffset}
						cx={toX(pt.monthOffset)}
						cy={toY(pt.balanceMinor)}
						r={3.5}
						fill={stroke}
					/>
				) : null,
			)}
			<text
				x={padL}
				y={height - 5}
				className="fill-muted-foreground text-[10px]"
			>
				Now
			</text>
			<text
				x={width - padR}
				y={height - 5}
				textAnchor="end"
				className="fill-muted-foreground text-[10px]"
			>
				Target:{" "}
				{item.projectionCurve[item.projectionCurve.length - 1]?.label ?? ""}
			</text>
		</svg>
	);
}
