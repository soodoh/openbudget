/**
 * THROWAWAY PROTOTYPE VARIANT C (REFINED) — Dense Table Studio + Transaction X-Ray
 * with three structurally distinct spacious Rule Editor layouts to test:
 * - C1 ("Page Split"): Dedicated full-workspace Split-Canvas Editor (58% Builder | 42% Live Diff)
 *   with breadcrumb back to Rules Table and Prev/Next rule navigation.
 * - C2 ("Wide Drawer"): True 92vw (up to 1240px) slide-over drawer fixing the sm:max-w-sm clamp,
 *   keeping the Rules Table visible behind the backdrop (58% Builder | 42% Live Diff).
 * - C3 ("Top/Bottom Studio"): Full-width side-by-side IF | THEN Builder on top (maximum width for
 *   complex Auto-Splits) paired with a full-width Register-Style Live Diff Table underneath.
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
	AlertTriangle,
	ArrowLeft,
	ArrowRight,
	CheckCircle2,
	ChevronLeft,
	ChevronRight,
	Copy,
	FlaskConical,
	GripVertical,
	Lock,
	OctagonX,
	Pencil,
	Play,
	Plus,
	Search,
	ShieldAlert,
	SkipForward,
	Sparkles,
	Table2,
	Trash2,
	Wand2,
	Zap,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetFooter,
	SheetHeader,
	SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import {
	type BudgetMode,
	DEMO_ACCOUNTS,
	DEMO_CATEGORIES,
	type DemoTransaction,
	describeActions,
	describeCondition,
	type EvaluatedTransaction,
	evaluateTransactionCascade,
	formatMoney,
	getAccountName,
	getCategoryName,
	type RulesPrototypeActions,
	type RulesPrototypeComputed,
	type RulesPrototypeState,
	type TransactionRule,
} from "./prototype-rules-data";
import {
	ConditionRowEditor,
	countQuickRuleMatches,
	createDefaultCondition,
	RetroactiveApplyDialog,
	RuleActionsFields,
	TagPill,
	ValidationIssuesBanner,
} from "./prototype-rules-shared";

export type VariantCEditorLayout = "page-split" | "wide-sheet" | "top-bottom";

interface VariantCProps {
	state: RulesPrototypeState;
	computed: RulesPrototypeComputed;
	actions: RulesPrototypeActions;
	editorLayout: VariantCEditorLayout;
	editorOpen: boolean;
	onEditorOpenChange: (open: boolean) => void;
}

type TableFilter = "all" | "splits" | "transfers" | "stop" | "warnings";

// ============================================================================
// Sortable Dense Table Row
// ============================================================================

function SortableRuleTableRow({
	rule,
	index,
	dragDisabled,
	matchCount,
	hasError,
	hasWarning,
	budgetMode,
	hideAmounts,
	onEdit,
	onToggleEnabled,
	onToggleStop,
	onApply,
	onDelete,
}: {
	rule: TransactionRule;
	index: number;
	dragDisabled: boolean;
	matchCount: number;
	hasError: boolean;
	hasWarning: boolean;
	budgetMode: BudgetMode;
	hideAmounts: boolean;
	onEdit: () => void;
	onToggleEnabled: () => void;
	onToggleStop: () => void;
	onApply: () => void;
	onDelete: () => void;
}) {
	const {
		attributes,
		listeners,
		setNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable({ id: rule.id, disabled: dragDisabled });

	const style = {
		transform: CSS.Transform.toString(transform),
		transition,
	};

	const condSummary = rule.conditions
		.map((c) => describeCondition(c, hideAmounts))
		.join(" & ");
	const actionSummary = describeActions(
		rule.actions,
		budgetMode,
		hideAmounts,
	).join(" · ");

	return (
		<tr
			ref={setNodeRef}
			style={style}
			className={cn(
				"group transition-colors hover:bg-muted/30",
				!rule.enabled && "opacity-60",
				isDragging && "bg-muted shadow-lg",
			)}
		>
			<td className="w-14 px-2 py-2.5 align-middle">
				<div className="flex items-center gap-1.5">
					<button
						type="button"
						{...attributes}
						{...listeners}
						disabled={dragDisabled}
						className={cn(
							"touch-none text-muted-foreground",
							dragDisabled
								? "cursor-not-allowed opacity-30"
								: "cursor-grab hover:text-foreground active:cursor-grabbing",
						)}
						title={
							dragDisabled
								? "Clear search/filter to reorder priority"
								: "Drag to reorder priority"
						}
					>
						<GripVertical className="size-4" />
					</button>
					<span className="font-mono text-[11px] font-semibold text-muted-foreground">
						#{index + 1}
					</span>
				</div>
			</td>

			<td className="px-3 py-2.5 align-middle">
				<button
					type="button"
					onClick={onEdit}
					className="block max-w-md text-left"
				>
					<div className="flex items-center gap-1.5">
						<span className="font-semibold text-foreground group-hover:text-primary">
							{rule.name}
						</span>
						{(hasError || hasWarning) && (
							<span
								className={cn(
									"inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium",
									hasError
										? "bg-destructive/15 text-destructive"
										: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
								)}
							>
								<AlertTriangle className="size-2.5" />
								{hasError ? "Error" : "Check"}
							</span>
						)}
					</div>
					<div className="mt-0.5 truncate text-[11px] text-muted-foreground">
						<span className="font-medium text-blue-600 dark:text-blue-400">
							IF
						</span>{" "}
						{condSummary}
					</div>
				</button>
			</td>

			<td className="px-3 py-2.5 align-middle">
				<div className="max-w-xs truncate text-[11px] text-foreground">
					{actionSummary || (
						<span className="italic text-muted-foreground">No actions</span>
					)}
				</div>
			</td>

			<td className="px-3 py-2.5 align-middle">
				<button
					type="button"
					onClick={onToggleStop}
					className={cn(
						"inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors",
						rule.stopProcessing
							? "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300"
							: "border-border bg-background text-muted-foreground hover:bg-muted",
					)}
					title="Toggle Stop Processing Further Rules"
				>
					<OctagonX className="size-2.5" />
					{rule.stopProcessing ? "STOP" : "Continue"}
				</button>
			</td>

			<td className="px-3 py-2.5 align-middle text-right">
				<Badge
					variant="secondary"
					className="font-mono text-[11px] tabular-nums"
				>
					{matchCount}
				</Badge>
			</td>

			<td className="px-3 py-2.5 align-middle text-center">
				<button
					type="button"
					role="switch"
					aria-checked={rule.enabled}
					aria-label={`Enable ${rule.name}`}
					onClick={onToggleEnabled}
					className={cn(
						"inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors",
						rule.enabled ? "bg-primary" : "bg-muted-foreground/30",
					)}
				>
					<span
						className={cn(
							"size-3 rounded-full bg-white shadow-xs transition-transform",
							rule.enabled ? "translate-x-3" : "translate-x-0",
						)}
					/>
				</button>
			</td>

			<td className="px-3 py-2.5 align-middle text-right">
				<div className="inline-flex items-center gap-1">
					<Button
						size="sm"
						variant="ghost"
						className="h-7 gap-1 px-2 text-xs"
						onClick={onEdit}
					>
						<Pencil className="size-3" />
						Edit
					</Button>
					<Button
						size="icon-sm"
						variant="ghost"
						className="size-7"
						title="Apply rule retroactively"
						onClick={onApply}
					>
						<Play className="size-3" />
					</Button>
					<Button
						size="icon-sm"
						variant="ghost"
						className="size-7 text-muted-foreground hover:text-destructive"
						title="Delete rule"
						onClick={onDelete}
					>
						<Trash2 className="size-3" />
					</Button>
				</div>
			</td>
		</tr>
	);
}

// ============================================================================
// Spacious Live Diff Cards (for C1 Full-Page Split & C2 Wide Drawer)
// ============================================================================

function SpaciousDiffCards({
	matches,
	rules,
	hideAmounts,
	onOpenXray,
}: {
	matches: EvaluatedTransaction[];
	rules: TransactionRule[];
	hideAmounts: boolean;
	onOpenXray: (txId: string) => void;
}) {
	if (matches.length === 0) {
		return (
			<div className="rounded-xl border border-dashed bg-background py-12 text-center text-xs text-muted-foreground">
				No sample transactions match these IF conditions yet.
			</div>
		);
	}

	return (
		<div className="space-y-3">
			{matches.map((ev) => {
				const splitGuarded = ev.steps.some((s) => s.splitGuarded);
				return (
					<div
						key={ev.before.id}
						className="overflow-hidden rounded-xl border bg-background text-xs shadow-2xs"
					>
						{/* Card header */}
						<div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-3.5 py-2">
							<div className="flex items-center gap-2 min-w-0">
								<span className="font-mono text-[11px] text-muted-foreground">
									{ev.before.date}
								</span>
								<span className="text-muted-foreground">·</span>
								<span className="truncate font-medium">
									{getAccountName(ev.before.accountId)}
								</span>
								{ev.isReconciled && (
									<Badge
										variant="outline"
										className="h-4 border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-800 dark:text-amber-300"
									>
										<Lock className="size-2.5" />
										Reconciled (skipped by default)
									</Badge>
								)}
								{splitGuarded && (
									<Badge
										variant="outline"
										className="h-4 border-blue-500/40 bg-blue-500/10 text-[10px] text-blue-700 dark:text-blue-300"
									>
										<ShieldAlert className="size-2.5" />
										Already split guarded
									</Badge>
								)}
							</div>
							<div className="flex items-center gap-2">
								<span className="font-mono text-xs font-semibold tabular-nums">
									{formatMoney(ev.before.amountMinor, hideAmounts)}
								</span>
								<Button
									type="button"
									size="sm"
									variant="ghost"
									className="h-6 gap-1 px-1.5 text-[10px] text-muted-foreground hover:text-primary"
									onClick={() => onOpenXray(ev.before.id)}
									title="Inspect full cascade trace in Transaction X-Ray"
								>
									<FlaskConical className="size-3" />
									X-Ray
								</Button>
							</div>
						</div>

						{/* Stacked Before -> After layout (clean, never squished!) */}
						<div className="divide-y">
							{/* Payee / Statement */}
							<div className="px-3.5 py-2.5">
								<div className="flex flex-wrap items-baseline justify-between gap-2">
									<div className="min-w-0">
										<div className="font-mono text-[10px] text-muted-foreground">
											Statement: {ev.before.originalStatement}
										</div>
										<div className="mt-0.5 flex flex-wrap items-center gap-1.5">
											{ev.before.payee !== ev.after.payee ? (
												<>
													<span className="text-muted-foreground line-through">
														{ev.before.payee}
													</span>
													<ArrowRight className="size-3 text-emerald-600 dark:text-emerald-400" />
													<span className="font-semibold text-emerald-700 dark:text-emerald-300">
														{ev.after.payee}
													</span>
												</>
											) : (
												<span className="font-semibold">{ev.after.payee}</span>
											)}
										</div>
									</div>
								</div>
							</div>

							{/* Classification / Split / Transfer */}
							<div className="px-3.5 py-2.5 space-y-1.5">
								<div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
									Classification After Cascade
								</div>
								{ev.after.transferAccountId ? (
									<div className="flex items-center gap-2">
										<span className="text-muted-foreground line-through">
											{getCategoryName(ev.before.categoryId)}
										</span>
										<ArrowRight className="size-3 text-primary" />
										<Badge
											variant="outline"
											className="border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300"
										>
											Transfer ↔ {getAccountName(ev.after.transferAccountId)}
										</Badge>
									</div>
								) : ev.after.splits ? (
									<div className="space-y-1 rounded-lg border bg-muted/20 p-2">
										<div className="flex items-center justify-between text-[11px] font-semibold">
											<span>
												{splitGuarded
													? "Existing manual split preserved"
													: `Auto-Split (${ev.after.splits.length} lines)`}
											</span>
											<span className="font-mono text-muted-foreground">
												Total:{" "}
												{formatMoney(
													Math.abs(ev.before.amountMinor),
													hideAmounts,
												)}
											</span>
										</div>
										<div className="divide-y">
											{ev.after.splits.map((s) => (
												<div
													key={s.id}
													className="flex items-center justify-between gap-2 py-1 text-[11px]"
												>
													<div className="min-w-0">
														<span className="font-medium">
															{getCategoryName(s.categoryId)}
														</span>
														{s.memo && (
															<span className="ml-1.5 text-muted-foreground">
																· {s.memo}
															</span>
														)}
													</div>
													<div className="flex items-center gap-1.5 shrink-0">
														<Badge
															variant="outline"
															className="h-4 px-1 text-[9px]"
														>
															{s.attribution}
														</Badge>
														<span className="font-mono font-medium tabular-nums">
															{formatMoney(
																Math.abs(s.amountMinor),
																hideAmounts,
															)}
														</span>
													</div>
												</div>
											))}
										</div>
									</div>
								) : (
									<div className="flex flex-wrap items-center gap-1.5">
										{ev.before.categoryId !== ev.after.categoryId ? (
											<>
												<span className="text-muted-foreground line-through">
													{getCategoryName(ev.before.categoryId)}
												</span>
												<ArrowRight className="size-3 text-emerald-600 dark:text-emerald-400" />
												<span className="font-semibold text-emerald-700 dark:text-emerald-300">
													{getCategoryName(ev.after.categoryId)}
												</span>
											</>
										) : (
											<span>{getCategoryName(ev.after.categoryId)}</span>
										)}
										{ev.fallbackCategory && (
											<span className="rounded bg-blue-500/10 px-1.5 py-0.5 text-[10px] text-blue-700 dark:text-blue-300">
												Payee fallback: {ev.fallbackCategory.reason}
											</span>
										)}
									</div>
								)}
							</div>

							{/* Tags, Memo, Review & Cascade Chain */}
							<div className="flex flex-wrap items-center justify-between gap-2 bg-muted/15 px-3.5 py-2">
								<div className="flex flex-wrap items-center gap-1">
									{ev.after.tagIds.map((tid) => (
										<TagPill key={tid} tagId={tid} size="xs" />
									))}
									{ev.after.isHidden && (
										<Badge variant="secondary" className="text-[10px]">
											Hidden
										</Badge>
									)}
									{ev.after.reviewStatus === "reviewed" &&
										ev.before.reviewStatus !== "reviewed" && (
											<Badge
												variant="outline"
												className="border-emerald-500/40 text-[10px] text-emerald-700 dark:text-emerald-300"
											>
												Mark Reviewed
											</Badge>
										)}
									{ev.after.reviewStatus === "needs_review" &&
										ev.after.reviewer !== ev.before.reviewer && (
											<Badge
												variant="outline"
												className="border-amber-500/40 text-[10px] text-amber-800 dark:text-amber-300"
											>
												Reviewer: {ev.after.reviewer}
											</Badge>
										)}
									{ev.after.memo !== ev.before.memo && (
										<span className="text-[10px] text-muted-foreground">
											Memo: &ldquo;{ev.after.memo}&rdquo;
										</span>
									)}
								</div>

								<div className="flex flex-wrap items-center gap-1">
									{ev.matchedRuleIds.map((rid) => {
										const rIdx = rules.findIndex((r) => r.id === rid);
										const rObj = rules[rIdx];
										return (
											<span
												key={rid}
												className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300"
											>
												#{rIdx + 1}
												{rObj?.stopProcessing ? " ⛔ STOP" : ""}
											</span>
										);
									})}
								</div>
							</div>
						</div>
					</div>
				);
			})}
		</div>
	);
}

// ============================================================================
// Full-Width Register Diff Table (for C3 Top/Bottom Studio)
// ============================================================================

function FullWidthDiffTable({
	matches,
	rules,
	hideAmounts,
	onOpenXray,
}: {
	matches: EvaluatedTransaction[];
	rules: TransactionRule[];
	hideAmounts: boolean;
	onOpenXray: (txId: string) => void;
}) {
	return (
		<div className="overflow-x-auto">
			<table className="w-full text-xs">
				<thead className="border-b bg-muted/30 text-left text-[11px] text-muted-foreground">
					<tr>
						<th className="px-3 py-2">Date / Account</th>
						<th className="px-3 py-2">Payee (Before → After)</th>
						<th className="px-3 py-2">Category / Split / Transfer</th>
						<th className="px-3 py-2">Tags, Memo &amp; Review</th>
						<th className="px-3 py-2 text-right">Amount</th>
						<th className="px-3 py-2">Cascade Trace</th>
						<th className="px-3 py-2 text-right">Debug</th>
					</tr>
				</thead>
				<tbody className="divide-y">
					{matches.length === 0 ? (
						<tr>
							<td
								colSpan={7}
								className="py-8 text-center text-xs text-muted-foreground"
							>
								No sample transactions match these IF conditions yet.
							</td>
						</tr>
					) : (
						matches.map((ev) => {
							const splitGuarded = ev.steps.some((s) => s.splitGuarded);
							return (
								<tr key={ev.before.id} className="hover:bg-muted/20">
									<td className="px-3 py-2.5 align-top whitespace-nowrap">
										<div className="font-mono text-[11px]">
											{ev.before.date}
										</div>
										<div className="text-[10px] text-muted-foreground">
											{getAccountName(ev.before.accountId)}
										</div>
									</td>
									<td className="px-3 py-2.5 align-top">
										<div className="font-mono text-[10px] text-muted-foreground">
											{ev.before.originalStatement}
										</div>
										{ev.before.payee !== ev.after.payee ? (
											<div className="mt-0.5 flex items-center gap-1">
												<span className="text-muted-foreground line-through">
													{ev.before.payee}
												</span>
												<ArrowRight className="size-3 text-emerald-600" />
												<span className="font-semibold text-emerald-700 dark:text-emerald-300">
													{ev.after.payee}
												</span>
											</div>
										) : (
											<div className="mt-0.5 font-medium">{ev.after.payee}</div>
										)}
									</td>
									<td className="px-3 py-2.5 align-top">
										{ev.after.transferAccountId ? (
											<Badge
												variant="outline"
												className="border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300"
											>
												Transfer ↔ {getAccountName(ev.after.transferAccountId)}
											</Badge>
										) : ev.after.splits ? (
											<div className="space-y-0.5">
												<div className="font-semibold text-[11px]">
													{splitGuarded
														? "Manual split preserved"
														: `Split (${ev.after.splits.length} lines)`}
												</div>
												{ev.after.splits.map((s) => (
													<div
														key={s.id}
														className="text-[11px] text-muted-foreground"
													>
														• {getCategoryName(s.categoryId)}:{" "}
														<span className="font-mono text-foreground">
															{formatMoney(
																Math.abs(s.amountMinor),
																hideAmounts,
															)}
														</span>
													</div>
												))}
											</div>
										) : (
											<span>{getCategoryName(ev.after.categoryId)}</span>
										)}
									</td>
									<td className="px-3 py-2.5 align-top space-y-1">
										<div className="flex flex-wrap gap-1">
											{ev.after.tagIds.map((tid) => (
												<TagPill key={tid} tagId={tid} size="xs" />
											))}
											{ev.after.isHidden && (
												<Badge variant="secondary" className="text-[10px]">
													Hidden
												</Badge>
											)}
											{ev.after.reviewStatus === "reviewed" &&
												ev.before.reviewStatus !== "reviewed" && (
													<Badge
														variant="outline"
														className="border-emerald-500/40 text-[10px] text-emerald-700 dark:text-emerald-300"
													>
														Reviewed
													</Badge>
												)}
											{ev.after.reviewStatus === "needs_review" &&
												ev.after.reviewer !== ev.before.reviewer && (
													<Badge
														variant="outline"
														className="border-amber-500/40 text-[10px] text-amber-800 dark:text-amber-300"
													>
														Review: {ev.after.reviewer}
													</Badge>
												)}
										</div>
										{ev.after.memo !== ev.before.memo && (
											<div className="text-[10px] text-muted-foreground">
												Memo: &ldquo;{ev.after.memo}&rdquo;
											</div>
										)}
									</td>
									<td className="px-3 py-2.5 align-top text-right font-mono font-semibold tabular-nums whitespace-nowrap">
										{formatMoney(ev.before.amountMinor, hideAmounts)}
									</td>
									<td className="px-3 py-2.5 align-top">
										<div className="flex flex-wrap gap-1">
											{ev.matchedRuleIds.map((rid) => {
												const rIdx = rules.findIndex((r) => r.id === rid);
												const rObj = rules[rIdx];
												return (
													<span
														key={rid}
														className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300"
													>
														#{rIdx + 1}
														{rObj?.stopProcessing ? " ⛔" : ""}
													</span>
												);
											})}
											{ev.isReconciled && (
												<span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-800 dark:text-amber-300">
													<Lock className="size-2.5" />
													Reconciled
												</span>
											)}
											{splitGuarded && (
												<span className="inline-flex items-center gap-0.5 rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] text-blue-700 dark:text-blue-300">
													<ShieldAlert className="size-2.5" />
													Split kept
												</span>
											)}
										</div>
									</td>
									<td className="px-3 py-2.5 align-top text-right">
										<Button
											type="button"
											size="sm"
											variant="ghost"
											className="h-6 gap-1 px-2 text-[11px]"
											onClick={() => onOpenXray(ev.before.id)}
										>
											<FlaskConical className="size-3" />
											X-Ray
										</Button>
									</td>
								</tr>
							);
						})
					)}
				</tbody>
			</table>
		</div>
	);
}

// ============================================================================
// Variant C Main Component
// ============================================================================

const LAYOUT_SUBTITLES: Record<VariantCEditorLayout, string> = {
	"page-split": "C1 · Full-Page Split-Canvas Editor (58% Builder | 42% Diff)",
	"wide-sheet": "C2 · Wide 92vw Slide-Over Drawer (Table Behind Backdrop)",
	"top-bottom": "C3 · Full-Width IF | THEN Top + Bottom Register Diff Table",
};

export function RulesVariantC({
	state,
	computed,
	actions,
	editorLayout,
	editorOpen,
	onEditorOpenChange,
}: VariantCProps) {
	const [subMode, setSubMode] = useState<"table" | "xray">("table");
	const [searchQuery, setSearchQuery] = useState("");
	const [filter, setFilter] = useState<TableFilter>("all");
	const [applyDialogState, setApplyDialogState] = useState<{
		open: boolean;
		ruleId?: string;
	}>({ open: false });

	// X-Ray state
	const [xrayMode, setXrayMode] = useState<"existing" | "synthetic">(
		"existing",
	);
	const [xrayTxId, setXrayTxId] = useState<string>("tx-1");
	const [syntheticTx, setSyntheticTx] = useState<{
		statement: string;
		amountDollars: string;
		direction: "outflow" | "inflow";
		accountId: string;
		memo: string;
	}>({
		statement: "AMZN MKTP US*7Z9K1",
		amountDollars: "14.99",
		direction: "outflow",
		accountId: "acc-sapphire",
		memo: "",
	});

	const sensors = useSensors(
		useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
		useSensor(KeyboardSensor, {
			coordinateGetter: sortableKeyboardCoordinates,
		}),
	);

	function handleDragEnd(event: DragEndEvent) {
		const { active, over } = event;
		if (over && active.id !== over.id) {
			actions.reorderRules(String(active.id), String(over.id));
		}
	}

	const filteredRules = useMemo(() => {
		return state.rules
			.map((rule, index) => ({ rule, index }))
			.filter(({ rule }) => {
				if (filter === "splits" && rule.actions.classificationMode !== "split")
					return false;
				if (
					filter === "transfers" &&
					rule.actions.classificationMode !== "transfer"
				)
					return false;
				if (filter === "stop" && !rule.stopProcessing) return false;
				if (filter === "warnings") {
					const issues = computed.validationByRuleId.get(rule.id) ?? [];
					if (issues.length === 0) return false;
				}
				if (searchQuery.trim()) {
					const q = searchQuery.toLowerCase();
					const text =
						`${rule.name} ${rule.conditions.map((c) => describeCondition(c)).join(" ")} ${describeActions(rule.actions, state.budgetMode).join(" ")}`.toLowerCase();
					return text.includes(q);
				}
				return true;
			});
	}, [
		state.rules,
		filter,
		searchQuery,
		computed.validationByRuleId,
		state.budgetMode,
	]);

	const dragDisabled = filter !== "all" || searchQuery.trim().length > 0;

	const xrayEvaluation = useMemo(() => {
		if (xrayMode === "existing") {
			return computed.evaluationByTxId.get(xrayTxId) ?? computed.evaluations[0];
		}
		const absMinor = Math.round(
			(Number.parseFloat(syntheticTx.amountDollars) || 0) * 100,
		);
		const fakeTx: DemoTransaction = {
			id: "tx-synthetic",
			date: "2026-12-04",
			accountId: syntheticTx.accountId,
			originalStatement: syntheticTx.statement,
			payee: syntheticTx.statement,
			amountMinor: syntheticTx.direction === "outflow" ? -absMinor : absMinor,
			categoryId: null,
			transferAccountId: null,
			splits: null,
			memo: syntheticTx.memo,
			tagIds: [],
			isHidden: false,
			isReconciled: false,
			source: "bank_sync",
			reviewStatus: "needs_review",
			reviewer: "anyone",
			attribution: "shared",
			goalId: null,
		};
		return evaluateTransactionCascade(fakeTx, state.rules, state.budgetMode);
	}, [
		xrayMode,
		xrayTxId,
		computed.evaluationByTxId,
		computed.evaluations,
		syntheticTx,
		state.rules,
		state.budgetMode,
	]);

	if (state.workspaceTab === "register") {
		return <RegisterQuickRuleVariantC state={state} actions={actions} />;
	}

	const editingRule = computed.selectedRule;
	const editingIndex = editingRule
		? state.rules.findIndex((r) => r.id === editingRule.id)
		: -1;
	const editingIssues = editingRule
		? (computed.validationByRuleId.get(editingRule.id) ?? [])
		: [];
	const editingMatches = editingRule
		? (computed.matchesByRuleId.get(editingRule.id) ?? [])
		: [];

	function jumpToRuleOffset(delta: number) {
		if (state.rules.length === 0 || editingIndex < 0) return;
		const nextIdx =
			(editingIndex + delta + state.rules.length) % state.rules.length;
		const target = state.rules[nextIdx];
		if (target) actions.selectRule(target.id);
	}

	function jumpToXray(txId: string) {
		setXrayMode("existing");
		setXrayTxId(txId);
		onEditorOpenChange(false);
		setSubMode("xray");
	}

	// Dedicated Full-Page Editor Views (C1 & C3) replace the table canvas cleanly
	const isFullPageEditor =
		editorOpen &&
		editingRule &&
		(editorLayout === "page-split" || editorLayout === "top-bottom");

	if (isFullPageEditor && editingRule) {
		return (
			<div className="mx-auto max-w-[1440px] px-4 py-4 space-y-4">
				{/* Top Breadcrumb & Rule Stepper Header */}
				<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
					<div className="flex flex-wrap items-center gap-2.5 min-w-0 flex-1">
						<Button
							type="button"
							variant="outline"
							size="sm"
							className="h-8 gap-1.5 text-xs"
							onClick={() => onEditorOpenChange(false)}
						>
							<ArrowLeft className="size-3.5" />
							Rules Table
						</Button>

						<div className="inline-flex items-center rounded-md border bg-muted/40 p-0.5">
							<Button
								type="button"
								size="icon-sm"
								variant="ghost"
								className="size-6"
								onClick={() => jumpToRuleOffset(-1)}
								title="Previous rule"
							>
								<ChevronLeft className="size-3.5" />
							</Button>
							<span className="px-2 font-mono text-[11px] font-semibold">
								#{editingIndex + 1} / {state.rules.length}
							</span>
							<Button
								type="button"
								size="icon-sm"
								variant="ghost"
								className="size-6"
								onClick={() => jumpToRuleOffset(1)}
								title="Next rule"
							>
								<ChevronRight className="size-3.5" />
							</Button>
						</div>

						<Input
							value={editingRule.name}
							onChange={(e) =>
								actions.updateRule(editingRule.id, (r) => ({
									...r,
									name: e.target.value,
								}))
							}
							className="h-8 max-w-md flex-1 text-sm font-semibold"
							aria-label="Rule name"
						/>
					</div>

					<div className="flex flex-wrap items-center gap-2.5 text-xs">
						<label className="flex items-center gap-1.5 cursor-pointer">
							<input
								type="checkbox"
								checked={editingRule.enabled}
								onChange={() => actions.toggleRuleEnabled(editingRule.id)}
								className="size-3.5 accent-primary"
							/>
							<span className="font-medium">Enabled</span>
						</label>

						<label className="flex items-center gap-1.5 cursor-pointer">
							<input
								type="checkbox"
								checked={editingRule.stopProcessing}
								onChange={() => actions.toggleRuleStop(editingRule.id)}
								className="size-3.5 accent-amber-600"
							/>
							<span className="inline-flex items-center gap-1 font-medium text-amber-800 dark:text-amber-300">
								<OctagonX className="size-3.5" />
								Stop further rules
							</span>
						</label>

						<Button
							size="sm"
							variant="outline"
							className="h-8 gap-1.5 text-xs"
							onClick={() =>
								setApplyDialogState({ open: true, ruleId: editingRule.id })
							}
						>
							<Play className="size-3.5" />
							Apply ({editingMatches.length})…
						</Button>

						<Button
							size="icon-sm"
							variant="ghost"
							className="size-8"
							title="Duplicate rule"
							onClick={() => actions.duplicateRule(editingRule.id)}
						>
							<Copy className="size-3.5" />
						</Button>

						<Button
							size="icon-sm"
							variant="ghost"
							className="size-8 text-muted-foreground hover:text-destructive"
							title="Delete rule"
							onClick={() => {
								actions.deleteRule(editingRule.id);
								onEditorOpenChange(false);
							}}
						>
							<Trash2 className="size-3.5" />
						</Button>
					</div>
				</div>

				<div className="flex items-center justify-between px-1 text-[11px] text-muted-foreground">
					<span>{LAYOUT_SUBTITLES[editorLayout]}</span>
					<span>Use ← / → at the bottom to compare C1, C2, and C3 live</span>
				</div>

				<ValidationIssuesBanner issues={editingIssues} />

				{/* C1: Dedicated Full-Page Split-Canvas (58% Builder | 42% Spacious Live Diff) */}
				{editorLayout === "page-split" && (
					<div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
						{/* Left 58%: Full breathing room for IF & THEN + Auto-Splits */}
						<div className="space-y-4">
							<Card>
								<CardHeader className="pb-2.5">
									<div className="flex items-center justify-between">
										<div className="flex items-center gap-2">
											<Badge className="bg-blue-600 text-white">IF</Badge>
											<CardTitle className="text-xs font-semibold">
												All conditions match (AND)
											</CardTitle>
										</div>
										<Button
											size="sm"
											variant="outline"
											className="h-7 gap-1 text-xs"
											onClick={() =>
												actions.updateRule(editingRule.id, (r) => ({
													...r,
													conditions: [
														...r.conditions,
														createDefaultCondition("amount"),
													],
												}))
											}
										>
											<Plus className="size-3" />
											Add Condition
										</Button>
									</div>
								</CardHeader>
								<CardContent className="space-y-2">
									{editingRule.conditions.map((cond) => (
										<ConditionRowEditor
											key={cond.id}
											condition={cond}
											canRemove={editingRule.conditions.length > 1}
											onChange={(nextCond) =>
												actions.updateRule(editingRule.id, (r) => ({
													...r,
													conditions: r.conditions.map((c) =>
														c.id === cond.id ? nextCond : c,
													),
												}))
											}
											onRemove={() =>
												actions.updateRule(editingRule.id, (r) => ({
													...r,
													conditions: r.conditions.filter(
														(c) => c.id !== cond.id,
													),
												}))
											}
										/>
									))}
								</CardContent>
							</Card>

							<Card>
								<CardHeader className="pb-2.5">
									<div className="flex items-center justify-between">
										<div className="flex items-center gap-2">
											<Badge className="bg-emerald-600 text-white">THEN</Badge>
											<CardTitle className="text-xs font-semibold">
												Apply these actions
											</CardTitle>
										</div>
										<span className="text-[11px] text-muted-foreground">
											Cascades into rule #{editingIndex + 2} unless STOP is on
										</span>
									</div>
								</CardHeader>
								<CardContent>
									<RuleActionsFields
										rule={editingRule}
										budgetMode={state.budgetMode}
										sampleAmountMinor={
											editingMatches[0]?.before.amountMinor ?? -14233
										}
										hideAmounts={state.hideAmounts}
										onChangeActions={(patch) =>
											actions.updateRule(editingRule.id, (r) => ({
												...r,
												warning:
													patch.setCategoryId &&
													patch.setCategoryId !== "cat-missing-peloton"
														? undefined
														: r.warning,
												actions: { ...r.actions, ...patch },
											}))
										}
									/>
								</CardContent>
							</Card>
						</div>

						{/* Right 42%: Sticky Spacious Live Preview Diff */}
						<div className="xl:sticky xl:top-16 xl:self-start">
							<Card className="overflow-hidden bg-muted/15">
								<CardHeader className="border-b bg-card pb-2.5">
									<div className="flex items-center justify-between">
										<CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
											Live Match Preview ({editingMatches.length})
										</CardTitle>
										<Button
											size="sm"
											variant="outline"
											className="h-7 gap-1 text-xs"
											onClick={() =>
												setApplyDialogState({
													open: true,
													ruleId: editingRule.id,
												})
											}
										>
											<Play className="size-3" />
											Apply to {editingMatches.length}…
										</Button>
									</div>
								</CardHeader>
								<CardContent className="max-h-[calc(100vh-14rem)] overflow-y-auto p-3.5">
									<SpaciousDiffCards
										matches={editingMatches}
										rules={state.rules}
										hideAmounts={state.hideAmounts}
										onOpenXray={jumpToXray}
									/>
								</CardContent>
							</Card>
						</div>
					</div>
				)}

				{/* C3: Full-Width Side-by-Side IF | THEN Top + Register-Style Bottom Diff Table */}
				{editorLayout === "top-bottom" && (
					<div className="space-y-4">
						<div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.25fr)]">
							{/* Top-Left: IF */}
							<Card>
								<CardHeader className="pb-2.5">
									<div className="flex items-center justify-between">
										<div className="flex items-center gap-2">
											<Badge className="bg-blue-600 text-white">IF</Badge>
											<CardTitle className="text-xs font-semibold">
												All conditions match (AND)
											</CardTitle>
										</div>
										<Button
											size="sm"
											variant="outline"
											className="h-7 gap-1 text-xs"
											onClick={() =>
												actions.updateRule(editingRule.id, (r) => ({
													...r,
													conditions: [
														...r.conditions,
														createDefaultCondition("amount"),
													],
												}))
											}
										>
											<Plus className="size-3" />
											Add Condition
										</Button>
									</div>
								</CardHeader>
								<CardContent className="space-y-2">
									{editingRule.conditions.map((cond) => (
										<ConditionRowEditor
											key={cond.id}
											condition={cond}
											canRemove={editingRule.conditions.length > 1}
											onChange={(nextCond) =>
												actions.updateRule(editingRule.id, (r) => ({
													...r,
													conditions: r.conditions.map((c) =>
														c.id === cond.id ? nextCond : c,
													),
												}))
											}
											onRemove={() =>
												actions.updateRule(editingRule.id, (r) => ({
													...r,
													conditions: r.conditions.filter(
														(c) => c.id !== cond.id,
													),
												}))
											}
										/>
									))}
								</CardContent>
							</Card>

							{/* Top-Right: THEN */}
							<Card>
								<CardHeader className="pb-2.5">
									<div className="flex items-center justify-between">
										<div className="flex items-center gap-2">
											<Badge className="bg-emerald-600 text-white">THEN</Badge>
											<CardTitle className="text-xs font-semibold">
												Apply these actions
											</CardTitle>
										</div>
										<span className="text-[11px] text-muted-foreground">
											Maximum width for Auto-Splits &amp; Transfer actions
										</span>
									</div>
								</CardHeader>
								<CardContent>
									<RuleActionsFields
										rule={editingRule}
										budgetMode={state.budgetMode}
										sampleAmountMinor={
											editingMatches[0]?.before.amountMinor ?? -14233
										}
										hideAmounts={state.hideAmounts}
										onChangeActions={(patch) =>
											actions.updateRule(editingRule.id, (r) => ({
												...r,
												warning:
													patch.setCategoryId &&
													patch.setCategoryId !== "cat-missing-peloton"
														? undefined
														: r.warning,
												actions: { ...r.actions, ...patch },
											}))
										}
									/>
								</CardContent>
							</Card>
						</div>

						{/* Bottom: Full-Width Register-Style Live Diff Table */}
						<Card className="overflow-hidden">
							<CardHeader className="border-b bg-muted/30 py-2.5">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="flex items-center gap-2 text-xs font-semibold">
										<Table2 className="size-4 text-primary" />
										Live Matching Transactions Diff ({editingMatches.length}{" "}
										match{editingMatches.length === 1 ? "" : "es"})
									</div>
									<Button
										size="sm"
										variant="outline"
										className="h-7 gap-1 text-xs"
										onClick={() =>
											setApplyDialogState({
												open: true,
												ruleId: editingRule.id,
											})
										}
									>
										<Play className="size-3" />
										Apply to {editingMatches.length} matching row
										{editingMatches.length === 1 ? "" : "s"}…
									</Button>
								</div>
							</CardHeader>
							<FullWidthDiffTable
								matches={editingMatches}
								rules={state.rules}
								hideAmounts={state.hideAmounts}
								onOpenXray={jumpToXray}
							/>
						</Card>
					</div>
				)}

				<RetroactiveApplyDialog
					open={applyDialogState.open}
					onOpenChange={(open) =>
						setApplyDialogState((prev) => ({ ...prev, open }))
					}
					ruleId={applyDialogState.ruleId}
					rules={state.rules}
					transactions={state.transactions}
					budgetMode={state.budgetMode}
					hideAmounts={state.hideAmounts}
					onConfirm={actions.applyRetroactive}
				/>
			</div>
		);
	}

	return (
		<div className="mx-auto max-w-6xl px-4 py-4 space-y-4">
			{/* Top Studio Bar */}
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div>
					<h1 className="text-lg font-semibold tracking-tight">
						Transaction Rules Studio{" "}
						<span className="ml-1 text-xs font-normal text-muted-foreground">
							{LAYOUT_SUBTITLES[editorLayout]}
						</span>
					</h1>
					<p className="text-xs text-muted-foreground">
						Click <strong>Edit</strong> on any rule (like{" "}
						<strong>Costco 70/30 Split</strong> or{" "}
						<strong>Target Fixed + Remainder</strong>) then use{" "}
						<kbd className="rounded border bg-muted px-1 text-[10px]">←</kbd> /{" "}
						<kbd className="rounded border bg-muted px-1 text-[10px]">→</kbd> to
						compare C1, C2, and C3 editor layouts live.
					</p>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs">
						<button
							type="button"
							onClick={() => setSubMode("table")}
							className={cn(
								"rounded-md px-2.5 py-1 font-medium transition-colors",
								subMode === "table"
									? "bg-background text-foreground shadow-xs"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							Rules Table ({state.rules.length})
						</button>
						<button
							type="button"
							onClick={() => setSubMode("xray")}
							className={cn(
								"inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors",
								subMode === "xray"
									? "bg-background text-foreground shadow-xs"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							<FlaskConical className="size-3.5 text-primary" />
							Transaction X-Ray
						</button>
					</div>

					<Button
						variant="outline"
						size="sm"
						className="h-8 gap-1 text-xs"
						onClick={() => setApplyDialogState({ open: true })}
					>
						<Play className="size-3.5" />
						Run All…
					</Button>
					<Button
						size="sm"
						className="h-8 gap-1 text-xs"
						onClick={() => {
							actions.createBlankRule();
							onEditorOpenChange(true);
						}}
					>
						<Plus className="size-3.5" />
						New Rule
					</Button>
				</div>
			</div>

			{/* VIEW 1: High-Density Sortable Rules Table */}
			{subMode === "table" && (
				<div className="space-y-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="relative w-full sm:w-72">
							<Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
							<Input
								value={searchQuery}
								onChange={(e) => setSearchQuery(e.target.value)}
								placeholder="Search rules, payees, categories…"
								className="h-8 pl-8 text-xs"
							/>
						</div>

						<div className="flex flex-wrap items-center gap-1">
							{(
								[
									{ id: "all", label: "All" },
									{ id: "splits", label: "Auto-Splits" },
									{ id: "transfers", label: "Transfers" },
									{ id: "stop", label: "Stop Gates" },
									{ id: "warnings", label: "Needs Attention" },
								] as const
							).map((f) => (
								<button
									key={f.id}
									type="button"
									onClick={() => setFilter(f.id)}
									className={cn(
										"rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
										filter === f.id
											? "border-primary bg-primary/10 text-primary"
											: "border-border bg-background text-muted-foreground hover:bg-muted",
									)}
								>
									{f.label}
								</button>
							))}
						</div>
					</div>

					{dragDisabled && (
						<div className="rounded-lg border border-dashed bg-muted/30 px-3 py-1.5 text-[11px] text-muted-foreground">
							Priority drag-and-drop is paused while a search or filter is
							active.{" "}
							<button
								type="button"
								onClick={() => {
									setSearchQuery("");
									setFilter("all");
								}}
								className="font-medium text-primary hover:underline"
							>
								Clear filters to reorder
							</button>
						</div>
					)}

					<div className="overflow-hidden rounded-xl border bg-card">
						<div className="overflow-x-auto">
							<DndContext
								sensors={sensors}
								collisionDetection={closestCenter}
								onDragEnd={handleDragEnd}
							>
								<SortableContext
									items={filteredRules.map((item) => item.rule.id)}
									strategy={verticalListSortingStrategy}
								>
									<table className="w-full text-xs">
										<thead className="border-b bg-muted/40 text-left text-[11px] text-muted-foreground">
											<tr>
												<th className="px-2 py-2">Order</th>
												<th className="px-3 py-2">Rule &amp; Conditions</th>
												<th className="px-3 py-2">Actions Summary</th>
												<th className="px-3 py-2">Cascade</th>
												<th className="px-3 py-2 text-right">Matches</th>
												<th className="px-3 py-2 text-center">On</th>
												<th className="px-3 py-2 text-right">Controls</th>
											</tr>
										</thead>
										<tbody className="divide-y">
											{filteredRules.map(({ rule, index }) => {
												const issues =
													computed.validationByRuleId.get(rule.id) ?? [];
												return (
													<SortableRuleTableRow
														key={rule.id}
														rule={rule}
														index={index}
														dragDisabled={dragDisabled}
														matchCount={
															computed.matchesByRuleId.get(rule.id)?.length ?? 0
														}
														hasError={issues.some(
															(i) => i.severity === "error",
														)}
														hasWarning={issues.some(
															(i) => i.severity === "warning",
														)}
														budgetMode={state.budgetMode}
														hideAmounts={state.hideAmounts}
														onEdit={() => {
															actions.selectRule(rule.id);
															onEditorOpenChange(true);
														}}
														onToggleEnabled={() =>
															actions.toggleRuleEnabled(rule.id)
														}
														onToggleStop={() => actions.toggleRuleStop(rule.id)}
														onApply={() =>
															setApplyDialogState({
																open: true,
																ruleId: rule.id,
															})
														}
														onDelete={() => actions.deleteRule(rule.id)}
													/>
												);
											})}
										</tbody>
									</table>
								</SortableContext>
							</DndContext>
						</div>

						<div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/20 px-4 py-2 text-[11px] text-muted-foreground">
							<span>
								Execution order: Top → Bottom cascade, followed by{" "}
								<strong className="text-foreground">
									Payee Auto-Category (2-of-3 habit fallback)
								</strong>
								.
							</span>
							<button
								type="button"
								onClick={() => setSubMode("xray")}
								className="font-medium text-primary hover:underline"
							>
								Debug chaining in Transaction X-Ray →
							</button>
						</div>
					</div>
				</div>
			)}

			{/* VIEW 2: Transaction X-Ray Cascade Debugger */}
			{subMode === "xray" && xrayEvaluation && (
				<div className="grid grid-cols-1 gap-4 lg:grid-cols-[340px_1fr]">
					{/* Left: Test Subject Picker / Synthetic Input */}
					<Card className="self-start">
						<CardHeader className="pb-2.5">
							<CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
								Test Transaction Subject
							</CardTitle>
							<div className="mt-1 inline-flex rounded-md border bg-muted/40 p-0.5 text-[11px]">
								<button
									type="button"
									onClick={() => setXrayMode("existing")}
									className={cn(
										"rounded px-2 py-0.5 font-medium",
										xrayMode === "existing"
											? "bg-background text-foreground shadow-xs"
											: "text-muted-foreground",
									)}
								>
									Ledger Row
								</button>
								<button
									type="button"
									onClick={() => setXrayMode("synthetic")}
									className={cn(
										"rounded px-2 py-0.5 font-medium",
										xrayMode === "synthetic"
											? "bg-background text-foreground shadow-xs"
											: "text-muted-foreground",
									)}
								>
									Custom Sandbox
								</button>
							</div>
						</CardHeader>

						<CardContent className="space-y-2.5">
							{xrayMode === "existing" ? (
								<div className="max-h-[420px] space-y-1 overflow-y-auto pr-1">
									{state.transactions.map((tx) => {
										const ev = computed.evaluationByTxId.get(tx.id);
										const active = tx.id === xrayTxId;
										return (
											<button
												key={tx.id}
												type="button"
												onClick={() => setXrayTxId(tx.id)}
												className={cn(
													"w-full rounded-lg border px-2.5 py-2 text-left text-xs transition-colors",
													active
														? "border-primary bg-primary/5 ring-1 ring-primary/30"
														: "hover:bg-muted/40",
												)}
											>
												<div className="flex items-center justify-between gap-2">
													<span className="truncate font-medium">
														{tx.originalStatement}
													</span>
													<span className="shrink-0 font-mono text-[11px] tabular-nums">
														{formatMoney(tx.amountMinor, state.hideAmounts)}
													</span>
												</div>
												<div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted-foreground">
													<span>{getAccountName(tx.accountId)}</span>
													<span>·</span>
													<span>
														{ev?.matchedRuleIds.length ?? 0} rule
														{(ev?.matchedRuleIds.length ?? 0) === 1 ? "" : "s"}
													</span>
													{tx.isReconciled && (
														<Lock className="size-2.5 text-amber-500" />
													)}
													{tx.splits && (
														<span className="text-blue-600">Already split</span>
													)}
												</div>
											</button>
										);
									})}
								</div>
							) : (
								<div className="space-y-2.5 text-xs">
									<div className="space-y-1">
										<span className="block text-[11px] text-muted-foreground">
											Original Statement
										</span>
										<Input
											aria-label="Original Statement"
											value={syntheticTx.statement}
											onChange={(e) =>
												setSyntheticTx((p) => ({
													...p,
													statement: e.target.value,
												}))
											}
											className="h-8 font-mono text-xs"
										/>
									</div>
									<div className="grid grid-cols-2 gap-2">
										<div className="space-y-1">
											<span className="block text-[11px] text-muted-foreground">
												Direction
											</span>
											<select
												aria-label="Direction"
												value={syntheticTx.direction}
												onChange={(e) =>
													setSyntheticTx((p) => ({
														...p,
														direction: e.target.value as "outflow" | "inflow",
													}))
												}
												className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
											>
												<option value="outflow">Outflow (−)</option>
												<option value="inflow">Inflow (+)</option>
											</select>
										</div>
										<div className="space-y-1">
											<span className="block text-[11px] text-muted-foreground">
												Amount ($)
											</span>
											<Input
												aria-label="Amount in dollars"
												type="number"
												step="0.01"
												value={syntheticTx.amountDollars}
												onChange={(e) =>
													setSyntheticTx((p) => ({
														...p,
														amountDollars: e.target.value,
													}))
												}
												className="h-8 font-mono text-xs"
											/>
										</div>
									</div>
									<div className="space-y-1">
										<span className="block text-[11px] text-muted-foreground">
											Account
										</span>
										<select
											aria-label="Account"
											value={syntheticTx.accountId}
											onChange={(e) =>
												setSyntheticTx((p) => ({
													...p,
													accountId: e.target.value,
												}))
											}
											className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
										>
											{DEMO_ACCOUNTS.map((a) => (
												<option key={a.id} value={a.id}>
													{a.name}
												</option>
											))}
										</select>
									</div>
									<div className="space-y-1">
										<span className="block text-[11px] text-muted-foreground">
											Memo
										</span>
										<Input
											aria-label="Memo"
											value={syntheticTx.memo}
											onChange={(e) =>
												setSyntheticTx((p) => ({ ...p, memo: e.target.value }))
											}
											placeholder="e.g. split dinner"
											className="h-8 text-xs"
										/>
									</div>
								</div>
							)}
						</CardContent>
					</Card>

					{/* Right: Step-by-Step Pipeline Execution Trace */}
					<div className="space-y-3">
						{/* Final Result Comparison Banner */}
						<Card>
							<CardContent className="grid grid-cols-1 gap-3 p-3.5 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
								<div className="rounded-lg border bg-muted/20 p-2.5 text-xs">
									<div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
										Incoming Transaction (Before)
									</div>
									<div className="mt-1 font-semibold">
										{xrayEvaluation.before.payee}
									</div>
									<div className="text-[11px] text-muted-foreground">
										{getAccountName(xrayEvaluation.before.accountId)} ·{" "}
										{formatMoney(
											xrayEvaluation.before.amountMinor,
											state.hideAmounts,
										)}
									</div>
									<div className="mt-1 text-[11px]">
										Category:{" "}
										<strong>
											{xrayEvaluation.before.splits
												? `Split (${xrayEvaluation.before.splits.length})`
												: getCategoryName(xrayEvaluation.before.categoryId)}
										</strong>
									</div>
								</div>

								<div className="flex justify-center">
									<ArrowRight className="size-5 text-primary" />
								</div>

								<div className="rounded-lg border border-primary/30 bg-primary/5 p-2.5 text-xs">
									<div className="text-[10px] font-semibold uppercase tracking-wider text-primary">
										Resulting Ledger Row (After)
									</div>
									<div className="mt-1 font-semibold">
										{xrayEvaluation.after.payee}
									</div>
									<div className="text-[11px] text-muted-foreground">
										{xrayEvaluation.after.transferAccountId
											? `Transfer ↔ ${getAccountName(xrayEvaluation.after.transferAccountId)}`
											: xrayEvaluation.after.splits
												? `Split (${xrayEvaluation.after.splits.length}): ${xrayEvaluation.after.splits
														.map(
															(s) =>
																`${getCategoryName(s.categoryId)} ${formatMoney(Math.abs(s.amountMinor), state.hideAmounts)}`,
														)
														.join(" + ")}`
												: getCategoryName(xrayEvaluation.after.categoryId)}
									</div>
									<div className="mt-1.5 flex flex-wrap gap-1">
										{xrayEvaluation.after.tagIds.map((tid) => (
											<TagPill key={tid} tagId={tid} size="xs" />
										))}
										{xrayEvaluation.after.isHidden && (
											<Badge variant="secondary" className="text-[10px]">
												Hidden
											</Badge>
										)}
									</div>
								</div>
							</CardContent>
						</Card>

						{/* Step-by-Step Rule Trace */}
						<div className="space-y-1.5">
							{xrayEvaluation.steps.map((step) => (
								<div
									key={step.ruleId}
									className={cn(
										"flex flex-wrap items-start justify-between gap-2 rounded-lg border px-3 py-2 text-xs",
										step.status === "matched" &&
											"border-emerald-500/40 bg-emerald-500/5",
										step.status === "halted_by_prior" &&
											"border-rose-500/30 bg-rose-500/5 opacity-80",
										step.status === "skipped_condition" && "bg-card opacity-70",
										step.status === "disabled" &&
											"border-dashed bg-muted/20 opacity-55",
										step.status === "protected_system" &&
											"border-amber-500/40 bg-amber-500/10",
									)}
								>
									<div className="flex items-start gap-2.5 min-w-0 flex-1">
										<span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded bg-muted font-mono text-[10px] font-semibold">
											#{step.ruleIndex + 1}
										</span>
										<div className="min-w-0 flex-1">
											<div className="flex flex-wrap items-center gap-1.5">
												<span className="font-semibold">{step.ruleName}</span>
												{step.status === "matched" && (
													<Badge className="h-4 bg-emerald-600 text-[10px] text-white">
														<CheckCircle2 className="size-2.5" />
														Matched
													</Badge>
												)}
												{step.stoppedAfter && (
													<Badge className="h-4 bg-amber-600 text-[10px] text-white">
														<OctagonX className="size-2.5" />
														STOPPED CHAIN
													</Badge>
												)}
												{step.status === "halted_by_prior" && (
													<Badge
														variant="destructive"
														className="h-4 text-[10px]"
													>
														Halted by {step.haltedByRuleName}
													</Badge>
												)}
												{step.status === "skipped_condition" && (
													<span className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground">
														<SkipForward className="size-2.5" />
														Condition not met
													</span>
												)}
												{step.status === "disabled" && (
													<span className="text-[10px] text-muted-foreground">
														Disabled
													</span>
												)}
												{step.status === "protected_system" && (
													<span className="text-[10px] font-medium text-amber-800 dark:text-amber-300">
														Protected system entry (never mutated)
													</span>
												)}
											</div>

											{step.changes.length > 0 && (
												<div className="mt-1 flex flex-wrap gap-1.5">
													{step.changes.map((ch) => (
														<span
															key={`${ch.field}-${ch.before}-${ch.after}`}
															className="rounded border bg-background px-1.5 py-0.5 text-[11px]"
														>
															<span className="text-muted-foreground">
																{ch.field}:
															</span>{" "}
															<strong>{ch.after}</strong>
														</span>
													))}
												</div>
											)}

											{step.splitGuarded && (
												<div className="mt-1 inline-flex items-center gap-1 text-[11px] text-blue-700 dark:text-blue-300">
													<ShieldAlert className="size-3" />
													Already-split row: split/category overwrite skipped
												</div>
											)}
										</div>
									</div>

									<Button
										size="sm"
										variant="ghost"
										className="h-6 px-2 text-[11px]"
										onClick={() => {
											actions.selectRule(step.ruleId);
											onEditorOpenChange(true);
										}}
									>
										Edit
									</Button>
								</div>
							))}

							{/* Terminal fallback trace step */}
							<div
								className={cn(
									"rounded-lg border border-dashed px-3 py-2 text-xs",
									xrayEvaluation.fallbackCategory
										? "border-blue-500/40 bg-blue-500/10"
										: "bg-muted/20 text-muted-foreground",
								)}
							>
								<strong>Fallback · Payee Auto-Category:</strong>{" "}
								{xrayEvaluation.fallbackCategory ? (
									<span>
										Applied{" "}
										<strong>
											{xrayEvaluation.fallbackCategory.categoryName}
										</strong>{" "}
										({xrayEvaluation.fallbackCategory.reason})
									</span>
								) : (
									<span>
										Not needed (already classified or no learned habit).
									</span>
								)}
							</div>
						</div>
					</div>
				</div>
			)}

			{/* C2: True Wide Slide-Over Drawer (overrides data-[side=right]:sm:max-w-sm!) */}
			{editorLayout === "wide-sheet" && (
				<Sheet open={editorOpen} onOpenChange={onEditorOpenChange}>
					<SheetContent
						side="right"
						className="flex flex-col p-0 data-[side=right]:w-[95vw] data-[side=right]:sm:max-w-[min(1260px,92vw)]"
					>
						{editingRule && (
							<>
								<SheetHeader className="border-b px-5 py-3.5">
									<div className="flex flex-wrap items-center justify-between gap-2 pr-8">
										<div className="flex items-center gap-2 min-w-0 flex-1">
											<div className="inline-flex items-center rounded-md border bg-muted/40 p-0.5">
												<Button
													type="button"
													size="icon-sm"
													variant="ghost"
													className="size-6"
													onClick={() => jumpToRuleOffset(-1)}
													title="Previous rule"
												>
													<ChevronLeft className="size-3.5" />
												</Button>
												<span className="px-1.5 font-mono text-[11px] font-semibold">
													#{editingIndex + 1}/{state.rules.length}
												</span>
												<Button
													type="button"
													size="icon-sm"
													variant="ghost"
													className="size-6"
													onClick={() => jumpToRuleOffset(1)}
													title="Next rule"
												>
													<ChevronRight className="size-3.5" />
												</Button>
											</div>
											<Input
												value={editingRule.name}
												onChange={(e) =>
													actions.updateRule(editingRule.id, (r) => ({
														...r,
														name: e.target.value,
													}))
												}
												className="h-8 max-w-md text-sm font-semibold"
											/>
										</div>
										<div className="flex items-center gap-3 text-xs">
											<label className="flex items-center gap-1.5 cursor-pointer">
												<input
													type="checkbox"
													checked={editingRule.stopProcessing}
													onChange={() =>
														actions.toggleRuleStop(editingRule.id)
													}
													className="size-3.5 accent-amber-600"
												/>
												<span className="inline-flex items-center gap-1 font-medium text-amber-800 dark:text-amber-300">
													<OctagonX className="size-3.5" />
													Stop further rules
												</span>
											</label>
											<Button
												size="icon-sm"
												variant="ghost"
												onClick={() => actions.duplicateRule(editingRule.id)}
												title="Duplicate rule"
											>
												<Copy className="size-3.5" />
											</Button>
										</div>
									</div>
									<SheetDescription className="text-xs">
										C2 · Wide 92vw Slide-Over — 58% IF/THEN builder on left, 42%
										spacious Before → After preview on right.
									</SheetDescription>
								</SheetHeader>

								<div className="grid flex-1 min-h-0 grid-cols-1 divide-y overflow-y-auto lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:divide-x lg:divide-y-0">
									{/* Left 58%: Builder */}
									<div className="space-y-4 overflow-y-auto p-5">
										<ValidationIssuesBanner issues={editingIssues} />

										<div className="space-y-2">
											<div className="flex items-center justify-between">
												<span className="text-xs font-semibold text-blue-700 dark:text-blue-300">
													IF ALL CONDITIONS MATCH
												</span>
												<Button
													size="sm"
													variant="outline"
													className="h-7 gap-1 text-xs"
													onClick={() =>
														actions.updateRule(editingRule.id, (r) => ({
															...r,
															conditions: [
																...r.conditions,
																createDefaultCondition("amount"),
															],
														}))
													}
												>
													<Plus className="size-3" />
													Add Condition
												</Button>
											</div>

											<div className="space-y-1.5">
												{editingRule.conditions.map((cond) => (
													<ConditionRowEditor
														key={cond.id}
														condition={cond}
														canRemove={editingRule.conditions.length > 1}
														onChange={(nextCond) =>
															actions.updateRule(editingRule.id, (r) => ({
																...r,
																conditions: r.conditions.map((c) =>
																	c.id === cond.id ? nextCond : c,
																),
															}))
														}
														onRemove={() =>
															actions.updateRule(editingRule.id, (r) => ({
																...r,
																conditions: r.conditions.filter(
																	(c) => c.id !== cond.id,
																),
															}))
														}
													/>
												))}
											</div>
										</div>

										<div className="border-t pt-4 space-y-2.5">
											<span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
												THEN APPLY ACTIONS
											</span>
											<RuleActionsFields
												rule={editingRule}
												budgetMode={state.budgetMode}
												sampleAmountMinor={
													editingMatches[0]?.before.amountMinor ?? -14233
												}
												hideAmounts={state.hideAmounts}
												onChangeActions={(patch) =>
													actions.updateRule(editingRule.id, (r) => ({
														...r,
														warning:
															patch.setCategoryId &&
															patch.setCategoryId !== "cat-missing-peloton"
																? undefined
																: r.warning,
														actions: { ...r.actions, ...patch },
													}))
												}
											/>
										</div>
									</div>

									{/* Right 42%: Spacious Live Diff Preview */}
									<div className="flex flex-col overflow-y-auto bg-muted/15 p-5 space-y-3">
										<div className="flex items-center justify-between">
											<span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
												Live Match Preview ({editingMatches.length} match
												{editingMatches.length === 1 ? "" : "es"})
											</span>
										</div>

										<SpaciousDiffCards
											matches={editingMatches}
											rules={state.rules}
											hideAmounts={state.hideAmounts}
											onOpenXray={jumpToXray}
										/>
									</div>
								</div>

								<SheetFooter className="border-t px-5 py-3 flex-row items-center justify-between">
									<Button
										variant="outline"
										size="sm"
										className="gap-1.5 text-xs"
										onClick={() =>
											setApplyDialogState({
												open: true,
												ruleId: editingRule.id,
											})
										}
									>
										<Play className="size-3.5" />
										Apply to {editingMatches.length} matching row
										{editingMatches.length === 1 ? "" : "s"}…
									</Button>
									<Button size="sm" onClick={() => onEditorOpenChange(false)}>
										Done
									</Button>
								</SheetFooter>
							</>
						)}
					</SheetContent>
				</Sheet>
			)}

			<RetroactiveApplyDialog
				open={applyDialogState.open}
				onOpenChange={(open) =>
					setApplyDialogState((prev) => ({ ...prev, open }))
				}
				ruleId={applyDialogState.ruleId}
				rules={state.rules}
				transactions={state.transactions}
				budgetMode={state.budgetMode}
				hideAmounts={state.hideAmounts}
				onConfirm={actions.applyRetroactive}
			/>
		</div>
	);
}

// ============================================================================
// Variant C Register Quick Rule Demo (Row Pill + Spacious Slide-Out Composer)
// ============================================================================

function RegisterQuickRuleVariantC({
	state,
	actions,
}: {
	state: RulesPrototypeState;
	actions: RulesPrototypeActions;
}) {
	const [editingId, setEditingId] = useState<string | null>("tx-9");
	const [draftPayee, setDraftPayee] = useState("Blue Bottle Coffee");
	const [draftCategoryId, setDraftCategoryId] = useState("cat-coffee");
	const [drawerOpen, setDrawerOpen] = useState(false);

	function startEdit(tx: DemoTransaction) {
		setEditingId(tx.id);
		setDraftPayee(tx.payee);
		setDraftCategoryId(tx.categoryId ?? "cat-coffee");
	}

	function commitEdit(txId: string) {
		actions.editRegisterTransaction(txId, {
			payee: draftPayee,
			categoryId: draftCategoryId || null,
		});
		setEditingId(null);
	}

	const quickMatches = useMemo(() => {
		if (!state.quickRuleDraft) return null;
		return countQuickRuleMatches(state.quickRuleDraft, state.transactions);
	}, [state.quickRuleDraft, state.transactions]);

	return (
		<div className="mx-auto max-w-5xl px-4 py-4">
			<div className="mb-4 flex items-center justify-between">
				<div>
					<h1 className="text-lg font-semibold">
						Account Register — Quick Rule Demo{" "}
						<span className="text-xs font-normal text-muted-foreground">
							Variant C · Row Action Pill + Slide-Out Composer
						</span>
					</h1>
					<p className="text-xs text-muted-foreground">
						Save an edit on{" "}
						<code className="rounded bg-muted px-1">SQ *BLUE BOTTLE #88</code>:
						Variant C stays completely quiet except for a subtle{" "}
						<strong>⚡ Make Rule</strong> pill on the edited row, which opens a
						slide-out composer with full match preview.
					</p>
				</div>
				<Button
					variant="outline"
					size="sm"
					onClick={() => actions.setWorkspaceTab("rules")}
				>
					Back to Studio ({state.rules.length})
				</Button>
			</div>

			<div className="overflow-hidden rounded-xl border bg-card">
				<table className="w-full text-xs">
					<thead className="border-b bg-muted/40 text-left text-[11px] text-muted-foreground">
						<tr>
							<th className="px-3 py-2">Date</th>
							<th className="px-3 py-2">Account</th>
							<th className="px-3 py-2">Payee / Statement</th>
							<th className="px-3 py-2">Category</th>
							<th className="px-3 py-2 text-right">Amount</th>
							<th className="px-3 py-2 text-right">Action</th>
						</tr>
					</thead>
					<tbody className="divide-y">
						{state.transactions.slice(0, 12).map((tx) => {
							const isEditing = editingId === tx.id;
							const hasQuickRule = state.quickRuleDraft?.sourceTxId === tx.id;
							return (
								<tr
									key={tx.id}
									className={cn(
										"transition-colors",
										isEditing ? "bg-primary/5" : "hover:bg-muted/30",
									)}
								>
									<td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">
										{tx.date}
									</td>
									<td className="px-3 py-2">{getAccountName(tx.accountId)}</td>
									<td className="px-3 py-2">
										{isEditing ? (
											<Input
												value={draftPayee}
												onChange={(e) => setDraftPayee(e.target.value)}
												className="h-7 text-xs"
											/>
										) : (
											<div>
												<div className="flex items-center gap-1.5 font-medium">
													{tx.isReconciled && (
														<Lock className="size-3 text-amber-500" />
													)}
													{tx.payee}
												</div>
												{tx.originalStatement !== tx.payee && (
													<div className="font-mono text-[10px] text-muted-foreground">
														{tx.originalStatement}
													</div>
												)}
											</div>
										)}
									</td>
									<td className="px-3 py-2">
										{isEditing ? (
											<select
												value={draftCategoryId}
												onChange={(e) => setDraftCategoryId(e.target.value)}
												className="h-7 rounded border border-input bg-background px-2 text-xs"
											>
												<option value="">Uncategorized</option>
												{DEMO_CATEGORIES.map((c) => (
													<option key={c.id} value={c.id}>
														{c.name}
													</option>
												))}
											</select>
										) : (
											<span>
												{tx.splits
													? `Split (${tx.splits.length})`
													: getCategoryName(tx.categoryId)}
											</span>
										)}
									</td>
									<td className="px-3 py-2 text-right font-mono tabular-nums">
										{formatMoney(tx.amountMinor, state.hideAmounts)}
									</td>
									<td className="px-3 py-2 text-right">
										{isEditing ? (
											<div className="inline-flex gap-1">
												<Button
													size="sm"
													className="h-6 px-2 text-[11px]"
													onClick={() => commitEdit(tx.id)}
												>
													Save
												</Button>
												<Button
													size="sm"
													variant="ghost"
													className="h-6 px-2 text-[11px]"
													onClick={() => setEditingId(null)}
												>
													Cancel
												</Button>
											</div>
										) : (
											<div className="inline-flex items-center gap-1">
												{hasQuickRule && (
													<Button
														size="sm"
														className="h-6 gap-1 rounded-full px-2.5 text-[11px]"
														onClick={() => setDrawerOpen(true)}
													>
														<Zap className="size-3" />
														Make Rule
													</Button>
												)}
												<Button
													size="sm"
													variant="ghost"
													className="h-6 px-2 text-[11px]"
													disabled={Boolean(tx.systemType)}
													onClick={() => startEdit(tx)}
												>
													Edit
												</Button>
											</div>
										)}
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>

			{/* Slide-Out Quick Rule Composer Sheet (properly sized!) */}
			<Sheet
				open={drawerOpen && Boolean(state.quickRuleDraft)}
				onOpenChange={setDrawerOpen}
			>
				<SheetContent
					side="right"
					className="flex flex-col data-[side=right]:w-[92vw] data-[side=right]:sm:max-w-lg"
				>
					{state.quickRuleDraft && quickMatches && (
						<>
							<SheetHeader>
								<SheetTitle className="flex items-center gap-2 text-sm">
									<Wand2 className="size-4 text-primary" />
									Quick Rule Composer
								</SheetTitle>
								<SheetDescription className="text-xs">
									Generated from your register edit. Review matching history
									before adding to the top of your rules priority list.
								</SheetDescription>
							</SheetHeader>

							<div className="flex-1 space-y-4 overflow-y-auto px-4 text-xs">
								<div className="space-y-1.5">
									<span className="block text-[11px] font-medium text-muted-foreground">
										IF Original Statement contains
									</span>
									<Input
										aria-label="IF Original Statement contains"
										value={state.quickRuleDraft.matchValue}
										onChange={(e) =>
											actions.updateQuickRuleDraft({
												matchValue: e.target.value,
											})
										}
										className="h-8 font-mono text-xs"
									/>
								</div>

								<div className="space-y-2 rounded-lg border bg-muted/20 p-3">
									<div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
										THEN Apply
									</div>
									<label className="flex items-center gap-2 cursor-pointer">
										<input
											type="checkbox"
											checked={state.quickRuleDraft.applyPayee}
											onChange={(e) =>
												actions.updateQuickRuleDraft({
													applyPayee: e.target.checked,
												})
											}
											className="accent-primary"
										/>
										<span>
											Rename Payee →{" "}
											<strong>{state.quickRuleDraft.editedPayee}</strong>
										</span>
									</label>
									{state.quickRuleDraft.editedCategoryId && (
										<label className="flex items-center gap-2 cursor-pointer">
											<input
												type="checkbox"
												checked={state.quickRuleDraft.applyCategory}
												onChange={(e) =>
													actions.updateQuickRuleDraft({
														applyCategory: e.target.checked,
													})
												}
												className="accent-primary"
											/>
											<span>
												Set Category →{" "}
												<strong>
													{getCategoryName(
														state.quickRuleDraft.editedCategoryId,
													)}
												</strong>
											</span>
										</label>
									)}
								</div>

								<div className="space-y-1.5">
									<div className="flex items-center justify-between text-[11px]">
										<span className="font-semibold text-muted-foreground">
											Matching Ledger History
										</span>
										<Badge variant="secondary" className="text-[10px]">
											{quickMatches.open} open
											{quickMatches.reconciled > 0
												? ` + ${quickMatches.reconciled} reconciled`
												: ""}
										</Badge>
									</div>
									<div className="space-y-1">
										{quickMatches.matched.map((tx) => (
											<div
												key={tx.id}
												className="flex items-center justify-between rounded-md border bg-background px-2.5 py-1.5 text-[11px]"
											>
												<div className="min-w-0">
													<div className="flex items-center gap-1 truncate font-medium">
														{tx.isReconciled && (
															<Lock className="size-3 text-amber-500" />
														)}
														<span className="truncate">
															{tx.originalStatement}
														</span>
													</div>
													<div className="text-[10px] text-muted-foreground">
														{tx.date} · {getAccountName(tx.accountId)}
													</div>
												</div>
												<span className="font-mono tabular-nums">
													{formatMoney(tx.amountMinor, state.hideAmounts)}
												</span>
											</div>
										))}
									</div>
								</div>
							</div>

							<SheetFooter className="border-t pt-3">
								<Button
									variant="outline"
									size="sm"
									onClick={() => {
										actions.saveQuickRule({ openInEditor: true });
										setDrawerOpen(false);
									}}
								>
									Open in Studio…
								</Button>
								<Button
									size="sm"
									className="gap-1"
									onClick={() => {
										actions.saveQuickRule();
										setDrawerOpen(false);
									}}
								>
									<Sparkles className="size-3.5" />
									Save Rule
								</Button>
							</SheetFooter>
						</>
					)}
				</SheetContent>
			</Sheet>
		</div>
	);
}
