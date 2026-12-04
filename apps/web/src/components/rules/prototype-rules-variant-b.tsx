/**
 * THROWAWAY PROTOTYPE VARIANT B — Pipeline Accordions + Bottom Diff Dock.
 * Full-width readable execution pipeline: natural-language IF -> THEN sentences,
 * visual downward cascade connectors & explicit STOP gate dividers, inline expanding
 * two-column accordion editor, and a collapsible register-style bottom Preview Diff Table.
 * Register Quick Rule UX: Slim inline banner pinned directly underneath the edited row.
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
	ArrowDown,
	ArrowRight,
	ChevronDown,
	ChevronUp,
	Copy,
	GripVertical,
	Lock,
	OctagonX,
	Play,
	Plus,
	ShieldAlert,
	Sparkles,
	Table2,
	Trash2,
	Wand2,
	X,
} from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
	type BudgetMode,
	DEMO_CATEGORIES,
	type DemoTransaction,
	describeActions,
	describeCondition,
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

interface VariantProps {
	state: RulesPrototypeState;
	computed: RulesPrototypeComputed;
	actions: RulesPrototypeActions;
}

// ============================================================================
// Sortable Pipeline Accordion Row
// ============================================================================

function SortablePipelineRow({
	rule,
	index,
	isLast,
	expanded,
	matchCount,
	issues,
	budgetMode,
	hideAmounts,
	sampleAmountMinor,
	onToggleExpand,
	onToggleEnabled,
	onToggleStop,
	onUpdateRule,
	onDuplicate,
	onDelete,
	onApplyRule,
}: {
	rule: TransactionRule;
	index: number;
	isLast: boolean;
	expanded: boolean;
	matchCount: number;
	issues: Array<{ severity: "error" | "warning"; message: string }>;
	budgetMode: BudgetMode;
	hideAmounts: boolean;
	sampleAmountMinor: number;
	onToggleExpand: () => void;
	onToggleEnabled: () => void;
	onToggleStop: () => void;
	onUpdateRule: (updater: (r: TransactionRule) => TransactionRule) => void;
	onDuplicate: () => void;
	onDelete: () => void;
	onApplyRule: () => void;
}) {
	const {
		attributes,
		listeners,
		setNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable({ id: rule.id });

	const style = {
		transform: CSS.Transform.toString(transform),
		transition,
	};

	const hasError = issues.some((i) => i.severity === "error");
	const hasWarning = issues.some((i) => i.severity === "warning");
	const actionSummaries = describeActions(
		rule.actions,
		budgetMode,
		hideAmounts,
	);

	return (
		<div ref={setNodeRef} style={style} className={cn(isDragging && "z-20")}>
			<div
				className={cn(
					"overflow-hidden rounded-xl border bg-card transition-all",
					expanded && "border-primary ring-1 ring-primary/25 shadow-sm",
					!rule.enabled && "opacity-65 bg-muted/20",
					isDragging && "shadow-xl",
				)}
			>
				{/* Collapsed / Summary Sentence Header */}
				<div className="flex items-center gap-2.5 px-3 py-2.5">
					<button
						type="button"
						{...attributes}
						{...listeners}
						className="cursor-grab touch-none text-muted-foreground hover:text-foreground active:cursor-grabbing"
						aria-label={`Drag to reorder ${rule.name}`}
					>
						<GripVertical className="size-4" />
					</button>

					<span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-muted font-mono text-xs font-semibold text-muted-foreground">
						{index + 1}
					</span>

					<button
						type="button"
						onClick={onToggleExpand}
						className="min-w-0 flex-1 text-left"
					>
						<div className="flex flex-wrap items-center gap-2">
							<span className="text-xs font-semibold">{rule.name}</span>
							{!rule.enabled && (
								<Badge variant="outline" className="text-[10px]">
									Disabled
								</Badge>
							)}
							{hasError && (
								<Badge variant="destructive" className="gap-1 text-[10px]">
									<AlertTriangle className="size-2.5" />
									Needs Fix
								</Badge>
							)}
							{!hasError && hasWarning && (
								<Badge
									variant="outline"
									className="gap-1 border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-800 dark:text-amber-300"
								>
									<AlertTriangle className="size-2.5" />
									Warning
								</Badge>
							)}
						</div>

						{/* Natural-language IF -> THEN sentence */}
						<div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] leading-relaxed">
							<span className="rounded bg-blue-500/15 px-1.5 py-0.5 font-semibold text-blue-700 dark:text-blue-300">
								IF
							</span>
							{rule.conditions.map((cond, ci) => (
								<Fragment key={cond.id}>
									{ci > 0 && (
										<span className="font-semibold text-muted-foreground">
											&amp;
										</span>
									)}
									<span className="rounded border bg-muted/40 px-1.5 py-0.5 text-foreground">
										{describeCondition(cond, hideAmounts)}
									</span>
								</Fragment>
							))}
							<ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
							<span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
								THEN
							</span>
							{actionSummaries.length === 0 ? (
								<span className="italic text-muted-foreground">No actions</span>
							) : (
								actionSummaries.map((act) => (
									<span
										key={act}
										className="rounded border border-emerald-500/20 bg-emerald-500/5 px-1.5 py-0.5 text-foreground"
									>
										{act}
									</span>
								))
							)}
						</div>
					</button>

					{/* Right controls */}
					<div className="flex shrink-0 items-center gap-2">
						<Badge
							variant="secondary"
							className="font-mono text-[11px] tabular-nums"
						>
							{matchCount} match{matchCount === 1 ? "" : "es"}
						</Badge>

						<button
							type="button"
							role="switch"
							aria-checked={rule.enabled}
							aria-label={`Enable ${rule.name}`}
							onClick={onToggleEnabled}
							className={cn(
								"inline-flex h-5 w-9 items-center rounded-full p-0.5 transition-colors",
								rule.enabled ? "bg-primary" : "bg-muted-foreground/30",
							)}
						>
							<span
								className={cn(
									"size-4 rounded-full bg-white shadow-xs transition-transform",
									rule.enabled ? "translate-x-4" : "translate-x-0",
								)}
							/>
						</button>

						<Button
							type="button"
							size="icon-sm"
							variant="ghost"
							onClick={onToggleExpand}
							aria-label={expanded ? "Collapse rule" : "Expand rule"}
						>
							{expanded ? (
								<ChevronUp className="size-4" />
							) : (
								<ChevronDown className="size-4" />
							)}
						</Button>
					</div>
				</div>

				{/* Expanded Inline Side-by-Side IF | THEN Editor */}
				{expanded && (
					<div className="border-t bg-muted/15 px-4 py-3.5 space-y-3">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="flex flex-wrap items-center gap-3 flex-1 min-w-56">
								<Input
									value={rule.name}
									onChange={(e) =>
										onUpdateRule((r) => ({ ...r, name: e.target.value }))
									}
									className="h-8 max-w-sm text-xs font-semibold bg-background"
									aria-label="Rule name"
								/>
								<label className="flex items-center gap-1.5 text-xs cursor-pointer">
									<input
										type="checkbox"
										checked={rule.stopProcessing}
										onChange={onToggleStop}
										className="size-3.5 accent-amber-600"
									/>
									<span className="inline-flex items-center gap-1 font-medium text-amber-800 dark:text-amber-300">
										<OctagonX className="size-3.5" />
										Stop processing further rules
									</span>
								</label>
							</div>
							<div className="flex items-center gap-1.5">
								<Button
									size="sm"
									variant="outline"
									className="h-7 gap-1 text-xs bg-background"
									onClick={onApplyRule}
								>
									<Play className="size-3" />
									Apply to {matchCount} match{matchCount === 1 ? "" : "es"}…
								</Button>
								<Button
									size="icon-sm"
									variant="ghost"
									className="size-7"
									onClick={onDuplicate}
									title="Duplicate rule"
								>
									<Copy className="size-3.5" />
								</Button>
								<Button
									size="icon-sm"
									variant="ghost"
									className="size-7 text-muted-foreground hover:text-destructive"
									onClick={onDelete}
									title="Delete rule"
								>
									<Trash2 className="size-3.5" />
								</Button>
							</div>
						</div>

						<ValidationIssuesBanner issues={issues} />

						<div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
							{/* Left column: IF */}
							<div className="space-y-2 rounded-lg border bg-background p-3">
								<div className="flex items-center justify-between">
									<span className="text-xs font-semibold text-blue-700 dark:text-blue-300">
										IF ALL MATCH (AND)
									</span>
									<Button
										type="button"
										size="sm"
										variant="ghost"
										className="h-6 gap-1 px-2 text-[11px]"
										onClick={() =>
											onUpdateRule((r) => ({
												...r,
												conditions: [
													...r.conditions,
													createDefaultCondition("amount"),
												],
											}))
										}
									>
										<Plus className="size-3" />
										Add condition
									</Button>
								</div>
								<div className="space-y-1.5">
									{rule.conditions.map((cond) => (
										<ConditionRowEditor
											key={cond.id}
											condition={cond}
											compact
											canRemove={rule.conditions.length > 1}
											onChange={(nextCond) =>
												onUpdateRule((r) => ({
													...r,
													conditions: r.conditions.map((c) =>
														c.id === cond.id ? nextCond : c,
													),
												}))
											}
											onRemove={() =>
												onUpdateRule((r) => ({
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

							{/* Right column: THEN */}
							<div className="space-y-2 rounded-lg border bg-background p-3">
								<div className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
									THEN APPLY ACTIONS
								</div>
								<RuleActionsFields
									rule={rule}
									budgetMode={budgetMode}
									sampleAmountMinor={sampleAmountMinor}
									hideAmounts={hideAmounts}
									onChangeActions={(patch) =>
										onUpdateRule((r) => ({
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
					</div>
				)}
			</div>

			{/* Visual Cascade Connector / STOP Gate Divider */}
			{!isLast && (
				<div className="flex items-center justify-center py-1">
					{rule.stopProcessing && rule.enabled ? (
						<div className="flex w-full items-center gap-2 px-6">
							<div className="h-px flex-1 border-t border-dashed border-amber-500/50" />
							<span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
								<OctagonX className="size-3" />
								STOP GATE · Matched rows exit here; non-matches continue ↓
							</span>
							<div className="h-px flex-1 border-t border-dashed border-amber-500/50" />
						</div>
					) : (
						<div className="flex items-center gap-1 text-[10px] text-muted-foreground/70">
							<ArrowDown className="size-3" />
							<span>cascades changes to rule #{index + 2}</span>
						</div>
					)}
				</div>
			)}
		</div>
	);
}

// ============================================================================
// Variant B Main Component
// ============================================================================

export function RulesVariantB({ state, computed, actions }: VariantProps) {
	const [applyDialogState, setApplyDialogState] = useState<{
		open: boolean;
		ruleId?: string;
	}>({ open: false });
	const [dockOpen, setDockOpen] = useState(true);
	const [dockScope, setDockScope] = useState<"selected" | "all">("all");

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

	if (state.workspaceTab === "register") {
		return <RegisterQuickRuleVariantB state={state} actions={actions} />;
	}

	const selectedRule = computed.selectedRule;
	const selectedMatches = selectedRule
		? (computed.matchesByRuleId.get(selectedRule.id) ?? [])
		: [];
	const dockRows =
		dockScope === "selected" && selectedRule
			? selectedMatches
			: computed.evaluations.filter(
					(ev) => ev.hasRuleMutations || ev.fallbackCategory,
				);

	return (
		<div className="mx-auto max-w-6xl px-4 py-4 space-y-4">
			{/* Top Command Ribbon */}
			<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
				<div>
					<h1 className="text-base font-semibold tracking-tight">
						Transaction Rules Pipeline{" "}
						<span className="ml-1 text-xs font-normal text-muted-foreground">
							Variant B · Full-Width Sentence Accordions + Diff Dock
						</span>
					</h1>
					<p className="text-xs text-muted-foreground">
						Read the entire rule cascade top-to-bottom. Click any rule to expand
						its inline IF/THEN editor; inspect ledger diffs in the bottom dock.
					</p>
				</div>
				<div className="flex items-center gap-2">
					<Button
						variant="outline"
						size="sm"
						className="h-8 gap-1.5 text-xs"
						onClick={() => setApplyDialogState({ open: true })}
					>
						<Play className="size-3.5" />
						Apply All Retroactively…
					</Button>
					<Button
						size="sm"
						className="h-8 gap-1.5 text-xs"
						onClick={actions.createBlankRule}
					>
						<Plus className="size-3.5" />
						New Rule
					</Button>
				</div>
			</div>

			{/* Full-Width Pipeline of Sortable Sentence Accordions */}
			<DndContext
				sensors={sensors}
				collisionDetection={closestCenter}
				onDragEnd={handleDragEnd}
			>
				<SortableContext
					items={state.rules.map((r) => r.id)}
					strategy={verticalListSortingStrategy}
				>
					<div>
						{state.rules.map((rule, idx) => {
							const matches = computed.matchesByRuleId.get(rule.id) ?? [];
							const sampleAmount = matches[0]?.before.amountMinor ?? -14233;
							const isExpanded = state.selectedRuleId === rule.id;
							return (
								<SortablePipelineRow
									key={rule.id}
									rule={rule}
									index={idx}
									isLast={idx === state.rules.length - 1}
									expanded={isExpanded}
									matchCount={matches.length}
									issues={computed.validationByRuleId.get(rule.id) ?? []}
									budgetMode={state.budgetMode}
									hideAmounts={state.hideAmounts}
									sampleAmountMinor={sampleAmount}
									onToggleExpand={() =>
										actions.selectRule(isExpanded ? "" : rule.id)
									}
									onToggleEnabled={() => actions.toggleRuleEnabled(rule.id)}
									onToggleStop={() => actions.toggleRuleStop(rule.id)}
									onUpdateRule={(updater) =>
										actions.updateRule(rule.id, updater)
									}
									onDuplicate={() => actions.duplicateRule(rule.id)}
									onDelete={() => actions.deleteRule(rule.id)}
									onApplyRule={() =>
										setApplyDialogState({ open: true, ruleId: rule.id })
									}
								/>
							);
						})}
					</div>
				</SortableContext>
			</DndContext>

			{/* Terminal Pipeline Fallback Node */}
			<div className="flex flex-col items-center">
				<ArrowDown className="mb-1 size-3.5 text-muted-foreground/60" />
				<div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed bg-muted/30 px-4 py-2.5 text-xs">
					<div>
						<span className="font-semibold text-foreground">
							Terminal Fallback · Payee Auto-Category (2-of-3 Habit Learning)
						</span>
						<span className="ml-2 text-muted-foreground">
							Runs only if no rule above set a Category, Split, or Transfer.
							Auto-posted Scheduled Transactions bypass this pipeline.
						</span>
					</div>
					<Badge variant="outline" className="text-[10px]">
						{
							computed.evaluations.filter((e) => Boolean(e.fallbackCategory))
								.length
						}{" "}
						fallback match
					</Badge>
				</div>
			</div>

			{/* Collapsible Register-Style Preview Diff Dock */}
			<div className="overflow-hidden rounded-xl border bg-card shadow-xs">
				<div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2">
					<button
						type="button"
						onClick={() => setDockOpen((v) => !v)}
						className="flex items-center gap-2 text-xs font-semibold"
					>
						<Table2 className="size-4 text-primary" />
						Live Preview Diff Table ({dockRows.length} impacted transaction
						{dockRows.length === 1 ? "" : "s"})
						{dockOpen ? (
							<ChevronDown className="size-3.5 text-muted-foreground" />
						) : (
							<ChevronUp className="size-3.5 text-muted-foreground" />
						)}
					</button>

					<div className="inline-flex rounded-md border bg-background p-0.5 text-[11px]">
						<button
							type="button"
							onClick={() => setDockScope("all")}
							className={cn(
								"rounded px-2 py-0.5 font-medium",
								dockScope === "all"
									? "bg-primary text-primary-foreground"
									: "text-muted-foreground",
							)}
						>
							Full Cascade Preview
						</button>
						<button
							type="button"
							onClick={() => setDockScope("selected")}
							disabled={!selectedRule}
							className={cn(
								"rounded px-2 py-0.5 font-medium disabled:opacity-50",
								dockScope === "selected"
									? "bg-primary text-primary-foreground"
									: "text-muted-foreground",
							)}
						>
							Expanded Rule Only ({selectedMatches.length})
						</button>
					</div>
				</div>

				{dockOpen && (
					<div className="overflow-x-auto">
						<table className="w-full text-xs">
							<thead className="border-b bg-muted/20 text-left text-[11px] text-muted-foreground">
								<tr>
									<th className="px-3 py-2">Date / Account</th>
									<th className="px-3 py-2">Payee (Before → After)</th>
									<th className="px-3 py-2">Category / Split / Transfer</th>
									<th className="px-3 py-2">Tags, Memo &amp; Review</th>
									<th className="px-3 py-2 text-right">Amount</th>
									<th className="px-3 py-2">Cascade Trace</th>
								</tr>
							</thead>
							<tbody className="divide-y">
								{dockRows.length === 0 ? (
									<tr>
										<td
											colSpan={6}
											className="py-8 text-center text-muted-foreground"
										>
											No transactions match the current preview scope.
										</td>
									</tr>
								) : (
									dockRows.map((ev) => {
										const splitGuarded = ev.steps.some((s) => s.splitGuarded);
										return (
											<tr key={ev.before.id} className="hover:bg-muted/20">
												<td className="px-3 py-2 align-top whitespace-nowrap">
													<div className="font-mono text-[11px]">
														{ev.before.date}
													</div>
													<div className="text-[10px] text-muted-foreground">
														{getAccountName(ev.before.accountId)}
													</div>
												</td>
												<td className="px-3 py-2 align-top">
													{ev.before.payee !== ev.after.payee ? (
														<div>
															<div className="text-[11px] text-muted-foreground line-through">
																{ev.before.payee}
															</div>
															<div className="font-medium text-emerald-700 dark:text-emerald-300">
																→ {ev.after.payee}
															</div>
														</div>
													) : (
														<div className="font-medium">{ev.after.payee}</div>
													)}
												</td>
												<td className="px-3 py-2 align-top">
													{ev.after.transferAccountId ? (
														<Badge
															variant="outline"
															className="border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300"
														>
															Transfer ↔{" "}
															{getAccountName(ev.after.transferAccountId)}
														</Badge>
													) : ev.after.splits ? (
														<div className="space-y-0.5">
															<span className="font-semibold text-[11px]">
																Split ({ev.after.splits.length} lines)
															</span>
															{ev.after.splits.map((s) => (
																<div
																	key={s.id}
																	className="text-[10px] text-muted-foreground"
																>
																	• {getCategoryName(s.categoryId)}:{" "}
																	<span className="font-mono">
																		{formatMoney(
																			Math.abs(s.amountMinor),
																			state.hideAmounts,
																		)}
																	</span>
																</div>
															))}
														</div>
													) : (
														<div>
															<span>
																{getCategoryName(ev.after.categoryId)}
															</span>
															{ev.fallbackCategory && (
																<div className="text-[10px] text-blue-600 dark:text-blue-400">
																	Payee fallback ({ev.fallbackCategory.reason})
																</div>
															)}
														</div>
													)}
												</td>
												<td className="px-3 py-2 align-top space-y-1">
													<div className="flex flex-wrap gap-1">
														{ev.after.tagIds.map((tid) => (
															<TagPill key={tid} tagId={tid} size="xs" />
														))}
														{ev.after.isHidden && (
															<Badge
																variant="secondary"
																className="text-[10px]"
															>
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
												<td className="px-3 py-2 align-top text-right font-mono tabular-nums whitespace-nowrap">
													{formatMoney(
														ev.before.amountMinor,
														state.hideAmounts,
													)}
												</td>
												<td className="px-3 py-2 align-top">
													<div className="flex flex-wrap gap-1">
														{ev.matchedRuleIds.map((rid) => {
															const idx = state.rules.findIndex(
																(r) => r.id === rid,
															);
															const ruleObj = state.rules[idx];
															return (
																<span
																	key={rid}
																	className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300"
																>
																	#{idx + 1}
																	{ruleObj?.stopProcessing ? " ⛔" : ""}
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
											</tr>
										);
									})
								)}
							</tbody>
						</table>
					</div>
				)}
			</div>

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
// Variant B Register Quick Rule Demo (Inline Under-Row Banner)
// ============================================================================

function RegisterQuickRuleVariantB({
	state,
	actions,
}: {
	state: RulesPrototypeState;
	actions: RulesPrototypeActions;
}) {
	const [editingId, setEditingId] = useState<string | null>("tx-9");
	const [draftPayee, setDraftPayee] = useState("Blue Bottle Coffee");
	const [draftCategoryId, setDraftCategoryId] = useState("cat-coffee");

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
							Variant B · Inline Under-Row Strip
						</span>
					</h1>
					<p className="text-xs text-muted-foreground">
						Save an edit on{" "}
						<code className="rounded bg-muted px-1">SQ *BLUE BOTTLE #88</code>{" "}
						to see Variant B&apos;s contextual Quick Rule strip anchored right
						below the edited transaction row (zero floating toast overlap).
					</p>
				</div>
				<Button
					variant="outline"
					size="sm"
					onClick={() => actions.setWorkspaceTab("rules")}
				>
					Back to Pipeline ({state.rules.length})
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
							const showInlineQuickRule =
								state.quickRuleDraft?.sourceTxId === tx.id && quickMatches;
							return (
								<Fragment key={tx.id}>
									<tr
										className={cn(
											"transition-colors",
											isEditing ? "bg-primary/5" : "hover:bg-muted/30",
										)}
									>
										<td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">
											{tx.date}
										</td>
										<td className="px-3 py-2">
											{getAccountName(tx.accountId)}
										</td>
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
												<Button
													size="sm"
													variant="ghost"
													className="h-6 px-2 text-[11px]"
													disabled={Boolean(tx.systemType)}
													onClick={() => startEdit(tx)}
												>
													Edit
												</Button>
											)}
										</td>
									</tr>

									{/* Variant B Quick Rule: Inline strip directly beneath edited row */}
									{showInlineQuickRule && state.quickRuleDraft && (
										<tr className="bg-primary/5">
											<td colSpan={6} className="px-4 py-2.5">
												<div className="flex flex-wrap items-center justify-between gap-2">
													<div className="flex flex-wrap items-center gap-2 text-xs">
														<span className="inline-flex items-center gap-1 font-semibold text-primary">
															<Wand2 className="size-3.5" />
															Quick Rule:
														</span>
														<span className="text-muted-foreground">
															IF Statement contains
														</span>
														<Input
															value={state.quickRuleDraft.matchValue}
															onChange={(e) =>
																actions.updateQuickRuleDraft({
																	matchValue: e.target.value,
																})
															}
															className="h-6 w-44 bg-background font-mono text-[11px]"
														/>
														<label className="inline-flex items-center gap-1 cursor-pointer">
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
																Payee →{" "}
																<strong>
																	{state.quickRuleDraft.editedPayee}
																</strong>
															</span>
														</label>
														{state.quickRuleDraft.editedCategoryId && (
															<label className="inline-flex items-center gap-1 cursor-pointer">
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
																	Category →{" "}
																	<strong>
																		{getCategoryName(
																			state.quickRuleDraft.editedCategoryId,
																		)}
																	</strong>
																</span>
															</label>
														)}
														<Badge variant="secondary" className="text-[10px]">
															{quickMatches.open} open
															{quickMatches.reconciled > 0
																? ` + ${quickMatches.reconciled} reconciled`
																: ""}{" "}
															match
														</Badge>
													</div>

													<div className="flex items-center gap-1.5">
														<Button
															size="sm"
															variant="outline"
															className="h-7 bg-background text-[11px]"
															onClick={() =>
																actions.saveQuickRule({ openInEditor: true })
															}
														>
															Edit Full Rule…
														</Button>
														<Button
															size="sm"
															className="h-7 gap-1 text-[11px]"
															onClick={() => actions.saveQuickRule()}
														>
															<Sparkles className="size-3" />
															Create Rule
														</Button>
														<Button
															size="icon-sm"
															variant="ghost"
															className="size-7"
															onClick={actions.dismissQuickRule}
														>
															<X className="size-3.5" />
														</Button>
													</div>
												</div>
											</td>
										</tr>
									)}
								</Fragment>
							);
						})}
					</tbody>
				</table>
			</div>
		</div>
	);
}
