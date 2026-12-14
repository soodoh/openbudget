import {
	AlertTriangle,
	ChevronLeft,
	ChevronRight,
	Copy,
	OctagonX,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetFooter,
	SheetHeader,
	SheetTitle,
} from "@/components/ui/sheet";
import {
	type PreviewTransactionRuleInput,
	TRANSACTION_RULE_NAME_MAX_LENGTH,
	type TransactionRuleDraft,
	type TransactionRuleDto,
	type TransactionRulePreview,
	type TransactionRulePreviewRow,
} from "@/lib/contracts/transaction-rules";
import {
	useCreateTransactionRule,
	useTransactionRulePreview,
	useUpdateTransactionRule,
} from "@/lib/hooks/use-transaction-rules";
import type { RuleNames } from "@/lib/transaction-rule-summary";
import { RuleActionsEditor } from "./rule-actions-editor";
import { RuleConditionsEditor } from "./rule-conditions-editor";
import {
	draftFromRule,
	type RuleEditorTarget,
	ruleDraftIssues,
} from "./rule-editor-draft";
import { RulePreviewCards } from "./rule-preview-cards";

/**
 * The shared Sheet clamps right panels to 384px with
 * `data-[side=right]:sm:max-w-sm`; only the same variant chain overrides it.
 */
export const RULE_EDITOR_SHEET_CLASS =
	"data-[side=right]:w-[95vw] data-[side=right]:sm:max-w-[min(1260px,92vw)]";

const PREVIEW_DEBOUNCE_MS = 250;

/** What the editor's extension slots can read. */
export interface RuleEditorContext {
	/** `null` until a new rule is saved. */
	ruleId: string | null;
	draft: TransactionRuleDraft;
	/** 0-based cascade position the draft is previewed at. */
	position: number;
	preview: TransactionRulePreview | undefined;
	/** Whether the draft differs from what is saved. */
	dirty: boolean;
	readOnly: boolean;
}

export interface RuleEditorSheetProps {
	budgetId: string;
	names: RuleNames;
	readOnly: boolean;
	/** Saved rules in cascade order. */
	rules: readonly TransactionRuleDto[];
	/** `null` closes the panel. */
	target: RuleEditorTarget | null;
	onTargetChange: (target: RuleEditorTarget | null) => void;
	/** Extra header buttons on each preview card (e.g. X-Ray). */
	renderPreviewCardActions?: (row: TransactionRulePreviewRow) => ReactNode;
	/** Extra footer actions beside Save (e.g. Apply to N…). */
	renderFooterActions?: (context: RuleEditorContext) => ReactNode;
}

export function useDebounced<T>(value: T, delay: number): T {
	const [debounced, setDebounced] = useState(value);
	useEffect(() => {
		const timer = setTimeout(() => setDebounced(value), delay);
		return () => clearTimeout(timer);
	}, [value, delay]);
	return debounced;
}

/**
 * The wide Split-Canvas Transaction Rule editor: IF/THEN builder on the left
 * (58%), live Before → After preview of the draft at its cascade position on
 * the right (42%).
 */
export function RuleEditorSheet(props: RuleEditorSheetProps) {
	const { target, onTargetChange } = props;
	const targetKey =
		target === null
			? "closed"
			: "ruleId" in target
				? `rule:${target.ruleId}`
				: `draft:${JSON.stringify(target.draft)}`;
	return (
		<Sheet
			open={target !== null}
			onOpenChange={(open) => {
				if (!open) onTargetChange(null);
			}}
		>
			<SheetContent
				side="right"
				className={`flex flex-col gap-0 p-0 ${RULE_EDITOR_SHEET_CLASS}`}
			>
				{target && (
					<RuleEditorBody key={targetKey} {...props} target={target} />
				)}
			</SheetContent>
		</Sheet>
	);
}

function RuleEditorBody({
	budgetId,
	names,
	readOnly,
	rules,
	target,
	onTargetChange,
	renderPreviewCardActions,
	renderFooterActions,
}: RuleEditorSheetProps & { target: RuleEditorTarget }) {
	const ruleId = "ruleId" in target ? target.ruleId : null;
	const index = ruleId ? rules.findIndex((rule) => rule.id === ruleId) : -1;
	const saved = index >= 0 ? rules[index] : undefined;
	const [draft, setDraft] = useState<TransactionRuleDraft | null>(() =>
		"draft" in target ? target.draft : saved ? draftFromRule(saved) : null,
	);
	// A saved rule can arrive after the panel opens (deep link, fresh save).
	useEffect(() => {
		if (draft === null && saved) setDraft(draftFromRule(saved));
	}, [draft, saved]);

	const createRule = useCreateTransactionRule(budgetId);
	const updateRule = useUpdateTransactionRule(budgetId);
	/** A Prev/Next step waiting for the member to discard unsaved edits. */
	const [pendingStep, setPendingStep] = useState<number | null>(null);
	const position = saved ? index : 0;
	const issues = useMemo(() => (draft ? ruleDraftIssues(draft) : []), [draft]);
	const savedHasIssues = useMemo(
		() => (saved ? ruleDraftIssues(draftFromRule(saved)).length > 0 : false),
		[saved],
	);
	const previewInput = useDebounced<PreviewTransactionRuleInput | null>(
		useMemo(
			() =>
				draft && issues.length === 0
					? { ruleId: saved ? saved.id : null, rule: draft, position }
					: null,
			[draft, issues, saved, position],
		),
		PREVIEW_DEBOUNCE_MS,
	);
	const preview = useTransactionRulePreview(budgetId, previewInput);

	if (!draft) {
		return (
			<SheetHeader className="border-b px-5 py-3.5">
				<SheetTitle>Edit Transaction Rule</SheetTitle>
				<SheetDescription>
					{ruleId && rules.length > 0
						? "This rule no longer exists."
						: "Loading rule…"}
				</SheetDescription>
			</SheetHeader>
		);
	}

	const dirty = saved
		? JSON.stringify(draftFromRule(saved)) !== JSON.stringify(draft)
		: true;
	const update = (next: Partial<TransactionRuleDraft>) =>
		setDraft({ ...draft, ...next });
	const goTo = (offset: number) => {
		if (!saved || rules.length === 0) return;
		const next = rules[(index + offset + rules.length) % rules.length];
		onTargetChange({ ruleId: next.id });
	};
	const step = (offset: number) => {
		if (dirty && !readOnly) setPendingStep(offset);
		else goTo(offset);
	};
	const saving = createRule.isPending || updateRule.isPending;
	const error = createRule.error ?? updateRule.error;

	function save() {
		if (!draft || issues.length > 0) return;
		if (saved) {
			updateRule.mutate({ ruleId: saved.id, ...draft });
		} else {
			createRule.mutate(
				{ ...draft, position: 0 },
				{ onSuccess: (rule) => onTargetChange({ ruleId: rule.id }) },
			);
		}
	}

	function duplicate() {
		if (!saved || issues.length > 0 || savedHasIssues) return;
		createRule.mutate(
			{
				...draftFromRule(saved),
				name: `${saved.name} (Copy)`.slice(0, TRANSACTION_RULE_NAME_MAX_LENGTH),
				position: index + 1,
			},
			{ onSuccess: (rule) => onTargetChange({ ruleId: rule.id }) },
		);
	}

	const context: RuleEditorContext = {
		ruleId: saved?.id ?? null,
		draft,
		position,
		preview: preview.data,
		dirty,
		readOnly,
	};

	return (
		<>
			<SheetHeader className="sticky top-0 z-10 border-b bg-background px-5 py-3.5">
				<div className="flex flex-wrap items-center gap-2 pr-8">
					<SheetTitle className="sr-only">
						{saved ? "Edit Transaction Rule" : "New Transaction Rule"}
					</SheetTitle>
					<div className="inline-flex items-center rounded-md border bg-muted/40 p-0.5">
						{saved && (
							<Button
								type="button"
								size="icon-sm"
								variant="ghost"
								className="size-6"
								aria-label="Previous rule"
								onClick={() => step(-1)}
							>
								<ChevronLeft aria-hidden="true" className="size-3.5" />
							</Button>
						)}
						<output
							aria-label="Rule position"
							className="px-1.5 font-mono text-[11px] font-semibold"
						>
							{saved ? `#${index + 1} / ${rules.length}` : "New · #1"}
						</output>
						{saved && (
							<Button
								type="button"
								size="icon-sm"
								variant="ghost"
								className="size-6"
								aria-label="Next rule"
								onClick={() => step(1)}
							>
								<ChevronRight aria-hidden="true" className="size-3.5" />
							</Button>
						)}
					</div>
					<Input
						aria-label="Rule name"
						placeholder="Rule name"
						value={draft.name}
						readOnly={readOnly}
						maxLength={TRANSACTION_RULE_NAME_MAX_LENGTH}
						onChange={(event) => update({ name: event.target.value })}
						className="h-8 max-w-md min-w-40 flex-1 text-sm font-semibold"
					/>
					<label className="flex items-center gap-1.5 text-xs font-medium text-amber-800 dark:text-amber-300">
						<input
							type="checkbox"
							checked={draft.stopProcessing}
							disabled={readOnly}
							onChange={(event) =>
								update({ stopProcessing: event.target.checked })
							}
							className="size-3.5 accent-amber-600"
						/>
						<OctagonX aria-hidden="true" className="size-3.5" />
						Stop further rules
					</label>
					{saved && !readOnly && (
						<Button
							type="button"
							size="sm"
							variant="ghost"
							className="h-7 gap-1 text-xs"
							disabled={saving || issues.length > 0 || savedHasIssues}
							onClick={duplicate}
						>
							<Copy aria-hidden="true" className="size-3.5" />
							Duplicate
						</Button>
					)}
				</div>
				<SheetDescription className="text-xs">
					{readOnly
						? "Viewers have read-only access to rules."
						: "Changes preview live against existing transactions at this rule's place in the cascade."}
				</SheetDescription>
				{saved?.hasWarning && (
					<output
						aria-label="Rule warning"
						className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
					>
						<AlertTriangle
							aria-hidden="true"
							className="mt-0.5 size-3.5 shrink-0"
						/>
						<span>
							{saved.warningMessage ??
								"This rule needs attention before it can run."}
						</span>
					</output>
				)}
				{pendingStep !== null && (
					<div
						role="alertdialog"
						aria-labelledby="rule-editor-discard-title"
						aria-describedby="rule-editor-discard-description"
						className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs dark:bg-amber-950/40"
					>
						<p id="rule-editor-discard-title" className="font-semibold">
							Discard unsaved changes?
						</p>
						<p
							id="rule-editor-discard-description"
							className="text-muted-foreground"
						>
							Moving to another rule drops this rule's edits.
						</p>
						<div className="ml-auto flex gap-2">
							<Button
								type="button"
								size="sm"
								variant="outline"
								className="h-7 text-xs"
								onClick={() => setPendingStep(null)}
							>
								Keep editing
							</Button>
							<Button
								type="button"
								size="sm"
								variant="destructive"
								className="h-7 text-xs"
								onClick={() => goTo(pendingStep)}
							>
								Discard changes
							</Button>
						</div>
					</div>
				)}
			</SheetHeader>

			<div className="grid min-h-0 flex-1 grid-cols-1 divide-y overflow-y-auto lg:grid-cols-[minmax(0,58fr)_minmax(0,42fr)] lg:divide-x lg:divide-y-0 lg:overflow-hidden">
				<div className="space-y-5 p-5 lg:overflow-y-auto">
					<RuleConditionsEditor
						conditions={draft.conditions}
						names={names}
						readOnly={readOnly}
						onChange={(conditions) => update({ conditions })}
					/>
					<div className="border-t pt-4">
						<RuleActionsEditor
							actions={draft.actions}
							conditions={draft.conditions}
							names={names}
							readOnly={readOnly}
							onChange={(actions) => update({ actions })}
						/>
					</div>
				</div>
				<div className="bg-muted/15 p-5 lg:overflow-y-auto">
					<RulePreviewCards
						preview={preview.data}
						issues={issues}
						names={names}
						isFetching={preview.isFetching}
						isError={preview.isError}
						renderCardActions={renderPreviewCardActions}
					/>
				</div>
			</div>

			<SheetFooter className="mt-0 flex-row flex-wrap items-center gap-2 border-t px-5 py-3">
				{renderFooterActions?.(context)}
				<div className="ml-auto flex items-center gap-2">
					{!readOnly && issues.length > 0 && (
						<p className="text-xs text-muted-foreground">{issues.join(" ")}</p>
					)}
					{error && (
						<p role="alert" className="text-xs text-destructive">
							{error.message}
						</p>
					)}
					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={() => onTargetChange(null)}
					>
						Done
					</Button>
					{!readOnly && (
						<Button
							type="button"
							size="sm"
							disabled={saving || issues.length > 0 || !dirty}
							onClick={save}
						>
							{saving ? "Saving…" : "Save Rule"}
						</Button>
					)}
				</div>
			</SheetFooter>
		</>
	);
}
