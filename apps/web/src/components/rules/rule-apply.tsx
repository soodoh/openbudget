import { Lock, ShieldAlert, Undo2, X } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import type {
	TransactionRuleApplyPreview,
	TransactionRuleApplyResult,
} from "@/lib/contracts/transaction-rules";
import {
	useApplyTransactionRules,
	useTransactionRuleApplyPreview,
	useUndoTransactionRuleApply,
} from "@/lib/hooks/use-transaction-rules";

/** What a retroactive apply runs: one saved rule, or every rule (Run All). */
export interface RuleApplyScope {
	/** `null` runs the full cascade. */
	ruleId: string | null;
	/** The rule's name; `null` for Run All. */
	name: string | null;
}

const transactions = (count: number) =>
	`${count} transaction${count === 1 ? "" : "s"}`;

/**
 * Retroactive apply for Settings > Rules: the confirmation dialog for `scope`
 * and, after an apply, an Undo banner. Render it once on the page; Owners and
 * Editors only.
 */
export function RuleApply({
	budgetId,
	scope,
	onScopeChange,
}: {
	budgetId: string;
	/** `null` closes the dialog. */
	scope: RuleApplyScope | null;
	onScopeChange: (scope: RuleApplyScope | null) => void;
}) {
	const [applied, setApplied] = useState<TransactionRuleApplyResult | null>(
		null,
	);

	return (
		<>
			{applied && (
				<RuleApplyUndoBanner
					key={applied.batchId}
					budgetId={budgetId}
					result={applied}
					onDismiss={() => setApplied(null)}
				/>
			)}
			<Dialog
				open={scope !== null}
				onOpenChange={(open) => {
					if (!open) onScopeChange(null);
				}}
			>
				{scope && (
					<RuleApplyDialogContent
						key={scope.ruleId ?? ""}
						budgetId={budgetId}
						scope={scope}
						onApplied={(result) => {
							setApplied(result);
							onScopeChange(null);
						}}
					/>
				)}
			</Dialog>
		</>
	);
}

function RuleApplyDialogContent({
	budgetId,
	scope,
	onApplied,
}: {
	budgetId: string;
	scope: RuleApplyScope;
	onApplied: (result: TransactionRuleApplyResult) => void;
}) {
	const preview = useTransactionRuleApplyPreview(budgetId, scope.ruleId);
	const apply = useApplyTransactionRules(budgetId);
	const [includeReconciled, setIncludeReconciled] = useState(false);
	const counts = preview.data;
	const willUpdate = counts
		? counts.willUpdate + (includeReconciled ? counts.reconciledMatched : 0)
		: 0;

	function submit(current: TransactionRuleApplyPreview) {
		apply.mutate(
			{
				ruleId: scope.ruleId,
				includeReconciled,
				previewVersion: current.previewVersion,
			},
			{
				onSuccess: onApplied,
				// A stale preview is rejected whole; show the new counts.
				onError: () => preview.refetch(),
			},
		);
	}

	return (
		<DialogContent>
			<DialogHeader>
				<DialogTitle>
					{scope.name ? `Apply "${scope.name}"` : "Run All Rules"}
				</DialogTitle>
				<DialogDescription>
					{scope.name
						? "Runs this rule on its own over existing transactions."
						: "Runs every enabled rule, top to bottom, over existing transactions."}{" "}
					Starting Balance and Reconciliation Adjustment rows are never changed.
				</DialogDescription>
			</DialogHeader>

			{preview.isError ? (
				<p role="alert" className="text-sm text-destructive">
					{preview.error.message}
				</p>
			) : (
				<dl className="grid grid-cols-3 gap-2 text-center">
					<ApplyCount label="Will update" value={counts && willUpdate} />
					<ApplyCount
						label="Reconciled matched"
						value={counts?.reconciledMatched}
						icon={<Lock aria-hidden="true" className="size-3" />}
					/>
					<ApplyCount
						label="Already-split guarded"
						value={counts?.alreadySplitGuarded}
						icon={<ShieldAlert aria-hidden="true" className="size-3" />}
					/>
				</dl>
			)}

			{counts && counts.reconciledMatched > 0 && (
				<label className="flex items-start gap-2 text-sm">
					<input
						type="checkbox"
						checked={includeReconciled}
						onChange={(event) => setIncludeReconciled(event.target.checked)}
						className="mt-0.5 size-4 shrink-0"
					/>
					<span>
						Also update reconciled transactions (
						{transactions(counts.reconciledMatched)})
					</span>
				</label>
			)}

			{apply.error && (
				<p role="alert" className="text-sm text-destructive">
					{apply.error.message}
				</p>
			)}

			<DialogFooter showCloseButton>
				<Button
					type="button"
					disabled={
						!counts || willUpdate === 0 || apply.isPending || preview.isFetching
					}
					onClick={() => counts && submit(counts)}
				>
					{apply.isPending
						? "Applying…"
						: `Apply to ${transactions(counts ? willUpdate : 0)}`}
				</Button>
			</DialogFooter>
		</DialogContent>
	);
}

function ApplyCount({
	label,
	value,
	icon,
}: {
	label: string;
	value: number | undefined;
	icon?: React.ReactNode;
}) {
	const id = useId();
	return (
		<div className="rounded-lg border bg-muted/30 px-2 py-2">
			<dt
				id={id}
				className="flex items-center justify-center gap-1 text-[11px] text-muted-foreground"
			>
				{icon}
				{label}
			</dt>
			<dd className="font-mono text-lg font-semibold tabular-nums">
				<output aria-labelledby={id}>{value ?? "…"}</output>
			</dd>
		</div>
	);
}

/** Shown after an apply until dismissed, with Undo while the batch lasts. */
function RuleApplyUndoBanner({
	budgetId,
	result,
	onDismiss,
}: {
	budgetId: string;
	result: TransactionRuleApplyResult;
	onDismiss: () => void;
}) {
	const undo = useUndoTransactionRuleApply(budgetId);
	const restored = undo.data?.restoredCount;
	const canUndo = result.batchId !== null && restored === undefined;

	return (
		<div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
			<p role="status" aria-label="Apply result" className="flex-1">
				{restored === undefined
					? `Updated ${transactions(result.updatedCount)}.`
					: `Restored ${transactions(restored)}.`}
			</p>
			{undo.error && (
				<p role="alert" className="w-full text-destructive sm:order-last">
					{undo.error.message}
				</p>
			)}
			{canUndo && (
				<Button
					type="button"
					size="sm"
					variant="outline"
					className="gap-1"
					disabled={undo.isPending}
					onClick={() => result.batchId && undo.mutate(result.batchId)}
				>
					<Undo2 aria-hidden="true" className="size-3.5" />
					Undo
				</Button>
			)}
			<Button
				type="button"
				size="icon-sm"
				variant="ghost"
				aria-label="Dismiss"
				onClick={onDismiss}
			>
				<X aria-hidden="true" className="size-3.5" />
			</Button>
		</div>
	);
}
