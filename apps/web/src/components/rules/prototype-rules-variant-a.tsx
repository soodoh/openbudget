/**
 * THROWAWAY PROTOTYPE VARIANT A — Master-Detail Workbench.
 * 3-zone split studio: Left sortable priority rail + Center IF/THEN form editor +
 * Right sticky live preview cards with cross-pane cascade highlighting.
 * Register Quick Rule UX: Floating bottom-right non-intrusive prompt card.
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
	Check,
	Copy,
	GripVertical,
	Lock,
	OctagonX,
	Play,
	Plus,
	ShieldAlert,
	Sparkles,
	Trash2,
	Wand2,
	X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
	DEMO_CATEGORIES,
	type DemoTransaction,
	type EvaluatedTransaction,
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
// Sortable Priority Rail Item
// ============================================================================

function SortableRuleRailItem({
	rule,
	index,
	selected,
	matchCount,
	hasError,
	hasWarning,
	inspectedTx,
	onSelect,
	onToggleEnabled,
}: {
	rule: TransactionRule;
	index: number;
	selected: boolean;
	matchCount: number;
	hasError: boolean;
	hasWarning: boolean;
	inspectedTx: EvaluatedTransaction | null;
	onSelect: () => void;
	onToggleEnabled: () => void;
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

	const stepForTx = inspectedTx?.steps.find((s) => s.ruleId === rule.id);

	return (
		<div
			ref={setNodeRef}
			style={style}
			className={cn(
				"group relative rounded-lg border p-2.5 transition-colors",
				selected
					? "border-primary bg-primary/5 ring-1 ring-primary/30"
					: "border-border bg-card hover:bg-muted/40",
				!rule.enabled && "opacity-60",
				isDragging && "z-20 shadow-lg opacity-95",
			)}
		>
			<div className="flex items-start gap-2">
				<button
					type="button"
					{...attributes}
					{...listeners}
					className="mt-0.5 cursor-grab touch-none text-muted-foreground hover:text-foreground active:cursor-grabbing"
					aria-label={`Drag to reorder ${rule.name}`}
				>
					<GripVertical className="size-4" />
				</button>

				<button
					type="button"
					onClick={onSelect}
					className="min-w-0 flex-1 text-left"
				>
					<div className="flex items-center gap-1.5">
						<span className="inline-flex size-4 shrink-0 items-center justify-center rounded bg-muted font-mono text-[10px] font-semibold text-muted-foreground">
							{index + 1}
						</span>
						<span className="truncate text-xs font-semibold">{rule.name}</span>
					</div>

					<div className="mt-1 flex flex-wrap items-center gap-1">
						<span className="rounded bg-muted/80 px-1.5 py-0.5 text-[10px] text-muted-foreground tabular-nums">
							{matchCount} match{matchCount === 1 ? "" : "es"}
						</span>
						{rule.stopProcessing && (
							<span className="inline-flex items-center gap-0.5 rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300">
								<OctagonX className="size-2.5" />
								STOP
							</span>
						)}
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
								{hasError ? "Fix" : "Check"}
							</span>
						)}
					</div>

					{stepForTx && stepForTx.status !== "skipped_condition" && (
						<div className="mt-1.5">
							{stepForTx.status === "matched" && (
								<span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
									<Check className="size-2.5" />
									Ran ({stepForTx.changes.length} change
									{stepForTx.changes.length === 1 ? "" : "s"})
									{stepForTx.stoppedAfter ? " · Halted chain" : ""}
								</span>
							)}
							{stepForTx.status === "halted_by_prior" && (
								<span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-medium text-rose-700 dark:text-rose-300">
									<OctagonX className="size-2.5" />
									Skipped (stopped above)
								</span>
							)}
						</div>
					)}
				</button>

				<button
					type="button"
					role="switch"
					aria-checked={rule.enabled}
					aria-label={`Enable ${rule.name}`}
					onClick={(e) => {
						e.stopPropagation();
						onToggleEnabled();
					}}
					className={cn(
						"mt-0.5 inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors",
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
			</div>
		</div>
	);
}

// ============================================================================
// Variant A Main Component
// ============================================================================

export function RulesVariantA({ state, computed, actions }: VariantProps) {
	const [applyDialogState, setApplyDialogState] = useState<{
		open: boolean;
		ruleId?: string;
	}>({ open: false });
	const [previewScope, setPreviewScope] = useState<"selected" | "all">(
		"selected",
	);
	const [inspectedTxId, setInspectedTxId] = useState<string | null>(null);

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
		return <RegisterQuickRuleVariantA state={state} actions={actions} />;
	}

	const rule = computed.selectedRule;
	const ruleIssues = rule
		? (computed.validationByRuleId.get(rule.id) ?? [])
		: [];
	const selectedMatches = rule
		? (computed.matchesByRuleId.get(rule.id) ?? [])
		: [];
	const previewList =
		previewScope === "selected"
			? selectedMatches
			: computed.evaluations.filter(
					(ev) => ev.hasRuleMutations || ev.fallbackCategory,
				);
	const inspectedTx = inspectedTxId
		? (computed.evaluationByTxId.get(inspectedTxId) ?? null)
		: null;

	const sampleAmountMinor = selectedMatches[0]?.before.amountMinor ?? -14233;

	return (
		<div className="mx-auto max-w-[1440px] px-4 py-4">
			{/* Top Page Header */}
			<div className="mb-4 flex flex-wrap items-center justify-between gap-3">
				<div>
					<h1 className="text-lg font-semibold tracking-tight">
						Transaction Rules{" "}
						<span className="ml-1 text-xs font-normal text-muted-foreground">
							Variant A · Master-Detail Workbench
						</span>
					</h1>
					<p className="text-xs text-muted-foreground">
						Rules cascade top-to-bottom on CSV/OFX imports and bank sync. Drag
						to reorder priority; click any preview transaction to highlight its
						cascade path.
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
						Run All Rules…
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

			{/* 3-Column Master-Detail Layout */}
			<div className="grid grid-cols-1 gap-4 lg:grid-cols-[290px_minmax(0,1fr)_360px]">
				{/* LEFT: Sortable Priority Rail */}
				<div className="space-y-2">
					<div className="flex items-center justify-between px-1">
						<span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
							Priority Order (Top → Bottom)
						</span>
						{inspectedTx && (
							<button
								type="button"
								onClick={() => setInspectedTxId(null)}
								className="text-[11px] text-primary hover:underline"
							>
								Clear trace
							</button>
						)}
					</div>

					<DndContext
						sensors={sensors}
						collisionDetection={closestCenter}
						onDragEnd={handleDragEnd}
					>
						<SortableContext
							items={state.rules.map((r) => r.id)}
							strategy={verticalListSortingStrategy}
						>
							<div className="space-y-1.5">
								{state.rules.map((r, idx) => {
									const issues = computed.validationByRuleId.get(r.id) ?? [];
									return (
										<SortableRuleRailItem
											key={r.id}
											rule={r}
											index={idx}
											selected={r.id === rule?.id}
											matchCount={
												computed.matchesByRuleId.get(r.id)?.length ?? 0
											}
											hasError={issues.some((i) => i.severity === "error")}
											hasWarning={issues.some((i) => i.severity === "warning")}
											inspectedTx={inspectedTx}
											onSelect={() => actions.selectRule(r.id)}
											onToggleEnabled={() => actions.toggleRuleEnabled(r.id)}
										/>
									);
								})}
							</div>
						</SortableContext>
					</DndContext>

					{/* Lowest-priority Payee fallback node */}
					<div className="flex flex-col items-center pt-1">
						<ArrowDown className="mb-1 size-3.5 text-muted-foreground/60" />
						<div className="w-full rounded-lg border border-dashed bg-muted/30 p-2.5 text-[11px] text-muted-foreground">
							<div className="font-semibold text-foreground">
								Fallback: Payee Auto-Category
							</div>
							<p className="mt-0.5 leading-snug">
								2-of-3 habit learning runs last, only if no rule assigned a
								Category, Split, or Transfer.
							</p>
						</div>
					</div>
				</div>

				{/* CENTER: Structured IF / THEN Form Editor */}
				<div className="min-w-0 space-y-3">
					{rule ? (
						<Card>
							<CardHeader className="pb-3">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<Input
										value={rule.name}
										onChange={(e) =>
											actions.updateRule(rule.id, (r) => ({
												...r,
												name: e.target.value,
											}))
										}
										className="h-8 max-w-md text-sm font-semibold"
										aria-label="Rule name"
									/>
									<div className="flex items-center gap-1.5">
										<Button
											size="sm"
											variant="outline"
											className="h-7 gap-1 text-xs"
											onClick={() =>
												setApplyDialogState({ open: true, ruleId: rule.id })
											}
										>
											<Play className="size-3" />
											Apply Rule…
										</Button>
										<Button
											size="icon-sm"
											variant="ghost"
											className="size-7"
											title="Duplicate rule"
											onClick={() => actions.duplicateRule(rule.id)}
										>
											<Copy className="size-3.5" />
										</Button>
										<Button
											size="icon-sm"
											variant="ghost"
											className="size-7 text-muted-foreground hover:text-destructive"
											title="Delete rule"
											onClick={() => actions.deleteRule(rule.id)}
										>
											<Trash2 className="size-3.5" />
										</Button>
									</div>
								</div>

								{/* Cascade control bar */}
								<div className="mt-2 flex flex-wrap items-center gap-4 border-t pt-2.5 text-xs">
									<label className="flex items-center gap-2 cursor-pointer">
										<input
											type="checkbox"
											checked={rule.enabled}
											onChange={() => actions.toggleRuleEnabled(rule.id)}
											className="size-3.5 accent-primary"
										/>
										<span className="font-medium">Rule enabled</span>
									</label>

									<label className="flex items-center gap-2 cursor-pointer">
										<input
											type="checkbox"
											checked={rule.stopProcessing}
											onChange={() => actions.toggleRuleStop(rule.id)}
											className="size-3.5 accent-amber-600"
										/>
										<span className="inline-flex items-center gap-1 font-medium text-amber-800 dark:text-amber-300">
											<OctagonX className="size-3.5" />
											Stop processing further rules when matched
										</span>
									</label>
								</div>
							</CardHeader>

							<CardContent className="space-y-4">
								<ValidationIssuesBanner issues={ruleIssues} />

								{/* IF Conditions */}
								<div className="space-y-2">
									<div className="flex items-center justify-between">
										<div className="flex items-center gap-2">
											<Badge className="bg-blue-600 text-white">IF</Badge>
											<span className="text-xs font-semibold">
												All of these conditions match (AND)
											</span>
										</div>
										<span className="text-[11px] text-muted-foreground">
											Case-insensitive · Sees edits from earlier rules
										</span>
									</div>

									<div className="space-y-1.5">
										{rule.conditions.map((cond, cIdx) => (
											<div key={cond.id} className="space-y-1">
												{cIdx > 0 && (
													<div className="pl-3 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
														AND
													</div>
												)}
												<ConditionRowEditor
													condition={cond}
													canRemove={rule.conditions.length > 1}
													onChange={(nextCond) =>
														actions.updateRule(rule.id, (r) => ({
															...r,
															conditions: r.conditions.map((c) =>
																c.id === cond.id ? nextCond : c,
															),
														}))
													}
													onRemove={() =>
														actions.updateRule(rule.id, (r) => ({
															...r,
															conditions: r.conditions.filter(
																(c) => c.id !== cond.id,
															),
														}))
													}
												/>
											</div>
										))}
									</div>

									<Button
										type="button"
										variant="outline"
										size="sm"
										className="h-7 gap-1 text-xs"
										onClick={() =>
											actions.updateRule(rule.id, (r) => ({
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

								<div className="border-t pt-4 space-y-2.5">
									<div className="flex items-center justify-between">
										<div className="flex items-center gap-2">
											<Badge className="bg-emerald-600 text-white">THEN</Badge>
											<span className="text-xs font-semibold">
												Apply these actions
											</span>
										</div>
										<span className="text-[11px] text-muted-foreground">
											Never overrides manual entries or auto-posted schedules
										</span>
									</div>

									<RuleActionsFields
										rule={rule}
										budgetMode={state.budgetMode}
										sampleAmountMinor={sampleAmountMinor}
										hideAmounts={state.hideAmounts}
										onChangeActions={(patch) =>
											actions.updateRule(rule.id, (r) => ({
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
							</CardContent>
						</Card>
					) : (
						<Card className="p-8 text-center text-sm text-muted-foreground">
							Select or create a Transaction Rule to edit.
						</Card>
					)}
				</div>

				{/* RIGHT: Sticky Live Preview Matching Transactions Pane */}
				<div className="lg:sticky lg:top-16 lg:self-start">
					<Card className="overflow-hidden">
						<CardHeader className="border-b bg-muted/30 pb-2.5">
							<div className="flex items-center justify-between gap-2">
								<CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
									Live Match Preview
								</CardTitle>
								<div className="inline-flex rounded-md border bg-background p-0.5 text-[11px]">
									<button
										type="button"
										onClick={() => setPreviewScope("selected")}
										className={cn(
											"rounded px-2 py-0.5 font-medium",
											previewScope === "selected"
												? "bg-primary text-primary-foreground"
												: "text-muted-foreground",
										)}
									>
										This Rule ({selectedMatches.length})
									</button>
									<button
										type="button"
										onClick={() => setPreviewScope("all")}
										className={cn(
											"rounded px-2 py-0.5 font-medium",
											previewScope === "all"
												? "bg-primary text-primary-foreground"
												: "text-muted-foreground",
										)}
									>
										All Impacts
									</button>
								</div>
							</div>
							<p className="text-[11px] text-muted-foreground">
								Click a card to trace which rules fired or stopped in the left
								rail.
							</p>
						</CardHeader>

						<CardContent className="max-h-[calc(100vh-14rem)] space-y-2 overflow-y-auto p-3">
							{previewList.length === 0 ? (
								<div className="rounded-lg border border-dashed py-8 text-center text-xs text-muted-foreground">
									No sample transactions currently match this rule.
								</div>
							) : (
								previewList.map((ev) => {
									const isInspected = inspectedTxId === ev.before.id;
									const splitGuarded = ev.steps.some((s) => s.splitGuarded);
									return (
										<button
											key={ev.before.id}
											type="button"
											onClick={() =>
												setInspectedTxId(isInspected ? null : ev.before.id)
											}
											className={cn(
												"w-full rounded-lg border p-2.5 text-left transition-colors",
												isInspected
													? "border-primary bg-primary/5 ring-1 ring-primary/30"
													: "bg-background hover:bg-muted/40",
											)}
										>
											<div className="flex items-start justify-between gap-2">
												<div className="min-w-0">
													<div className="truncate font-mono text-[10px] text-muted-foreground">
														{ev.before.date} ·{" "}
														{getAccountName(ev.before.accountId)}
													</div>
													<div className="mt-0.5 flex items-center gap-1 text-xs font-medium">
														<span className="truncate text-muted-foreground line-through">
															{ev.before.payee}
														</span>
														<ArrowRight className="size-3 shrink-0 text-primary" />
														<span className="truncate text-foreground">
															{ev.after.payee}
														</span>
													</div>
												</div>
												<span className="shrink-0 font-mono text-xs font-semibold tabular-nums">
													{formatMoney(
														ev.before.amountMinor,
														state.hideAmounts,
													)}
												</span>
											</div>

											{/* Diff chips */}
											<div className="mt-2 space-y-1">
												{ev.allChanges.map((ch) => (
													<div
														key={`${ch.field}-${ch.before}-${ch.after}`}
														className="flex items-start gap-1.5 text-[11px]"
													>
														<span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] font-medium text-muted-foreground">
															{ch.field}
														</span>
														<span className="text-foreground leading-tight">
															{ch.after}
														</span>
													</div>
												))}
												{ev.fallbackCategory && (
													<div className="rounded bg-blue-500/10 px-2 py-1 text-[10px] text-blue-700 dark:text-blue-300">
														Fallback: {ev.fallbackCategory.categoryName} (
														{ev.fallbackCategory.reason})
													</div>
												)}
											</div>

											{/* Status / Safety Badges */}
											<div className="mt-2 flex flex-wrap items-center gap-1">
												{ev.matchedRuleIds.map((rid) => {
													const rIdx = state.rules.findIndex(
														(r) => r.id === rid,
													);
													const rObj = state.rules[rIdx];
													return (
														<span
															key={rid}
															className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300"
														>
															#{rIdx + 1}
															{rObj?.stopProcessing ? " STOP" : ""}
														</span>
													);
												})}
												{ev.isReconciled && (
													<span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300">
														<Lock className="size-2.5" />
														Reconciled (skipped)
													</span>
												)}
												{splitGuarded && (
													<span className="inline-flex items-center gap-0.5 rounded-full bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-300">
														<ShieldAlert className="size-2.5" />
														Already split guarded
													</span>
												)}
											</div>
										</button>
									);
								})
							)}
						</CardContent>
					</Card>
				</div>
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
// Variant A Register Quick Rule Demo (Floating Bottom-Right Card)
// ============================================================================

function RegisterQuickRuleVariantA({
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
							Variant A · Floating Toast Prompt
						</span>
					</h1>
					<p className="text-xs text-muted-foreground">
						Save an edit on an imported row (e.g.{" "}
						<code className="rounded bg-muted px-1">SQ *BLUE BOTTLE #88</code> →{" "}
						<strong>Blue Bottle Coffee</strong> /{" "}
						<strong>Coffee &amp; Cafes</strong>) to trigger Variant A&apos;s
						non-intrusive bottom-right Quick Rule card.
					</p>
				</div>
				<Button
					variant="outline"
					size="sm"
					onClick={() => actions.setWorkspaceTab("rules")}
				>
					Back to Rules ({state.rules.length})
				</Button>
			</div>

			<div className="overflow-hidden rounded-xl border bg-card">
				<table className="w-full text-xs">
					<thead className="border-b bg-muted/40 text-left text-[11px] text-muted-foreground">
						<tr>
							<th className="px-3 py-2">Date</th>
							<th className="px-3 py-2">Account</th>
							<th className="px-3 py-2">Payee / Original Statement</th>
							<th className="px-3 py-2">Category</th>
							<th className="px-3 py-2 text-right">Amount</th>
							<th className="px-3 py-2 text-right">Action</th>
						</tr>
					</thead>
					<tbody className="divide-y">
						{state.transactions.slice(0, 12).map((tx) => {
							const isEditing = editingId === tx.id;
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
											<div className="space-y-1">
												<Input
													value={draftPayee}
													onChange={(e) => setDraftPayee(e.target.value)}
													className="h-7 text-xs"
												/>
												<div className="font-mono text-[10px] text-muted-foreground">
													Statement: {tx.originalStatement}
												</div>
											</div>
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
											<div className="flex flex-wrap items-center gap-1">
												<span>
													{tx.splits
														? `Split (${tx.splits.length})`
														: getCategoryName(tx.categoryId)}
												</span>
												{tx.tagIds.map((tid) => (
													<TagPill key={tid} tagId={tid} size="xs" />
												))}
											</div>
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
							);
						})}
					</tbody>
				</table>
			</div>

			{/* Variant A Quick Rule: Floating Bottom-Right Toast Card */}
			{state.quickRuleDraft && quickMatches && (
				<div className="fixed right-5 bottom-16 z-40 w-96 rounded-xl border bg-card p-3.5 shadow-2xl ring-1 ring-primary/20">
					<div className="flex items-start justify-between gap-2">
						<div className="flex items-center gap-2">
							<span className="inline-flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
								<Wand2 className="size-4" />
							</span>
							<div>
								<div className="text-xs font-semibold">
									Create rule from this edit?
								</div>
								<div className="text-[11px] text-muted-foreground">
									Matches {quickMatches.open} open
									{quickMatches.reconciled > 0
										? ` + ${quickMatches.reconciled} reconciled`
										: ""}{" "}
									existing row{quickMatches.total === 1 ? "" : "s"}
								</div>
							</div>
						</div>
						<Button
							size="icon-sm"
							variant="ghost"
							className="size-6"
							onClick={actions.dismissQuickRule}
						>
							<X className="size-3.5" />
						</Button>
					</div>

					<div className="mt-3 space-y-2 text-xs">
						<div className="flex items-center gap-1.5">
							<span className="text-[11px] text-muted-foreground shrink-0">
								IF Statement contains
							</span>
							<Input
								value={state.quickRuleDraft.matchValue}
								onChange={(e) =>
									actions.updateQuickRuleDraft({ matchValue: e.target.value })
								}
								className="h-7 flex-1 font-mono text-xs"
							/>
						</div>

						<div className="space-y-1 rounded-lg border bg-muted/30 p-2 text-[11px]">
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
											{getCategoryName(state.quickRuleDraft.editedCategoryId)}
										</strong>
									</span>
								</label>
							)}
						</div>
					</div>

					<div className="mt-3 flex items-center justify-between gap-2">
						<Button
							size="sm"
							variant="ghost"
							className="h-7 text-xs"
							onClick={() => actions.saveQuickRule({ openInEditor: true })}
						>
							Customize in Rules…
						</Button>
						<div className="flex gap-1.5">
							<Button
								size="sm"
								variant="outline"
								className="h-7 text-xs"
								onClick={actions.dismissQuickRule}
							>
								Not now
							</Button>
							<Button
								size="sm"
								className="h-7 gap-1 text-xs"
								onClick={() => actions.saveQuickRule()}
							>
								<Sparkles className="size-3" />
								Save Rule
							</Button>
						</div>
					</div>
				</div>
			)}
		</div>
	);
}
