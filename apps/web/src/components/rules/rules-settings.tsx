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
	arrayMove,
	SortableContext,
	sortableKeyboardCoordinates,
	verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, FlaskConical, Play, Plus, Search } from "lucide-react";
import { useState } from "react";
import { MemberAttributionFilterSelect } from "@/components/member-attribution-controls";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
	type BudgetMode,
	type BudgetRole,
	TRANSACTION_RULE_FILTER_LABELS,
	TRANSACTION_RULE_FILTERS,
	type TransactionRuleFilter,
} from "@/lib/contracts/common";
import {
	ruleRequiresRepair,
	type TransactionRuleDto,
} from "@/lib/contracts/transaction-rules";
import {
	useDeleteTransactionRule,
	useReorderTransactionRules,
	useTransactionRuleMatches,
	useTransactionRules,
	useUpdateTransactionRule,
} from "@/lib/hooks/use-transaction-rules";
import {
	canShowRuleAttribution,
	describeRuleActions,
	describeRuleConditions,
	ruleMatchesAttributionFilter,
	ruleMatchesFilter,
} from "@/lib/transaction-rule-summary";
import { cn } from "@/lib/utils";
import { RuleApply, type RuleApplyScope } from "./rule-apply";
import { newRuleDraft, type RuleEditorTarget } from "./rule-editor-draft";
import { RuleEditorSheet } from "./rule-editor-sheet";
import { RulesTableRow } from "./rules-table-row";
import { TransactionXRay } from "./transaction-xray";
import { useRuleNames } from "./use-rule-names";

/**
 * Settings > Rules: the Budget's Transaction Rules in cascade order. Owners and
 * Editors drag rows to change priority and edit rules in the wide editor;
 * Viewers get a read-only table and editor.
 */
export function RulesSettings({
	budgetId,
	role,
	mode,
	currency,
	showAttributionOnSolo,
	initialEditor,
}: {
	budgetId: string;
	role: BudgetRole;
	mode: BudgetMode;
	currency: string;
	showAttributionOnSolo?: boolean;
	/** Opens the editor on load: a saved rule or a pre-filled new rule. */
	initialEditor?: RuleEditorTarget;
}) {
	const [editor, setEditor] = useState<RuleEditorTarget | null>(
		initialEditor ?? null,
	);
	/** Non-null while the Transaction X-Ray tab is open. */
	const [xray, setXray] = useState<{ transactionId: string | null } | null>(
		null,
	);
	const readOnly = role === "viewer";
	const rulesQuery = useTransactionRules(budgetId);
	const matches = useTransactionRuleMatches(budgetId).data;
	const names = useRuleNames(budgetId, mode, currency, showAttributionOnSolo);
	const updateRule = useUpdateTransactionRule(budgetId);
	const deleteRule = useDeleteTransactionRule(budgetId);
	const reorderRules = useReorderTransactionRules(budgetId);
	const [search, setSearch] = useState("");
	const [filter, setFilter] = useState<TransactionRuleFilter>("all");
	/** A member's user ID, `shared`, or empty for every rule (Member Attribution). */
	const [attribution, setAttribution] = useState("");
	const [ruleToDelete, setRuleToDelete] = useState<TransactionRuleDto | null>(
		null,
	);
	const [applyScope, setApplyScope] = useState<RuleApplyScope | null>(null);
	const sensors = useSensors(
		useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
		useSensor(KeyboardSensor, {
			coordinateGetter: sortableKeyboardCoordinates,
		}),
	);

	const rules = rulesQuery.data ?? [];
	const rows = rules.map((rule, index) => {
		const summary = {
			conditions: describeRuleConditions(rule.conditions, names),
			actions: describeRuleActions(rule.actions, names).join(" · "),
		};
		return { rule, order: index + 1, summary };
	});
	const term = search.trim().toLocaleLowerCase();
	const visible = rows.filter(
		({ rule, summary }) =>
			ruleMatchesFilter(rule, filter) &&
			ruleMatchesAttributionFilter(rule, attribution) &&
			[rule.name, summary.conditions, summary.actions, rule.warningMessage]
				.join("\n")
				.toLocaleLowerCase()
				.includes(term),
	);
	// Reordering a subset would hide where the hidden rules end up.
	const dragDisabled = filter !== "all" || attribution !== "" || term !== "";
	const mutationError =
		updateRule.error ?? deleteRule.error ?? reorderRules.error;

	function clearFilters() {
		setSearch("");
		setFilter("all");
		setAttribution("");
	}

	function handleDragEnd({ active, over }: DragEndEvent) {
		if (dragDisabled || !over || active.id === over.id) return;
		const ids = rules.map((rule) => rule.id);
		reorderRules.mutate(
			arrayMove(
				ids,
				ids.indexOf(String(active.id)),
				ids.indexOf(String(over.id)),
			),
		);
	}

	return (
		<div className="mx-auto max-w-6xl space-y-5">
			<div className="space-y-1">
				<Link
					to="/budgets/$budgetId/settings"
					params={{ budgetId }}
					className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
				>
					<ChevronLeft aria-hidden="true" className="size-4" />
					Budget Settings
				</Link>
				<div className="flex items-center justify-between gap-2">
					<h1 className="text-2xl font-semibold">Transaction Rules</h1>
					{!readOnly && (
						<div className="flex items-center gap-2">
							<Button
								type="button"
								size="sm"
								variant="outline"
								className="gap-1"
								onClick={() => setApplyScope({ ruleId: null, name: null })}
							>
								<Play aria-hidden="true" className="size-3.5" />
								Run All…
							</Button>
							<Button
								type="button"
								size="sm"
								className="gap-1"
								onClick={() => setEditor({ draft: newRuleDraft() })}
							>
								<Plus aria-hidden="true" className="size-3.5" />
								New Rule
							</Button>
						</div>
					)}
				</div>
				<p className="text-sm text-muted-foreground">
					{readOnly
						? "Rules run top to bottom on imported transactions. Viewers have read-only access to rules."
						: "Rules run top to bottom on imported transactions. Drag a rule to change its priority."}
				</p>
			</div>

			<Tabs
				value={xray ? "xray" : "rules"}
				onValueChange={(value) =>
					setXray(value === "xray" ? { transactionId: null } : null)
				}
			>
				<TabsList>
					<TabsTrigger value="rules">Rules</TabsTrigger>
					<TabsTrigger value="xray">Transaction X-Ray</TabsTrigger>
				</TabsList>
			</Tabs>

			{xray && (
				<TransactionXRay
					key={xray.transactionId ?? "none"}
					budgetId={budgetId}
					names={names}
					initialTransactionId={xray.transactionId}
				/>
			)}

			<div
				hidden={xray !== null}
				className="flex flex-wrap items-center justify-between gap-2"
			>
				<div className="relative w-full sm:w-72">
					<Search
						aria-hidden="true"
						className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
					/>
					<Input
						type="search"
						aria-label="Search rules"
						value={search}
						onChange={(event) => setSearch(event.target.value)}
						placeholder="Search rules, payees, categories…"
						className="h-8 pl-8 text-xs"
					/>
				</div>
				<fieldset
					aria-label="Rule filters"
					className="flex flex-wrap items-center gap-1"
				>
					{TRANSACTION_RULE_FILTERS.map((id) => (
						<button
							key={id}
							type="button"
							aria-pressed={filter === id}
							onClick={() => setFilter(id)}
							className={cn(
								"rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
								filter === id
									? "border-primary bg-primary/10 text-primary"
									: "border-border bg-background text-muted-foreground hover:bg-muted",
							)}
						>
							{TRANSACTION_RULE_FILTER_LABELS[id]}
						</button>
					))}
					{canShowRuleAttribution(names) && (
						<MemberAttributionFilterSelect
							ariaLabel="Member Attribution"
							members={[...names.members].map(([userId, name]) => ({
								userId,
								name,
							}))}
							value={attribution}
							onChange={setAttribution}
							className="ml-1"
						/>
					)}
				</fieldset>
			</div>

			{dragDisabled && !readOnly && !xray && (
				<p className="rounded-lg border border-dashed bg-muted/30 px-3 py-1.5 text-[11px] text-muted-foreground">
					Reordering is paused while a search or filter is active.{" "}
					<button
						type="button"
						onClick={clearFilters}
						className="font-medium text-primary hover:underline"
					>
						Clear filters to reorder
					</button>
				</p>
			)}

			{!readOnly && (
				<RuleApply
					budgetId={budgetId}
					scope={applyScope}
					onScopeChange={setApplyScope}
				/>
			)}

			{mutationError && (
				<p role="alert" className="text-sm text-destructive">
					{mutationError.message}
				</p>
			)}

			<div
				hidden={xray !== null}
				className="overflow-hidden rounded-xl border bg-card"
			>
				<div className="overflow-x-auto">
					<DndContext
						sensors={sensors}
						collisionDetection={closestCenter}
						onDragEnd={handleDragEnd}
					>
						<SortableContext
							items={visible.map(({ rule }) => rule.id)}
							strategy={verticalListSortingStrategy}
						>
							<table className="w-full text-xs">
								<caption className="sr-only">Transaction Rules</caption>
								<thead className="border-b bg-muted/40 text-left text-[11px] text-muted-foreground">
									<tr>
										<th className="px-2 py-2">Order</th>
										<th className="px-3 py-2">Rule &amp; Conditions</th>
										<th className="px-3 py-2">Actions</th>
										<th className="px-3 py-2">Cascade</th>
										<th className="px-3 py-2 text-right">Matches</th>
										<th className="px-3 py-2 text-center">Enabled</th>
										<th className="px-3 py-2 text-right">
											<span className="sr-only">Row actions</span>
										</th>
									</tr>
								</thead>
								<tbody className="divide-y">
									{visible.map(({ rule, order, summary }) => (
										<RulesTableRow
											key={rule.id}
											rule={rule}
											order={order}
											summary={summary}
											matches={matches?.[rule.id]}
											dragDisabled={dragDisabled}
											readOnly={readOnly}
											onToggleEnabled={() =>
												updateRule.mutate({
													ruleId: rule.id,
													enabled: !rule.enabled,
												})
											}
											onToggleStop={() =>
												updateRule.mutate({
													ruleId: rule.id,
													stopProcessing: !rule.stopProcessing,
												})
											}
											onDelete={() => setRuleToDelete(rule)}
											onApply={() =>
												setApplyScope({ ruleId: rule.id, name: rule.name })
											}
											onOpen={() => setEditor({ ruleId: rule.id })}
										/>
									))}
									{rulesQuery.isSuccess && visible.length === 0 && (
										<tr>
											<td
												colSpan={7}
												className="px-3 py-6 text-center text-muted-foreground"
											>
												{rules.length === 0
													? "No Transaction Rules yet."
													: "No rules match this search or filter."}
											</td>
										</tr>
									)}
								</tbody>
								<tfoot className="border-t bg-muted/20 text-[11px] text-muted-foreground">
									<tr>
										<td className="px-2 py-2.5 font-mono font-semibold">
											Then
										</td>
										<td colSpan={6} className="px-3 py-2.5">
											<div className="flex flex-wrap items-center justify-between gap-2">
												<span>
													<strong className="text-foreground">
														Payee Auto-Category fallback
													</strong>{" "}
													— categorizes a row from its Payee's learned or pinned
													Category when no rule set a Category, Split, or
													Transfer.
												</span>
												<button
													type="button"
													onClick={() => setXray({ transactionId: null })}
													className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
												>
													<FlaskConical aria-hidden="true" className="size-3" />
													Open Transaction X-Ray
												</button>
											</div>
										</td>
									</tr>
								</tfoot>
							</table>
						</SortableContext>
					</DndContext>
				</div>
			</div>

			<RuleEditorSheet
				budgetId={budgetId}
				names={names}
				readOnly={readOnly}
				rules={rules}
				target={editor}
				onTargetChange={setEditor}
				renderFooterActions={({ ruleId, dirty, preview }) => {
					const savedRule = ruleId
						? rules.find((rule) => rule.id === ruleId)
						: undefined;
					const blocked = !savedRule || ruleRequiresRepair(savedRule);
					return ruleId && !dirty && !readOnly && !blocked ? (
						<Button
							type="button"
							size="sm"
							variant="outline"
							className="gap-1"
							onClick={() => {
								setEditor(null);
								setApplyScope({
									ruleId,
									name: savedRule.name,
								});
							}}
						>
							<Play aria-hidden="true" className="size-3.5" />
							Apply to {preview?.total ?? "…"}…
						</Button>
					) : null;
				}}
				renderPreviewCardActions={(row) => (
					<Button
						type="button"
						variant="outline"
						size="sm"
						className="h-6 gap-1 px-2 text-[11px]"
						onClick={() => {
							setEditor(null);
							setXray({ transactionId: row.transactionId });
						}}
					>
						<FlaskConical aria-hidden="true" className="size-3" />
						X-Ray
					</Button>
				)}
			/>

			<Dialog
				open={ruleToDelete !== null}
				onOpenChange={(open) => {
					if (!open) setRuleToDelete(null);
				}}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Delete rule "{ruleToDelete?.name}"?</DialogTitle>
						<DialogDescription>
							Future imports skip this rule. Transactions it already changed
							keep their changes.
						</DialogDescription>
					</DialogHeader>
					<DialogFooter showCloseButton>
						<Button
							type="button"
							variant="destructive"
							disabled={deleteRule.isPending}
							onClick={() => {
								if (!ruleToDelete) return;
								deleteRule.mutate(ruleToDelete.id, {
									onSuccess: () => setRuleToDelete(null),
								});
							}}
						>
							{deleteRule.isPending ? "Deleting…" : "Delete Rule"}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}
