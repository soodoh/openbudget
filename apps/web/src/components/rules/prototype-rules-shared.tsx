/**
 * THROWAWAY PROTOTYPE SHARED PRIMITIVES — do not merge to main.
 * Provides OpenBudget app chrome, reconciled-safe Retroactive Apply confirmation dialog,
 * Tag pills, IF condition row editor, Auto-Split editor with live validation & residual
 * preview, and shared Quick Rule match counter. Layouts & Quick Rule UX live in Variants A/B/C.
 */
import {
	AlertTriangle,
	ArrowRightLeft,
	BarChart3,
	CalendarClock,
	Check,
	Eye,
	EyeOff,
	GitBranch,
	LayoutDashboard,
	ListFilter,
	Lock,
	Monitor,
	Moon,
	Plus,
	RotateCcw,
	Settings,
	ShieldAlert,
	Sparkles,
	Split,
	Sun,
	Tag as TagIcon,
	Trash2,
	Undo2,
	Wallet,
	X,
} from "lucide-react";
import { useMemo, useState } from "react";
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
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import {
	type AccountOperator,
	type AmountDirection,
	type AmountOperator,
	type AttributionOperator,
	type BudgetMode,
	type CategoryOperator,
	type ConditionField,
	computeSplitAllocations,
	DEMO_ACCOUNTS,
	DEMO_CATEGORIES,
	DEMO_GOALS,
	DEMO_MEMBERS,
	DEMO_TAGS,
	type DemoTag,
	type DemoTransaction,
	type EvaluatedTransaction,
	evaluateTransactionCascade,
	formatMoney,
	genId,
	getCategoryName,
	type MemberId,
	type MemoOperator,
	matchesCondition,
	type PayeeOperator,
	type QuickRuleDraft,
	type ReviewerValue,
	type RuleActions,
	type RuleCondition,
	type RulesPrototypeActions,
	type RulesPrototypeState,
	type SplitLineDraft,
	type SplitMode,
	type TagsOperator,
	type TextOperator,
	type TransactionRule,
} from "./prototype-rules-data";

// ============================================================================
// Tag Pills & Status Badges
// ============================================================================

const TAG_COLOR_CLASSES: Record<DemoTag["color"], string> = {
	blue: "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300",
	emerald:
		"border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
	amber:
		"border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
	violet:
		"border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300",
	rose: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
	slate:
		"border-slate-500/30 bg-slate-500/10 text-slate-700 dark:text-slate-300",
	cyan: "border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
};

const TAG_DOT_CLASSES: Record<DemoTag["color"], string> = {
	blue: "bg-blue-500",
	emerald: "bg-emerald-500",
	amber: "bg-amber-500",
	violet: "bg-violet-500",
	rose: "bg-rose-500",
	slate: "bg-slate-500",
	cyan: "bg-cyan-500",
};

export function TagPill({
	tagId,
	prefix,
	onRemove,
	size = "sm",
}: {
	tagId: string;
	prefix?: "+" | "−";
	onRemove?: () => void;
	size?: "xs" | "sm";
}) {
	const tag = DEMO_TAGS.find((t) => t.id === tagId);
	if (!tag) return null;
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1 rounded-full border font-medium whitespace-nowrap",
				TAG_COLOR_CLASSES[tag.color],
				size === "xs" ? "px-1.5 py-0 text-[10px]" : "px-2 py-0.5 text-[11px]",
			)}
		>
			<span
				className={cn(
					"size-1.5 shrink-0 rounded-full",
					TAG_DOT_CLASSES[tag.color],
				)}
			/>
			{prefix && <span className="font-bold">{prefix}</span>}
			<span>{tag.name}</span>
			{onRemove && (
				<button
					type="button"
					onClick={onRemove}
					className="ml-0.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10"
					aria-label={`Remove tag ${tag.name}`}
				>
					<X className="size-2.5" />
				</button>
			)}
		</span>
	);
}

export function TagMultiSelect({
	selectedIds,
	onChange,
	placeholder = "Add tag…",
}: {
	selectedIds: string[];
	onChange: (ids: string[]) => void;
	placeholder?: string;
}) {
	const toggle = (id: string) => {
		if (selectedIds.includes(id)) {
			onChange(selectedIds.filter((t) => t !== id));
		} else {
			onChange([...selectedIds, id]);
		}
	};

	return (
		<div className="flex flex-wrap items-center gap-1.5">
			{DEMO_TAGS.map((tag) => {
				const active = selectedIds.includes(tag.id);
				return (
					<button
						key={tag.id}
						type="button"
						onClick={() => toggle(tag.id)}
						className={cn(
							"inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors",
							active
								? TAG_COLOR_CLASSES[tag.color]
								: "border-border bg-background text-muted-foreground hover:bg-muted/60",
						)}
					>
						<span
							className={cn(
								"size-1.5 rounded-full",
								active ? TAG_DOT_CLASSES[tag.color] : "bg-muted-foreground/40",
							)}
						/>
						{tag.name}
						{active && <Check className="size-2.5" />}
					</button>
				);
			})}
			{selectedIds.length === 0 && (
				<span className="text-[11px] text-muted-foreground">{placeholder}</span>
			)}
		</div>
	);
}

// ============================================================================
// OpenBudget App Chrome
// ============================================================================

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

export function PrototypeRulesChrome({
	state,
	actions,
	children,
}: {
	state: RulesPrototypeState;
	actions: RulesPrototypeActions;
	children: React.ReactNode;
}) {
	const { theme, setTheme } = useTheme();
	const ThemeIcon = themeIcons[theme] ?? Monitor;

	function cycleTheme() {
		const idx = themeOrder.indexOf(theme as "light" | "dark" | "system");
		setTheme(themeOrder[(idx + 1) % themeOrder.length]);
	}

	const navItems = [
		{
			label: "Dashboard",
			icon: LayoutDashboard,
			active: false,
			onClick: undefined,
		},
		{
			label: "Budget",
			icon: Wallet,
			active: false,
			onClick: undefined,
		},
		{
			label: "Recurring",
			icon: CalendarClock,
			active: false,
			onClick: undefined,
		},
		{
			label: "Reports",
			icon: BarChart3,
			active: false,
			onClick: undefined,
		},
		{
			label: "All Accounts",
			icon: ListFilter,
			active: state.workspaceTab === "register",
			onClick: () => actions.setWorkspaceTab("register"),
		},
		{
			label: "Settings · Rules",
			icon: Settings,
			active: state.workspaceTab === "rules",
			onClick: () => actions.setWorkspaceTab("rules"),
		},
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
											: "Zero-Based Mode"}{" "}
										· Shared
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
											isActive={item.active}
											onClick={item.onClick}
											className={cn(
												!item.onClick && "opacity-60 cursor-default",
											)}
										>
											<item.icon className="size-4" />
											<span>{item.label}</span>
										</SidebarMenuButton>
									</SidebarMenuItem>
								))}
							</SidebarMenu>
						</SidebarGroupContent>
					</SidebarGroup>

					<SidebarGroup>
						<SidebarGroupLabel>Settings Sections</SidebarGroupLabel>
						<SidebarGroupContent>
							<SidebarMenu>
								{[
									{ label: "General", active: false },
									{
										label: "Transaction Rules",
										active: state.workspaceTab === "rules",
									},
									{ label: "Payees", active: false },
									{ label: "Tags", active: false },
									{ label: "Sharing & Review", active: false },
								].map((s) => (
									<SidebarMenuItem key={s.label}>
										<SidebarMenuButton
											isActive={s.active}
											onClick={
												s.label === "Transaction Rules"
													? () => actions.setWorkspaceTab("rules")
													: undefined
											}
											className={cn(
												s.label !== "Transaction Rules" &&
													"opacity-60 cursor-default",
											)}
										>
											{s.label === "Transaction Rules" ? (
												<GitBranch className="size-3.5" />
											) : (
												<TagIcon className="size-3.5 opacity-60" />
											)}
											<span className="text-xs">{s.label}</span>
										</SidebarMenuButton>
									</SidebarMenuItem>
								))}
							</SidebarMenu>
						</SidebarGroupContent>
					</SidebarGroup>

					<SidebarGroup>
						<SidebarGroupLabel>Accounts</SidebarGroupLabel>
						<SidebarGroupContent>
							<div className="space-y-1 px-2 text-xs text-muted-foreground">
								{DEMO_ACCOUNTS.map((acc) => (
									<button
										key={acc.id}
										type="button"
										onClick={() => actions.setWorkspaceTab("register")}
										className="flex w-full items-center justify-between rounded-md px-1.5 py-1 text-left transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
									>
										<span className="truncate">{acc.name}</span>
										<span className="text-[10px] uppercase opacity-70">
											{acc.kind}
										</span>
									</button>
								))}
							</div>
						</SidebarGroupContent>
					</SidebarGroup>
				</SidebarContent>

				<SidebarFooter>
					<div className="flex items-center justify-between px-2 py-1 text-xs text-muted-foreground">
						<span>Alex & Sam</span>
						<Badge variant="outline" className="text-[10px]">
							Prototype
						</Badge>
					</div>
				</SidebarFooter>
				<SidebarRail />
			</Sidebar>

			<SidebarInset className="min-w-0 bg-background">
				<header className="sticky top-0 z-30 flex h-12 shrink-0 items-center justify-between gap-2 border-b bg-background/95 px-4 backdrop-blur-sm">
					<div className="flex items-center gap-2 min-w-0">
						<SidebarTrigger />
						<Separator orientation="vertical" className="h-4" />
						<div className="inline-flex items-center rounded-lg border bg-muted/50 p-0.5">
							<button
								type="button"
								onClick={() => actions.setWorkspaceTab("rules")}
								className={cn(
									"inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
									state.workspaceTab === "rules"
										? "bg-background text-foreground shadow-xs"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								<GitBranch className="size-3.5" />
								Transaction Rules
								<Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
									{state.rules.filter((r) => r.enabled).length}/
									{state.rules.length}
								</Badge>
							</button>
							<button
								type="button"
								onClick={() => actions.setWorkspaceTab("register")}
								className={cn(
									"inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
									state.workspaceTab === "register"
										? "bg-background text-foreground shadow-xs"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								<Sparkles className="size-3.5" />
								Register Quick Rule Demo
							</button>
						</div>
					</div>

					<div className="flex items-center gap-1.5">
						<div
							className="hidden items-center rounded-md border bg-muted/40 p-0.5 text-[11px] md:inline-flex"
							title="Switch Budget Mode to preview mode-aware Hide wording & Goal linking"
						>
							<button
								type="button"
								onClick={() => actions.setBudgetMode("forecast")}
								className={cn(
									"rounded px-2 py-0.5 font-medium transition-colors",
									state.budgetMode === "forecast"
										? "bg-background text-foreground shadow-xs"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								Forecast
							</button>
							<button
								type="button"
								onClick={() => actions.setBudgetMode("zero-based")}
								className={cn(
									"rounded px-2 py-0.5 font-medium transition-colors",
									state.budgetMode === "zero-based"
										? "bg-background text-foreground shadow-xs"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								Zero-Based
							</button>
						</div>

						<Button
							variant="ghost"
							size="sm"
							onClick={actions.toggleHideAmounts}
							className="h-7 gap-1 px-2 text-xs"
							title="Toggle Hide Amounts"
						>
							{state.hideAmounts ? (
								<EyeOff className="size-3.5 text-amber-500" />
							) : (
								<Eye className="size-3.5" />
							)}
							<span className="hidden sm:inline">
								{state.hideAmounts ? "Hidden" : "Amounts"}
							</span>
						</Button>

						<Button
							variant="ghost"
							size="icon-sm"
							onClick={cycleTheme}
							title={`Theme: ${theme}`}
							className="size-7"
						>
							<ThemeIcon className="size-3.5" />
						</Button>

						<Button
							variant="outline"
							size="sm"
							onClick={actions.resetDemo}
							className="h-7 gap-1 px-2 text-xs"
						>
							<RotateCcw className="size-3" />
							<span className="hidden sm:inline">Reset</span>
						</Button>
					</div>
				</header>

				{state.lastApplyToast && (
					<div className="border-b bg-emerald-500/10 px-4 py-2 text-xs text-emerald-900 dark:text-emerald-200">
						<div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
							<div className="flex items-center gap-2">
								<Check className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
								<span>
									Applied <strong>{state.lastApplyToast.scopeLabel}</strong>:{" "}
									<strong>
										{state.lastApplyToast.updatedCount} transaction
										{state.lastApplyToast.updatedCount === 1 ? "" : "s"} updated
									</strong>
									{state.lastApplyToast.skippedReconciledCount > 0 && (
										<>
											{" "}
											· {state.lastApplyToast.skippedReconciledCount} reconciled
											skipped
										</>
									)}
									{state.lastApplyToast.includedReconciled && (
										<> · included reconciled rows</>
									)}
									{state.lastApplyToast.skippedProtectedCount > 0 && (
										<>
											{" "}
											· {state.lastApplyToast.skippedProtectedCount} system
											opening/adjustment protected
										</>
									)}
								</span>
							</div>
							<div className="flex items-center gap-1.5">
								{state.previousTransactions && (
									<Button
										size="sm"
										variant="outline"
										className="h-6 gap-1 border-emerald-600/30 bg-background/80 px-2 text-xs"
										onClick={actions.undoLastApply}
									>
										<Undo2 className="size-3" />
										Undo
									</Button>
								)}
								<Button
									size="icon-sm"
									variant="ghost"
									className="size-6"
									onClick={actions.dismissToast}
								>
									<X className="size-3.5" />
								</Button>
							</div>
						</div>
					</div>
				)}

				<main className="flex-1 pb-20">{children}</main>
			</SidebarInset>
		</SidebarProvider>
	);
}

// ============================================================================
// Reconciled-Safe Retroactive Apply Confirmation Dialog
// ============================================================================

export function RetroactiveApplyDialog({
	open,
	onOpenChange,
	ruleId,
	rules,
	transactions,
	budgetMode,
	hideAmounts,
	onConfirm,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	ruleId?: string;
	rules: TransactionRule[];
	transactions: DemoTransaction[];
	budgetMode: BudgetMode;
	hideAmounts: boolean;
	onConfirm: (opts: { ruleId?: string; includeReconciled: boolean }) => void;
}) {
	const [includeReconciled, setIncludeReconciled] = useState(false);

	const scopeRules = useMemo(
		() => (ruleId ? rules.filter((r) => r.id === ruleId) : rules),
		[ruleId, rules],
	);

	const preview = useMemo(() => {
		const evals = transactions.map((tx) =>
			evaluateTransactionCascade(tx, scopeRules, budgetMode),
		);
		const mutating = evals.filter(
			(e) => e.hasRuleMutations && !e.isProtectedSystem,
		);
		const normal = mutating.filter((e) => !e.isReconciled);
		const reconciled = mutating.filter((e) => e.isReconciled);
		const splitGuarded = evals.filter((e) =>
			e.steps.some((s) => s.splitGuarded),
		);
		const protectedRows = evals.filter((e) => e.isProtectedSystem);
		return { normal, reconciled, splitGuarded, protectedRows };
	}, [transactions, scopeRules, budgetMode]);

	const targetTitle = ruleId
		? (rules.find((r) => r.id === ruleId)?.name ?? "Selected Rule")
		: `All ${rules.filter((r) => r.enabled).length} enabled rules`;

	const willUpdateCount =
		preview.normal.length + (includeReconciled ? preview.reconciled.length : 0);

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next) setIncludeReconciled(false);
				onOpenChange(next);
			}}
		>
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle className="flex items-center gap-2">
						<Sparkles className="size-4 text-primary" />
						Apply retroactively to existing transactions
					</DialogTitle>
					<DialogDescription>
						Scope: <strong>{targetTitle}</strong>. Existing ledger rows will be
						evaluated in priority order with safety guards active.
					</DialogDescription>
				</DialogHeader>

				<div className="space-y-3 py-1">
					<div className="grid grid-cols-3 gap-2">
						<div className="rounded-lg border bg-muted/30 p-2.5">
							<div className="text-[11px] text-muted-foreground">
								Will update
							</div>
							<div className="text-lg font-semibold tabular-nums">
								{willUpdateCount}
							</div>
						</div>
						<div className="rounded-lg border bg-amber-500/10 p-2.5 border-amber-500/20">
							<div className="text-[11px] text-amber-800 dark:text-amber-300">
								Reconciled matched
							</div>
							<div className="text-lg font-semibold tabular-nums text-amber-900 dark:text-amber-200">
								{preview.reconciled.length}
							</div>
						</div>
						<div className="rounded-lg border bg-muted/30 p-2.5">
							<div className="text-[11px] text-muted-foreground">
								Already-split guarded
							</div>
							<div className="text-lg font-semibold tabular-nums">
								{preview.splitGuarded.length}
							</div>
						</div>
					</div>

					{preview.reconciled.length > 0 && (
						<label className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs cursor-pointer">
							<input
								type="checkbox"
								checked={includeReconciled}
								onChange={(e) => setIncludeReconciled(e.target.checked)}
								className="mt-0.5 size-4 rounded border-amber-500 accent-amber-600"
							/>
							<div className="space-y-1">
								<div className="flex items-center gap-1.5 font-medium text-amber-900 dark:text-amber-200">
									<Lock className="size-3.5" />
									Include {preview.reconciled.length} reconciled transaction
									{preview.reconciled.length === 1 ? "" : "s"}
								</div>
								<p className="text-muted-foreground leading-relaxed">
									Reconciled rows are skipped by default to protect locked
									statement history. Check to explicitly override (opening &
									reconciliation adjustment rows remain permanently protected).
								</p>
							</div>
						</label>
					)}

					{preview.splitGuarded.length > 0 && (
						<div className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
							<ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-blue-500" />
							<span>
								<strong>{preview.splitGuarded.length} already-split row</strong>{" "}
								won&apos;t have its category or split lines overwritten; only
								non-destructive actions (Payee, Tags, Hide) apply.
							</span>
						</div>
					)}

					<div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border bg-muted/20 p-2">
						{preview.normal.length === 0 &&
						(!includeReconciled || preview.reconciled.length === 0) ? (
							<p className="py-4 text-center text-xs text-muted-foreground">
								No unapplied changes match this scope right now.
							</p>
						) : (
							[
								...preview.normal,
								...(includeReconciled ? preview.reconciled : []),
							].map((ev) => (
								<div
									key={ev.before.id}
									className="flex items-center justify-between gap-2 rounded-md bg-background px-2.5 py-1.5 text-xs border"
								>
									<div className="min-w-0">
										<div className="flex items-center gap-1.5 truncate font-medium">
											{ev.isReconciled && (
												<Lock className="size-3 text-amber-500 shrink-0" />
											)}
											<span className="truncate">{ev.before.payee}</span>
											<span className="text-muted-foreground">→</span>
											<span className="truncate text-primary">
												{ev.after.payee}
											</span>
										</div>
										<div className="truncate text-[11px] text-muted-foreground">
											{ev.allChanges
												.map((c) => `${c.field}: ${c.after}`)
												.join(" · ")}
										</div>
									</div>
									<span className="shrink-0 font-mono text-[11px] tabular-nums">
										{formatMoney(ev.before.amountMinor, hideAmounts)}
									</span>
								</div>
							))
						)}
					</div>
				</div>

				<DialogFooter>
					<Button variant="outline" onClick={() => onOpenChange(false)}>
						Cancel
					</Button>
					<Button
						disabled={willUpdateCount === 0}
						onClick={() => {
							onConfirm({ ruleId, includeReconciled });
							setIncludeReconciled(false);
							onOpenChange(false);
						}}
					>
						Apply to {willUpdateCount} transaction
						{willUpdateCount === 1 ? "" : "s"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

// ============================================================================
// Reusable IF Condition Row Editor
// ============================================================================

const CONDITION_FIELD_LABELS: Record<ConditionField, string> = {
	original_statement: "Original Statement",
	payee: "Payee",
	amount: "Amount",
	account: "Account",
	category: "Category",
	memo: "Memo",
	tags: "Tags",
	attribution: "Attribution",
};

export function createDefaultCondition(field: ConditionField): RuleCondition {
	const id = genId("cond");
	switch (field) {
		case "original_statement":
			return { id, field, operator: "contains", value: "" };
		case "payee":
			return { id, field, operator: "is", value: "" };
		case "amount":
			return {
				id,
				field,
				direction: "outflow",
				operator: ">",
				valueMinor: 5000,
			};
		case "account":
			return { id, field, operator: "is", accountIds: ["acc-checking"] };
		case "category":
			return { id, field, operator: "is_uncategorized", categoryIds: [] };
		case "memo":
			return { id, field, operator: "contains", value: "" };
		case "tags":
			return { id, field, operator: "has_any", tagIds: ["tag-online"] };
		case "attribution":
			return { id, field, operator: "is", memberIds: ["shared"] };
	}
}

export function ConditionRowEditor({
	condition,
	onChange,
	onRemove,
	canRemove,
	compact = false,
}: {
	condition: RuleCondition;
	onChange: (next: RuleCondition) => void;
	onRemove: () => void;
	canRemove: boolean;
	compact?: boolean;
}) {
	const selectCls = cn(
		"rounded-md border border-input bg-background px-2 text-xs outline-none focus:border-ring focus:ring-2 focus:ring-ring/20",
		compact ? "h-7" : "h-8",
	);

	return (
		<div
			className={cn(
				"flex flex-wrap items-center gap-1.5 rounded-lg border bg-muted/20 p-2",
				compact && "p-1.5",
			)}
		>
			<select
				aria-label="Condition field"
				value={condition.field}
				onChange={(e) =>
					onChange(createDefaultCondition(e.target.value as ConditionField))
				}
				className={cn(selectCls, "font-medium")}
			>
				{(Object.keys(CONDITION_FIELD_LABELS) as ConditionField[]).map((f) => (
					<option key={f} value={f}>
						{CONDITION_FIELD_LABELS[f]}
					</option>
				))}
			</select>

			{condition.field === "original_statement" && (
				<>
					<select
						aria-label="Statement operator"
						value={condition.operator}
						onChange={(e) =>
							onChange({
								...condition,
								operator: e.target.value as TextOperator,
							})
						}
						className={selectCls}
					>
						<option value="contains">contains</option>
						<option value="equals">equals</option>
						<option value="starts_with">starts with</option>
						<option value="not_contains">does not contain</option>
						<option value="not_equals">does not equal</option>
					</select>
					<Input
						value={condition.value}
						onChange={(e) => onChange({ ...condition, value: e.target.value })}
						placeholder="e.g. AMZN MKTP"
						className={cn("min-w-36 flex-1 text-xs", compact ? "h-7" : "h-8")}
					/>
				</>
			)}

			{condition.field === "payee" && (
				<>
					<select
						aria-label="Payee operator"
						value={condition.operator}
						onChange={(e) =>
							onChange({
								...condition,
								operator: e.target.value as PayeeOperator,
							})
						}
						className={selectCls}
					>
						<option value="is">is</option>
						<option value="is_not">is not</option>
						<option value="contains">contains</option>
						<option value="not_contains">does not contain</option>
					</select>
					<Input
						value={condition.value}
						onChange={(e) => onChange({ ...condition, value: e.target.value })}
						placeholder="e.g. Amazon"
						className={cn("min-w-32 flex-1 text-xs", compact ? "h-7" : "h-8")}
					/>
				</>
			)}

			{condition.field === "amount" && (
				<>
					<select
						aria-label="Amount direction"
						value={condition.direction}
						onChange={(e) =>
							onChange({
								...condition,
								direction: e.target.value as AmountDirection,
							})
						}
						className={selectCls}
					>
						<option value="outflow">Outflow</option>
						<option value="inflow">Inflow</option>
						<option value="any">Any sign</option>
					</select>
					<select
						aria-label="Amount operator"
						value={condition.operator}
						onChange={(e) =>
							onChange({
								...condition,
								operator: e.target.value as AmountOperator,
								maxMinor:
									e.target.value === "between"
										? (condition.maxMinor ?? condition.valueMinor + 5000)
										: condition.maxMinor,
							})
						}
						className={selectCls}
					>
						<option value="=">=</option>
						<option value=">">&gt;</option>
						<option value=">=">&gt;=</option>
						<option value="<">&lt;</option>
						<option value="<=">&lt;=</option>
						<option value="between">between</option>
					</select>
					<div className="relative flex items-center">
						<span className="pointer-events-none absolute left-2 text-xs text-muted-foreground">
							$
						</span>
						<Input
							type="number"
							step="0.01"
							min="0"
							value={(condition.valueMinor / 100).toFixed(2)}
							onChange={(e) => {
								const parsed = Math.round(
									(Number.parseFloat(e.target.value) || 0) * 100,
								);
								onChange({ ...condition, valueMinor: Math.max(0, parsed) });
							}}
							className={cn(
								"w-24 pl-5 font-mono text-xs",
								compact ? "h-7" : "h-8",
							)}
						/>
					</div>
					{condition.operator === "between" && (
						<>
							<span className="text-xs text-muted-foreground">and</span>
							<div className="relative flex items-center">
								<span className="pointer-events-none absolute left-2 text-xs text-muted-foreground">
									$
								</span>
								<Input
									type="number"
									step="0.01"
									min="0"
									value={((condition.maxMinor ?? 0) / 100).toFixed(2)}
									onChange={(e) => {
										const parsed = Math.round(
											(Number.parseFloat(e.target.value) || 0) * 100,
										);
										onChange({ ...condition, maxMinor: Math.max(0, parsed) });
									}}
									className={cn(
										"w-24 pl-5 font-mono text-xs",
										compact ? "h-7" : "h-8",
									)}
								/>
							</div>
						</>
					)}
				</>
			)}

			{condition.field === "account" && (
				<>
					<select
						aria-label="Account operator"
						value={condition.operator}
						onChange={(e) =>
							onChange({
								...condition,
								operator: e.target.value as AccountOperator,
							})
						}
						className={selectCls}
					>
						<option value="is">is</option>
						<option value="is_not">is not</option>
					</select>
					<div className="flex flex-wrap gap-1 flex-1">
						{DEMO_ACCOUNTS.map((acc) => {
							const active = condition.accountIds.includes(acc.id);
							return (
								<button
									key={acc.id}
									type="button"
									onClick={() => {
										const next = active
											? condition.accountIds.filter((i) => i !== acc.id)
											: [...condition.accountIds, acc.id];
										onChange({ ...condition, accountIds: next });
									}}
									className={cn(
										"rounded-md border px-2 py-0.5 text-[11px] transition-colors",
										active
											? "border-primary bg-primary/10 text-primary font-medium"
											: "border-border bg-background text-muted-foreground hover:bg-muted",
									)}
								>
									{acc.name}
								</button>
							);
						})}
					</div>
				</>
			)}

			{condition.field === "category" && (
				<>
					<select
						aria-label="Category operator"
						value={condition.operator}
						onChange={(e) =>
							onChange({
								...condition,
								operator: e.target.value as CategoryOperator,
							})
						}
						className={selectCls}
					>
						<option value="is_uncategorized">is uncategorized</option>
						<option value="is">is</option>
						<option value="is_not">is not</option>
					</select>
					{condition.operator !== "is_uncategorized" && (
						<select
							aria-label="Select category"
							value={condition.categoryIds[0] ?? ""}
							onChange={(e) =>
								onChange({
									...condition,
									categoryIds: e.target.value ? [e.target.value] : [],
								})
							}
							className={cn(selectCls, "flex-1 min-w-36")}
						>
							<option value="">Choose category…</option>
							{DEMO_CATEGORIES.map((c) => (
								<option key={c.id} value={c.id}>
									{c.group} · {c.name}
								</option>
							))}
						</select>
					)}
				</>
			)}

			{condition.field === "memo" && (
				<>
					<select
						aria-label="Memo operator"
						value={condition.operator}
						onChange={(e) =>
							onChange({
								...condition,
								operator: e.target.value as MemoOperator,
							})
						}
						className={selectCls}
					>
						<option value="contains">contains</option>
						<option value="not_contains">does not contain</option>
						<option value="is_empty">is empty</option>
					</select>
					{condition.operator !== "is_empty" && (
						<Input
							value={condition.value}
							onChange={(e) =>
								onChange({ ...condition, value: e.target.value })
							}
							placeholder="Memo keyword…"
							className={cn("min-w-32 flex-1 text-xs", compact ? "h-7" : "h-8")}
						/>
					)}
				</>
			)}

			{condition.field === "tags" && (
				<>
					<select
						aria-label="Tags operator"
						value={condition.operator}
						onChange={(e) =>
							onChange({
								...condition,
								operator: e.target.value as TagsOperator,
							})
						}
						className={selectCls}
					>
						<option value="has_any">has any of</option>
						<option value="has_all">has all of</option>
						<option value="has_none">has none of</option>
					</select>
					<div className="flex-1">
						<TagMultiSelect
							selectedIds={condition.tagIds}
							onChange={(tagIds) => onChange({ ...condition, tagIds })}
						/>
					</div>
				</>
			)}

			{condition.field === "attribution" && (
				<>
					<select
						aria-label="Attribution operator"
						value={condition.operator}
						onChange={(e) =>
							onChange({
								...condition,
								operator: e.target.value as AttributionOperator,
							})
						}
						className={selectCls}
					>
						<option value="is">is</option>
						<option value="is_not">is not</option>
					</select>
					<div className="flex gap-1">
						{DEMO_MEMBERS.map((m) => {
							const active = condition.memberIds.includes(m.id);
							return (
								<button
									key={m.id}
									type="button"
									onClick={() => {
										const next = active
											? condition.memberIds.filter((id) => id !== m.id)
											: [...condition.memberIds, m.id];
										onChange({ ...condition, memberIds: next });
									}}
									className={cn(
										"rounded-md border px-2 py-0.5 text-[11px] font-medium",
										active
											? "border-primary bg-primary/10 text-primary"
											: "border-border bg-background text-muted-foreground",
									)}
								>
									{m.name}
								</button>
							);
						})}
					</div>
				</>
			)}

			<Button
				type="button"
				variant="ghost"
				size="icon-sm"
				disabled={!canRemove}
				onClick={onRemove}
				className="ml-auto size-7 text-muted-foreground hover:text-destructive"
				aria-label="Remove condition"
			>
				<Trash2 className="size-3.5" />
			</Button>
		</div>
	);
}

// ============================================================================
// Reusable Auto-Split Builder with Live Residual Validation
// ============================================================================

export function SplitLinesEditor({
	actions,
	sampleAmountMinor,
	hideAmounts,
	onChange,
}: {
	actions: RuleActions;
	sampleAmountMinor: number;
	hideAmounts: boolean;
	onChange: (patch: Partial<RuleActions>) => void;
}) {
	const switchSplitMode = (mode: SplitMode) => {
		let nextSplits: SplitLineDraft[] = actions.splits;
		if (nextSplits.length < 2) {
			nextSplits = [
				{
					id: genId("sp"),
					kind: mode === "percentage" ? "percent" : "fixed",
					value: mode === "percentage" ? 70 : 2500,
					categoryId: "cat-groceries",
					tagIds: [],
					attribution: "shared",
				},
				{
					id: genId("sp"),
					kind: mode === "fixed" ? "fixed" : "percent",
					value: mode === "fixed" ? 2500 : mode === "percentage" ? 30 : 100,
					categoryId: "cat-household",
					tagIds: [],
					attribution: "shared",
				},
			];
		} else if (mode === "percentage") {
			const even = Math.floor(100 / nextSplits.length);
			nextSplits = nextSplits.map((s, i) => ({
				...s,
				kind: "percent",
				value: i === 0 ? 100 - even * (nextSplits.length - 1) : even,
			}));
		} else if (mode === "fixed") {
			nextSplits = nextSplits.map((s) => ({
				...s,
				kind: "fixed",
				value: s.kind === "fixed" ? s.value : 2000,
			}));
		} else {
			nextSplits = nextSplits.map((s, i) => ({
				...s,
				kind: i === 0 ? "fixed" : "percent",
				value:
					i === 0 ? (s.kind === "fixed" ? s.value : 2500) : i === 1 ? 100 : 0,
			}));
		}
		onChange({ splitMode: mode, splits: nextSplits });
	};

	const updateLine = (id: string, patch: Partial<SplitLineDraft>) => {
		onChange({
			splits: actions.splits.map((s) => (s.id === id ? { ...s, ...patch } : s)),
		});
	};

	const addLine = () => {
		const isPercent =
			actions.splitMode === "percentage" ||
			actions.splitMode === "fixed_plus_remainder";
		onChange({
			splits: [
				...actions.splits,
				{
					id: genId("sp"),
					kind: isPercent ? "percent" : "fixed",
					value: isPercent ? 0 : 1000,
					categoryId: "cat-shopping",
					tagIds: [],
					attribution: "shared",
				},
			],
		});
	};

	const removeLine = (id: string) => {
		if (actions.splits.length <= 2) return;
		onChange({ splits: actions.splits.filter((s) => s.id !== id) });
	};

	const pctSum = actions.splits
		.filter((s) => s.kind === "percent")
		.reduce((acc, s) => acc + s.value, 0);
	const fixedSum = actions.splits
		.filter((s) => s.kind === "fixed")
		.reduce((acc, s) => acc + Math.round(s.value), 0);

	const sampleEval = computeSplitAllocations(
		sampleAmountMinor,
		actions.splitMode,
		actions.splits,
		"shared",
	);

	const COLORS = [
		"bg-emerald-500",
		"bg-blue-500",
		"bg-violet-500",
		"bg-amber-500",
		"bg-rose-500",
	];

	return (
		<div className="space-y-2.5 rounded-lg border bg-muted/20 p-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-1.5 text-xs font-medium">
					<Split className="size-3.5 text-primary" />
					Auto-Split Mode
				</div>
				<div className="inline-flex rounded-md border bg-background p-0.5 text-[11px]">
					{(
						[
							{ id: "percentage", label: "% of Total" },
							{ id: "fixed", label: "Fixed $" },
							{ id: "fixed_plus_remainder", label: "Fixed $ + % Remainder" },
						] as const
					).map((m) => (
						<button
							key={m.id}
							type="button"
							onClick={() => switchSplitMode(m.id)}
							className={cn(
								"rounded px-2 py-0.5 font-medium transition-colors",
								actions.splitMode === m.id
									? "bg-primary text-primary-foreground"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							{m.label}
						</button>
					))}
				</div>
			</div>

			{/* Proportional Bar for percentage / remainder */}
			{actions.splitMode !== "fixed" && (
				<div className="space-y-1">
					<div className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
						{actions.splits
							.filter((s) => s.kind === "percent")
							.map((s, idx) => (
								<div
									key={s.id}
									style={{ width: `${Math.max(0, Math.min(100, s.value))}%` }}
									className={cn(
										"h-full transition-all",
										COLORS[idx % COLORS.length],
									)}
								/>
							))}
					</div>
					<div className="flex items-center justify-between text-[11px]">
						<span className="text-muted-foreground">
							{actions.splitMode === "fixed_plus_remainder"
								? `Fixed: ${formatMoney(fixedSum, hideAmounts)} + Remainder split`
								: "1-cent rounding residual goes to largest split line"}
						</span>
						<span
							className={cn(
								"font-mono font-semibold tabular-nums",
								Math.abs(pctSum - 100) < 0.01
									? "text-emerald-600 dark:text-emerald-400"
									: "text-destructive",
							)}
						>
							{pctSum.toFixed(0)}% / 100%
						</span>
					</div>
				</div>
			)}

			<div className="space-y-1.5">
				{actions.splits.map((line, idx) => {
					const computedLine = sampleEval.ok
						? sampleEval.lines[idx]
						: undefined;
					const getsResidual =
						sampleEval.ok && sampleEval.residualTargetIndex === idx;
					return (
						<div
							key={line.id}
							className="grid grid-cols-1 gap-1.5 rounded-md border bg-background p-2 sm:grid-cols-[auto_1fr_auto_auto]"
						>
							<div className="flex items-center gap-1.5">
								{actions.splitMode === "fixed_plus_remainder" && (
									<select
										aria-label="Split line type"
										value={line.kind}
										onChange={(e) =>
											updateLine(line.id, {
												kind: e.target.value as "fixed" | "percent",
												value: e.target.value === "fixed" ? 2500 : 50,
											})
										}
										className="h-7 rounded border border-input bg-background px-1.5 text-[11px]"
									>
										<option value="fixed">Fixed $</option>
										<option value="percent">% Rem</option>
									</select>
								)}
								<div className="relative flex items-center">
									{line.kind === "fixed" && (
										<span className="pointer-events-none absolute left-2 text-[11px] text-muted-foreground">
											$
										</span>
									)}
									<Input
										type="number"
										step={line.kind === "fixed" ? "0.01" : "1"}
										min="0"
										value={
											line.kind === "fixed"
												? (line.value / 100).toFixed(2)
												: line.value
										}
										onChange={(e) => {
											const raw = Number.parseFloat(e.target.value) || 0;
											updateLine(line.id, {
												value:
													line.kind === "fixed"
														? Math.max(0, Math.round(raw * 100))
														: Math.max(0, Math.min(100, raw)),
											});
										}}
										className={cn(
											"h-7 w-20 font-mono text-xs tabular-nums",
											line.kind === "fixed" ? "pl-5" : "pr-6",
										)}
									/>
									{line.kind === "percent" && (
										<span className="pointer-events-none absolute right-2 text-[11px] text-muted-foreground">
											%
										</span>
									)}
								</div>
							</div>

							<div className="flex flex-wrap items-center gap-1.5">
								<select
									aria-label="Split category"
									value={line.categoryId}
									onChange={(e) =>
										updateLine(line.id, { categoryId: e.target.value })
									}
									className="h-7 min-w-32 flex-1 rounded border border-input bg-background px-2 text-xs"
								>
									{DEMO_CATEGORIES.map((c) => (
										<option key={c.id} value={c.id}>
											{c.name}
										</option>
									))}
								</select>
								<select
									aria-label="Split attribution"
									value={line.attribution ?? "shared"}
									onChange={(e) =>
										updateLine(line.id, {
											attribution: e.target.value as MemberId,
										})
									}
									className="h-7 rounded border border-input bg-background px-1.5 text-[11px] text-muted-foreground"
									title="Per-split Member Attribution"
								>
									{DEMO_MEMBERS.map((m) => (
										<option key={m.id} value={m.id}>
											{m.name}
										</option>
									))}
								</select>
								<Input
									value={line.memo ?? ""}
									onChange={(e) =>
										updateLine(line.id, { memo: e.target.value })
									}
									placeholder="Optional split memo"
									className="h-7 min-w-28 flex-1 text-xs"
								/>
							</div>

							<div className="flex items-center justify-end gap-1.5 text-right">
								{computedLine && (
									<span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] tabular-nums">
										{formatMoney(
											Math.abs(computedLine.amountMinor),
											hideAmounts,
										)}
										{getsResidual && (
											<span
												className="ml-1 text-[9px] text-amber-600 dark:text-amber-400"
												title="Receives +$0.01 rounding residual (largest line)"
											>
												+1¢
											</span>
										)}
									</span>
								)}
							</div>

							<Button
								type="button"
								variant="ghost"
								size="icon-sm"
								disabled={actions.splits.length <= 2}
								onClick={() => removeLine(line.id)}
								className="size-7 text-muted-foreground hover:text-destructive"
							>
								<Trash2 className="size-3.5" />
							</Button>
						</div>
					);
				})}
			</div>

			<div className="flex flex-wrap items-center justify-between gap-2">
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={addLine}
					className="h-7 gap-1 text-xs"
				>
					<Plus className="size-3" />
					Add split line
				</Button>
				<div className="text-[11px] text-muted-foreground">
					Sample {formatMoney(Math.abs(sampleAmountMinor), hideAmounts)}:{" "}
					{sampleEval.ok ? (
						<span className="text-foreground">
							{sampleEval.lines
								.map(
									(l) =>
										`${getCategoryName(l.categoryId)} ${formatMoney(Math.abs(l.amountMinor), hideAmounts)}`,
								)
								.join(" · ")}
						</span>
					) : (
						<span className="text-destructive">{sampleEval.error}</span>
					)}
				</div>
			</div>

			<div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
				<ShieldAlert className="size-3 shrink-0 text-blue-500" />
				<span>
					Already-split transactions are never overwritten by this split action
					(non-destructive actions still apply).
				</span>
			</div>
		</div>
	);
}

// ============================================================================
// Reusable THEN Classification & Field Editor
// ============================================================================

export function RuleActionsFields({
	rule,
	budgetMode,
	sampleAmountMinor,
	hideAmounts,
	onChangeActions,
}: {
	rule: TransactionRule;
	budgetMode: BudgetMode;
	sampleAmountMinor: number;
	hideAmounts: boolean;
	onChangeActions: (patch: Partial<RuleActions>) => void;
}) {
	const a = rule.actions;

	return (
		<div className="space-y-3">
			{/* Rename Payee */}
			<div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[140px_1fr] sm:items-center">
				<span className="text-xs font-medium text-muted-foreground">
					Set Payee
				</span>
				<Input
					aria-label="Set Payee"
					value={a.setPayee ?? ""}
					onChange={(e) =>
						onChangeActions({ setPayee: e.target.value || undefined })
					}
					placeholder="Leave unchanged (e.g. Amazon)"
					className="h-8 text-xs"
				/>
			</div>

			{/* Mutually exclusive Classification switcher */}
			<div className="space-y-2 rounded-lg border p-2.5">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<span className="text-xs font-medium">
						Classification{" "}
						<span className="font-normal text-muted-foreground">
							(mutually exclusive)
						</span>
					</span>
					<div className="inline-flex rounded-md border bg-muted/40 p-0.5 text-[11px]">
						{(
							[
								{ id: "none", label: "Unchanged" },
								{ id: "category", label: "Set Category" },
								{ id: "split", label: "Auto-Split" },
								{ id: "transfer", label: "Convert to Transfer" },
							] as const
						).map((opt) => (
							<button
								key={opt.id}
								type="button"
								onClick={() => {
									if (opt.id === "split" && a.splits.length < 2) {
										onChangeActions({
											classificationMode: "split",
											splitMode: "percentage",
											splits: [
												{
													id: genId("sp"),
													kind: "percent",
													value: 70,
													categoryId: "cat-groceries",
													tagIds: [],
													attribution: "shared",
												},
												{
													id: genId("sp"),
													kind: "percent",
													value: 30,
													categoryId: "cat-household",
													tagIds: [],
													attribution: "shared",
												},
											],
										});
									} else if (opt.id === "transfer" && !a.transferAccountId) {
										onChangeActions({
											classificationMode: "transfer",
											transferAccountId: "acc-sapphire",
										});
									} else if (opt.id === "category" && !a.setCategoryId) {
										onChangeActions({
											classificationMode: "category",
											setCategoryId: "cat-groceries",
										});
									} else {
										onChangeActions({ classificationMode: opt.id });
									}
								}}
								className={cn(
									"rounded px-2 py-0.5 font-medium transition-colors",
									a.classificationMode === opt.id
										? "bg-background text-foreground shadow-xs"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								{opt.label}
							</button>
						))}
					</div>
				</div>

				{a.classificationMode === "category" && (
					<div className="flex flex-wrap items-center gap-2">
						<select
							aria-label="Target category"
							value={a.setCategoryId ?? ""}
							onChange={(e) =>
								onChangeActions({
									setCategoryId: e.target.value || undefined,
								})
							}
							className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-xs"
						>
							<option value="">Choose category…</option>
							{DEMO_CATEGORIES.map((c) => (
								<option key={c.id} value={c.id}>
									{c.group} · {c.name}
								</option>
							))}
						</select>
						<span className="text-[11px] text-muted-foreground">
							Skipped on Budget↔Budget transfers & already-split rows
						</span>
					</div>
				)}

				{a.classificationMode === "transfer" && (
					<div className="space-y-1.5">
						<div className="flex items-center gap-2">
							<ArrowRightLeft className="size-3.5 text-primary shrink-0" />
							<select
								aria-label="Transfer destination account"
								value={a.transferAccountId ?? ""}
								onChange={(e) =>
									onChangeActions({
										transferAccountId: e.target.value || undefined,
									})
								}
								className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-xs"
							>
								{DEMO_ACCOUNTS.map((acc) => (
									<option key={acc.id} value={acc.id}>
										{acc.name} ({acc.kind})
									</option>
								))}
							</select>
						</div>
						<p className="text-[11px] text-muted-foreground">
							Converts imported autopay/transfer into a paired transfer or links
							an existing ±5-day counterpart. Clears category & splits.
						</p>
					</div>
				)}

				{a.classificationMode === "split" && (
					<SplitLinesEditor
						actions={a}
						sampleAmountMinor={sampleAmountMinor}
						hideAmounts={hideAmounts}
						onChange={onChangeActions}
					/>
				)}
			</div>

			{/* Tags */}
			<div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[140px_1fr] sm:items-start">
				<span className="pt-1 text-xs font-medium text-muted-foreground">
					Add Tags
				</span>
				<TagMultiSelect
					selectedIds={a.addTagIds}
					onChange={(addTagIds) => onChangeActions({ addTagIds })}
					placeholder="Tags accumulate across cascading rules"
				/>
			</div>

			{/* Memo */}
			<div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[140px_1fr] sm:items-center">
				<span className="text-xs font-medium text-muted-foreground">
					Set Memo
				</span>
				<div className="flex gap-1.5">
					<select
						aria-label="Memo action mode"
						value={a.memoMode ?? ""}
						onChange={(e) =>
							onChangeActions({
								memoMode: (e.target.value || undefined) as
									| RuleActions["memoMode"]
									| undefined,
							})
						}
						className="h-8 rounded-md border border-input bg-background px-2 text-xs"
					>
						<option value="">Unchanged</option>
						<option value="replace">Replace</option>
						<option value="append">Append</option>
						<option value="set_if_empty">Set if empty</option>
					</select>
					{a.memoMode && (
						<Input
							value={a.setMemo ?? ""}
							onChange={(e) => onChangeActions({ setMemo: e.target.value })}
							placeholder="Memo text…"
							className="h-8 flex-1 text-xs"
						/>
					)}
				</div>
			</div>

			{/* Review Status + Attribution + Goal + Hide */}
			<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
				<div className="space-y-1">
					<span className="block text-[11px] font-medium text-muted-foreground">
						Review Queue Status
					</span>
					<div className="flex gap-1.5">
						<select
							aria-label="Review status action"
							value={a.reviewStatus ?? ""}
							onChange={(e) =>
								onChangeActions({
									reviewStatus: (e.target.value || undefined) as
										| "needs_review"
										| "reviewed"
										| undefined,
									reviewer:
										e.target.value === "needs_review"
											? (a.reviewer ?? "anyone")
											: undefined,
								})
							}
							className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-xs"
						>
							<option value="">Unchanged</option>
							<option value="needs_review">Flag Needs Review</option>
							<option value="reviewed">Mark Reviewed</option>
						</select>
						{a.reviewStatus === "needs_review" && (
							<select
								aria-label="Assign Reviewer"
								value={a.reviewer ?? "anyone"}
								onChange={(e) =>
									onChangeActions({
										reviewer: e.target.value as ReviewerValue,
									})
								}
								className="h-8 rounded-md border border-input bg-background px-2 text-xs"
							>
								<option value="anyone">Anyone</option>
								<option value="alex">Alex</option>
								<option value="sam">Sam</option>
							</select>
						)}
					</div>
				</div>

				<div className="space-y-1">
					<span className="block text-[11px] font-medium text-muted-foreground">
						Member Attribution
					</span>
					<select
						aria-label="Set Member Attribution"
						value={a.setAttribution ?? ""}
						onChange={(e) =>
							onChangeActions({
								setAttribution: (e.target.value || undefined) as
									| MemberId
									| undefined,
							})
						}
						className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
					>
						<option value="">Unchanged</option>
						{DEMO_MEMBERS.map((m) => (
							<option key={m.id} value={m.id}>
								{m.name}
							</option>
						))}
					</select>
				</div>

				{budgetMode === "forecast" && (
					<div className="space-y-1">
						<span className="block text-[11px] font-medium text-muted-foreground">
							Link to Goal (Forecast Mode)
						</span>
						<select
							aria-label="Link to Goal"
							value={a.linkGoalId ?? ""}
							onChange={(e) =>
								onChangeActions({
									linkGoalId: e.target.value || undefined,
								})
							}
							className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
						>
							<option value="">None</option>
							{DEMO_GOALS.map((g) => (
								<option key={g.id} value={g.id}>
									{g.name} ({g.type})
								</option>
							))}
						</select>
					</div>
				)}

				<label className="flex items-center gap-2 rounded-md border bg-muted/20 px-2.5 py-2 text-xs cursor-pointer self-end h-8">
					<input
						type="checkbox"
						checked={Boolean(a.hideTransaction)}
						onChange={(e) =>
							onChangeActions({ hideTransaction: e.target.checked })
						}
						className="size-3.5 accent-primary"
					/>
					<span className="truncate">
						{budgetMode === "forecast"
							? "Hide from budget & reports"
							: "Hide from reports"}
					</span>
				</label>
			</div>
		</div>
	);
}

// ============================================================================
// Quick Rule Historical Match Counter
// ============================================================================

export function countQuickRuleMatches(
	draft: QuickRuleDraft,
	transactions: DemoTransaction[],
): {
	total: number;
	open: number;
	reconciled: number;
	matched: DemoTransaction[];
} {
	const cond: RuleCondition =
		draft.matchOn === "statement_contains"
			? {
					id: "qr",
					field: "original_statement",
					operator: "contains",
					value: draft.matchValue,
				}
			: {
					id: "qr",
					field: "payee",
					operator: "is",
					value: draft.matchValue,
				};

	const matched = transactions.filter(
		(tx) => !tx.systemType && matchesCondition(tx, cond),
	);
	const reconciled = matched.filter((tx) => tx.isReconciled).length;
	return {
		total: matched.length,
		open: matched.length - reconciled,
		reconciled,
		matched,
	};
}

// ============================================================================
// Validation Banner
// ============================================================================

export function ValidationIssuesBanner({
	issues,
}: {
	issues: Array<{ severity: "error" | "warning"; message: string }>;
}) {
	if (issues.length === 0) return null;
	return (
		<div className="space-y-1.5">
			{issues.map((issue) => (
				<div
					key={`${issue.severity}-${issue.message}`}
					className={cn(
						"flex items-start gap-2 rounded-lg border px-3 py-2 text-xs",
						issue.severity === "error"
							? "border-destructive/40 bg-destructive/10 text-destructive"
							: "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200",
					)}
				>
					<AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
					<span>{issue.message}</span>
				</div>
			))}
		</div>
	);
}

export function getCascadeBadgeMeta(ev: EvaluatedTransaction, ruleId: string) {
	const step = ev.steps.find((s) => s.ruleId === ruleId);
	if (!step) return null;
	if (step.status === "matched") {
		if (step.stoppedAfter) {
			return {
				label: "Matched · STOP",
				tone: "bg-amber-500/15 text-amber-800 border-amber-500/30 dark:text-amber-300",
			};
		}
		return {
			label: "Matched",
			tone: "bg-emerald-500/15 text-emerald-700 border-emerald-500/30 dark:text-emerald-300",
		};
	}
	if (step.status === "halted_by_prior") {
		return {
			label: `Stopped by ${step.haltedByRuleName}`,
			tone: "bg-rose-500/15 text-rose-700 border-rose-500/30 dark:text-rose-300",
		};
	}
	return null;
}
