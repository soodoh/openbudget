/**
 * THROWAWAY PROTOTYPE SHARED PRIMITIVES — do not merge to main.
 * Provides realistic OpenBudget chrome, rollover-aware progress bars with pacing tick,
 * Move Rollover dialog, and Quick-Fill menu. Layouts live exclusively in Variant A/B/C.
 */
import {
	ArrowRightLeft,
	BarChart3,
	CalendarClock,
	ChevronLeft,
	ChevronRight,
	Eye,
	EyeOff,
	LayoutDashboard,
	Monitor,
	Moon,
	RotateCcw,
	Settings,
	Sparkles,
	Sun,
	Wallet,
	Wand2,
} from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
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
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatCurrency } from "@/lib/currency";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import {
	CURRENT_DAY_OF_MONTH,
	CURRENT_MONTH,
	type ComputedForecastView,
	type ComputedMonthCell,
	DAYS_IN_CURRENT_MONTH,
	type ForecastState,
	MONTH_LONG_LABELS,
	MONTH_SHORT_LABELS,
	MONTHS_2026,
	type MonthKey,
	PACING_RATIO,
	type PlannedTarget,
	type QuickFillStrategy,
} from "./prototype-forecast-data";

export function formatAmount(
	minor: number,
	currency: string,
	hidden: boolean,
): string {
	if (hidden) return "••••";
	return formatCurrency(minor, currency);
}

export function formatSignedAmount(
	minor: number,
	currency: string,
	hidden: boolean,
): string {
	if (hidden) return "••••";
	if (minor > 0) return `+${formatCurrency(minor, currency)}`;
	return formatCurrency(minor, currency);
}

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

export function PrototypeAppChrome({
	state,
	onToggleHideAmounts,
	onResetDemo,
	children,
}: {
	state: ForecastState;
	onToggleHideAmounts: () => void;
	onResetDemo: () => void;
	children: React.ReactNode;
}) {
	const { theme, setTheme } = useTheme();
	const Icon = themeIcons[theme] ?? Monitor;

	function cycleTheme() {
		const idx = themeOrder.indexOf(theme as "light" | "dark" | "system");
		setTheme(themeOrder[(idx + 1) % themeOrder.length]);
	}

	const navItems = [
		{ label: "Dashboard", icon: LayoutDashboard, active: false },
		{ label: "Budget", icon: Wallet, active: true },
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
										Forecast Mode ·{" "}
										{state.layout === "flex" ? "Flex" : "Category"}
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
						<SidebarGroupLabel>Budget Accounts</SidebarGroupLabel>
						<SidebarGroupContent>
							<div className="space-y-1 px-2 text-xs text-muted-foreground">
								<div className="flex items-center justify-between py-1">
									<span className="truncate">Joint Checking</span>
									<span className="font-medium tabular-nums text-foreground">
										{formatAmount(842000, state.currency, state.hideAmounts)}
									</span>
								</div>
								<div className="flex items-center justify-between py-1">
									<span className="truncate">High-Yield Savings</span>
									<span className="font-medium tabular-nums text-foreground">
										{formatAmount(1570000, state.currency, state.hideAmounts)}
									</span>
								</div>
								<div className="flex items-center justify-between py-1">
									<span className="truncate">Sapphire Card</span>
									<span className="font-medium tabular-nums text-red-600 dark:text-red-400">
										{formatAmount(-124800, state.currency, state.hideAmounts)}
									</span>
								</div>
							</div>
						</SidebarGroupContent>
					</SidebarGroup>
				</SidebarContent>
				<SidebarFooter>
					<div className="rounded-lg border border-dashed border-amber-500/40 bg-amber-500/5 p-2 text-[11px] text-muted-foreground group-data-[collapsible=icon]:hidden">
						<div className="font-medium text-amber-700 dark:text-amber-300">
							Forecast UI Prototype
						</div>
						<p className="mt-0.5 leading-snug">
							In-memory demo · Today is May 18, 2026 (day 18/31). Use bottom bar
							or ←/→ keys to compare layouts.
						</p>
					</div>
				</SidebarFooter>
				<SidebarRail />
			</Sidebar>

			<SidebarInset className="min-w-0">
				<header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
					<SidebarTrigger className="-ml-1" />
					<Separator orientation="vertical" className="mr-2 !h-4" />
					<nav
						aria-label="Breadcrumb"
						className="flex min-w-0 items-center gap-2 text-sm"
					>
						<span className="truncate text-muted-foreground">
							Household 2026
						</span>
						<ChevronRight
							aria-hidden="true"
							className="size-4 shrink-0 text-muted-foreground"
						/>
						<span aria-current="page" className="truncate font-medium">
							Budget
						</span>
					</nav>
					<Badge variant="outline" className="hidden sm:inline-flex">
						USD
					</Badge>
					<Badge
						variant="secondary"
						className="hidden bg-indigo-500/10 text-indigo-700 sm:inline-flex dark:text-indigo-300"
					>
						Forecast Mode
					</Badge>
					<div className="ml-auto flex items-center gap-1.5">
						<Tooltip>
							<TooltipTrigger
								render={
									<Button
										variant="ghost"
										size="sm"
										onClick={onToggleHideAmounts}
										className="h-8 gap-1.5 text-xs"
									/>
								}
							>
								{state.hideAmounts ? (
									<EyeOff className="size-3.5" />
								) : (
									<Eye className="size-3.5" />
								)}
								<span className="hidden md:inline">
									{state.hideAmounts ? "Hidden" : "Hide Amounts"}
								</span>
							</TooltipTrigger>
							<TooltipContent>
								Toggle Hide Amounts privacy mode
							</TooltipContent>
						</Tooltip>
						<Tooltip>
							<TooltipTrigger
								render={
									<Button
										variant="ghost"
										size="sm"
										onClick={onResetDemo}
										className="h-8 gap-1.5 text-xs"
									/>
								}
							>
								<RotateCcw className="size-3.5" />
								<span className="hidden md:inline">Reset Demo</span>
							</TooltipTrigger>
							<TooltipContent>Reset in-memory demo data</TooltipContent>
						</Tooltip>
						<Tooltip>
							<TooltipTrigger
								render={
									<Button
										variant="ghost"
										size="icon"
										onClick={cycleTheme}
										className="size-8"
									/>
								}
							>
								<Icon className="size-4" />
								<span className="sr-only">Switch theme</span>
							</TooltipTrigger>
							<TooltipContent>Theme: {theme}</TooltipContent>
						</Tooltip>
					</div>
				</header>
				<div className="flex-1 overflow-auto p-4 pb-20 md:p-6 md:pb-24">
					{children}
				</div>
			</SidebarInset>
		</SidebarProvider>
	);
}

export function ForecastMonthNav({
	month,
	onChange,
}: {
	month: MonthKey;
	onChange: (month: MonthKey) => void;
}) {
	const idx = MONTHS_2026.indexOf(month);
	const canPrev = idx > 0;
	const canNext = idx < MONTHS_2026.length - 1;

	return (
		<div className="inline-flex items-center gap-1">
			<Button
				variant="outline"
				size="icon-sm"
				disabled={!canPrev}
				onClick={() => canPrev && onChange(MONTHS_2026[idx - 1])}
				aria-label="Previous month"
			>
				<ChevronLeft className="size-4" />
			</Button>
			<span className="min-w-[126px] text-center text-sm font-semibold tabular-nums">
				{MONTH_LONG_LABELS[month]}
			</span>
			<Button
				variant="outline"
				size="icon-sm"
				disabled={!canNext}
				onClick={() => canNext && onChange(MONTHS_2026[idx + 1])}
				aria-label="Next month"
			>
				<ChevronRight className="size-4" />
			</Button>
			{month !== CURRENT_MONTH && (
				<Button
					variant="ghost"
					size="sm"
					onClick={() => onChange(CURRENT_MONTH)}
					className="ml-0.5 text-xs"
				>
					Today
				</Button>
			)}
		</div>
	);
}

/**
 * Rollover-aware progress bar with current-day pacing tick.
 * Total budget envelope for spending = max(0, priorRollover + planned).
 * If remaining < 0 -> over budget (red).
 * If actual > budgetEnvelope * pacingRatio in current month -> ahead of pace (amber) unless Fixed.
 */
export function RolloverProgressBar({
	cell,
	currency,
	hideAmounts,
	kind = "expense",
	isFixed = false,
	showPacingTick = true,
	heightClass = "h-1.5",
	showInlineLabels = false,
}: {
	cell: ComputedMonthCell;
	currency: string;
	hideAmounts: boolean;
	kind?: "income" | "expense";
	isFixed?: boolean;
	showPacingTick?: boolean;
	heightClass?: string;
	showInlineLabels?: boolean;
}) {
	const availableEnvelope =
		kind === "income" ? cell.planned : cell.priorRollover + cell.planned;
	const isCurrentMonth = cell.month === CURRENT_MONTH;
	const isOverspent = kind === "expense" && cell.remaining < 0;
	const isNegativeCarry = cell.rolloverActive && cell.priorRollover < 0;

	let fillPercent = 0;
	if (kind === "income") {
		fillPercent =
			cell.planned > 0 ? Math.min(100, (cell.actual / cell.planned) * 100) : 0;
	} else if (availableEnvelope <= 0) {
		fillPercent = cell.actual > 0 || isNegativeCarry ? 100 : 0;
	} else {
		fillPercent = Math.min(100, Math.max(0, (cell.actual / availableEnvelope) * 100));
	}

	// Rollover cushion slice inside the available envelope (when positive rollover exists)
	const rolloverSharePercent =
		kind === "expense" && cell.rolloverActive && cell.priorRollover > 0 && availableEnvelope > 0
			? Math.min(100, (cell.priorRollover / availableEnvelope) * 100)
			: 0;

	const aheadOfPace =
		kind === "expense" &&
		!isFixed &&
		isCurrentMonth &&
		!isOverspent &&
		availableEnvelope > 0 &&
		cell.actual / availableEnvelope > PACING_RATIO + 0.08;

	const barColor =
		kind === "income"
			? fillPercent >= 100
				? "bg-emerald-500"
				: "bg-sky-500"
			: isOverspent
				? "bg-red-500"
				: aheadOfPace
					? "bg-amber-500"
					: "bg-emerald-500";

	const tooltipText =
		kind === "income"
			? `Received ${formatAmount(cell.actual, currency, hideAmounts)} of ${formatAmount(cell.planned, currency, hideAmounts)} expected`
			: cell.rolloverActive
				? `Prior Rollover (${formatSignedAmount(cell.priorRollover, currency, hideAmounts)}) + Planned (${formatAmount(cell.planned, currency, hideAmounts)}) − Actual (${formatAmount(cell.actual, currency, hideAmounts)}) = Remaining (${formatAmount(cell.remaining, currency, hideAmounts)})`
				: `Planned (${formatAmount(cell.planned, currency, hideAmounts)}) − Actual (${formatAmount(cell.actual, currency, hideAmounts)}) = Remaining (${formatAmount(cell.remaining, currency, hideAmounts)})`;

	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<div className="w-full space-y-1">
						<div
							className={cn(
								"relative w-full overflow-visible rounded-full bg-muted",
								heightClass,
							)}
						>
							{/* Positive rollover cushion tint on the right edge of track */}
							{rolloverSharePercent > 0 && (
								<div
									className="absolute inset-y-0 right-0 rounded-r-full bg-indigo-500/20"
									style={{ width: `${rolloverSharePercent}%` }}
								/>
							)}
							{/* Actual spent fill */}
							<div
								className={cn(
									"h-full rounded-full transition-all duration-200",
									barColor,
								)}
								style={{ width: `${fillPercent}%` }}
							/>
							{/* Current-day pacing tick */}
							{showPacingTick && isCurrentMonth && (
								<div
									className="pointer-events-none absolute -top-0.5 -bottom-0.5 w-0.5 rounded-full bg-foreground/75"
									style={{ left: `${PACING_RATIO * 100}%` }}
								/>
							)}
						</div>
						{showInlineLabels && (
							<div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
								<span>
									{Math.round(fillPercent)}%{" "}
									{kind === "income" ? "received" : "spent"}
									{isCurrentMonth && showPacingTick
										? ` · Day ${CURRENT_DAY_OF_MONTH}/${DAYS_IN_CURRENT_MONTH}`
										: ""}
								</span>
								{cell.rolloverActive && (
									<span
										className={cn(
											"font-medium",
											cell.priorRollover < 0
												? "text-red-600 dark:text-red-400"
												: "text-indigo-600 dark:text-indigo-400",
										)}
									>
										Rollover{" "}
										{formatSignedAmount(cell.priorRollover, currency, hideAmounts)}
									</span>
								)}
							</div>
						)}
					</div>
				}
			/>
			<TooltipContent className="max-w-xs text-xs">
				<p>{tooltipText}</p>
				{isCurrentMonth && showPacingTick && (
					<p className="mt-1 text-[11px] opacity-80">
						Vertical tick marks today (May {CURRENT_DAY_OF_MONTH} of{" "}
						{DAYS_IN_CURRENT_MONTH} · {Math.round(PACING_RATIO * 100)}% through
						month).
					</p>
				)}
			</TooltipContent>
		</Tooltip>
	);
}

export function QuickFillPopover({
	month,
	onApply,
	target,
	label = "Quick-Fill",
	size = "sm",
}: {
	month: MonthKey;
	onApply: (
		strategy: QuickFillStrategy,
		month: MonthKey,
		applyToFuture: boolean,
		target?: PlannedTarget,
	) => void;
	target?: PlannedTarget;
	label?: string;
	size?: "xs" | "sm";
}) {
	const [open, setOpen] = useState(false);
	const [applyToFuture, setApplyToFuture] = useState(false);

	const options: Array<{
		strategy: QuickFillStrategy;
		title: string;
		desc: string;
	}> = [
		{
			strategy: "last_month_planned",
			title: "Last Month's Planned",
			desc: "Copy prior month's planned amounts",
		},
		{
			strategy: "last_month_actual",
			title: "Last Month's Actual",
			desc: "Match what was actually spent last month",
		},
		{
			strategy: "three_month_avg_actual",
			title: "3-Month Average Actual",
			desc: "Smooth over the trailing 3 months",
		},
		{
			strategy: "scheduled",
			title: "Scheduled Transactions",
			desc: "Use recurring scheduled bills & income",
		},
	];

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				render={
					<Button variant="outline" size={size} className="gap-1.5">
						<Wand2 className="size-3.5" />
						<span>{label}</span>
					</Button>
				}
			/>
			<PopoverContent align="end" className="w-72 p-3">
				<div className="space-y-2.5">
					<div>
						<div className="text-xs font-semibold">
							Quick-Fill {MONTH_SHORT_LABELS[month]} Planned
						</div>
						<p className="text-[11px] text-muted-foreground">
							{target
								? "Populate this item's planned amount."
								: "Populate all visible planned rows."}
						</p>
					</div>
					<div className="space-y-1">
						{options.map((opt) => (
							<button
								key={opt.strategy}
								type="button"
								onClick={() => {
									onApply(opt.strategy, month, applyToFuture, target);
									setOpen(false);
								}}
								className="flex w-full flex-col rounded-md border border-transparent px-2.5 py-1.5 text-left transition-colors hover:border-border hover:bg-muted"
							>
								<span className="text-xs font-medium">{opt.title}</span>
								<span className="text-[11px] text-muted-foreground">
									{opt.desc}
								</span>
							</button>
						))}
					</div>
					<Separator />
					<label className="flex cursor-pointer items-center gap-2 text-xs">
						<input
							type="checkbox"
							checked={applyToFuture}
							onChange={(e) => setApplyToFuture(e.target.checked)}
							className="size-3.5 rounded accent-primary"
						/>
						<span>Apply to future months</span>
					</label>
				</div>
			</PopoverContent>
		</Popover>
	);
}

export function MoveRolloverDialog({
	open,
	onOpenChange,
	month,
	currency,
	hideAmounts,
	targets,
	defaultFromId,
	onMove,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	month: MonthKey;
	currency: string;
	hideAmounts: boolean;
	targets: ComputedForecastView["rolloverTargets"];
	defaultFromId?: string;
	onMove: (fromId: string, toId: string, amount: number, month: MonthKey) => void;
}) {
	const [fromId, setFromId] = useState(defaultFromId ?? targets[0]?.id ?? "");
	const [toId, setToId] = useState(
		targets.find((t) => t.id !== (defaultFromId ?? targets[0]?.id))?.id ?? "",
	);
	const [amountDraft, setAmountDraft] = useState("65");

	const effectiveFromId =
		targets.some((t) => t.id === fromId) ? fromId : (targets[0]?.id ?? "");
	const effectiveToId =
		targets.some((t) => t.id === toId && t.id !== effectiveFromId)
			? toId
			: (targets.find((t) => t.id !== effectiveFromId)?.id ?? "");

	function handleSubmit(e: React.FormEvent) {
		e.preventDefault();
		const minor = evaluateMinorExpression(amountDraft, currency);
		if (!minor || minor <= 0 || !effectiveFromId || !effectiveToId) return;
		onMove(effectiveFromId, effectiveToId, minor, month);
		onOpenChange(false);
	}

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle className="flex items-center gap-2">
						<ArrowRightLeft className="size-4" />
						Move Rollover ({MONTH_SHORT_LABELS[month]})
					</DialogTitle>
					<DialogDescription>
						Transfer Rollover carry between rollover-enabled items without
						creating fake transactions or changing <strong>Left to Budget</strong>.
					</DialogDescription>
				</DialogHeader>
				{targets.length < 2 ? (
					<p className="text-sm text-muted-foreground">
						Enable Rollover on at least two categories, groups, or the Flex
						Budget to move carry between them.
					</p>
				) : (
					<form onSubmit={handleSubmit} className="space-y-3">
						<div className="space-y-1">
							<Label htmlFor="move-from">From</Label>
							<select
								id="move-from"
								value={effectiveFromId}
								onChange={(e) => setFromId(e.target.value)}
								className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
							>
								{targets.map((t) => (
									<option key={t.id} value={t.id}>
										{t.label} (Carry:{" "}
										{formatSignedAmount(t.currentCarry, currency, hideAmounts)})
									</option>
								))}
							</select>
						</div>
						<div className="space-y-1">
							<Label htmlFor="move-to">To</Label>
							<select
								id="move-to"
								value={effectiveToId}
								onChange={(e) => setToId(e.target.value)}
								className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
							>
								{targets
									.filter((t) => t.id !== effectiveFromId)
									.map((t) => (
										<option key={t.id} value={t.id}>
											{t.label} (Carry:{" "}
											{formatSignedAmount(t.currentCarry, currency, hideAmounts)})
										</option>
									))}
							</select>
						</div>
						<div className="space-y-1">
							<Label htmlFor="move-amount">Amount (math supported)</Label>
							<Input
								id="move-amount"
								value={amountDraft}
								onChange={(e) => setAmountDraft(e.target.value)}
								placeholder="e.g. 65 or 120/2"
							/>
						</div>
						<div className="flex items-center gap-2 rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
							<Sparkles className="size-3.5 shrink-0 text-indigo-500" />
							<span>
								Invariant check: <strong>Left to Budget</strong> stays unchanged
								after moving Rollover.
							</span>
						</div>
						<DialogFooter>
							<Button
								type="button"
								variant="ghost"
								onClick={() => onOpenChange(false)}
							>
								Cancel
							</Button>
							<Button type="submit">Move Rollover</Button>
						</DialogFooter>
					</form>
				)}
			</DialogContent>
		</Dialog>
	);
}
