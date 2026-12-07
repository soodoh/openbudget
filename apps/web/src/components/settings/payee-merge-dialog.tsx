import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import type { PayeeListItem, PayeeSummary } from "@/lib/contracts/ledger";
import { useMergePayees } from "@/lib/hooks/use-payees";
import {
	defaultMergeSurvivor,
	PayeeSurvivorPicker,
} from "./payee-survivor-picker";
import { formatPayeeUses, quotePayeeNames } from "./payee-uses";

/**
 * The toolbar's Merge action: enabled for two or more selected Payees, it opens
 * a dialog to choose the survivor and merges the rest into it. Renders nothing
 * for Viewers.
 */
export function MergePayeesButton({
	budgetId,
	payees,
	readOnly,
	onMerged,
}: {
	budgetId: string;
	payees: PayeeListItem[];
	readOnly: boolean;
	onMerged: (survivor: PayeeSummary) => void;
}) {
	const [open, setOpen] = useState(false);
	if (readOnly) return null;
	return (
		<>
			<Button
				type="button"
				size="sm"
				variant="outline"
				disabled={payees.length < 2}
				onClick={() => setOpen(true)}
			>
				Merge
			</Button>
			<Dialog open={open} onOpenChange={setOpen}>
				{open && (
					<MergePayeesDialogContent
						budgetId={budgetId}
						payees={payees}
						onMerged={(survivor) => {
							setOpen(false);
							onMerged(survivor);
						}}
					/>
				)}
			</Dialog>
		</>
	);
}

function MergePayeesDialogContent({
	budgetId,
	payees,
	onMerged,
}: {
	budgetId: string;
	payees: PayeeListItem[];
	onMerged: (survivor: PayeeSummary) => void;
}) {
	const mergePayees = useMergePayees(budgetId);
	const [survivorId, setSurvivorId] = useState(
		() => defaultMergeSurvivor(payees)?.id ?? null,
	);
	const [createRenameRule, setCreateRenameRule] = useState(false);
	const survivor = payees.find(({ id }) => id === survivorId);
	const sources = payees.filter(({ id }) => id !== survivorId);
	const hasSystem = payees.some(({ isSystem }) => isSystem);
	const blocked = payees.filter(({ isSystem }) => isSystem).length > 1;
	const movedUses = sources.reduce(
		(sum, { references }) => sum + references.total,
		0,
	);

	function handleMerge() {
		if (!survivor) return;
		mergePayees.mutate(
			{
				survivorId: survivor.id,
				sourceIds: sources.map(({ id }) => id),
				createRenameRule,
			},
			{ onSuccess: onMerged },
		);
	}

	return (
		<DialogContent>
			<DialogHeader>
				<DialogTitle>Merge {payees.length} payees</DialogTitle>
				<DialogDescription>
					Choose the payee to keep. It keeps its name, hide and
					auto-categorization settings.
				</DialogDescription>
			</DialogHeader>
			<fieldset className="space-y-1" disabled={mergePayees.isPending}>
				<legend className="sr-only">Payee to keep</legend>
				<PayeeSurvivorPicker
					payees={payees}
					survivorId={survivorId}
					onSurvivorChange={setSurvivorId}
				/>
			</fieldset>
			{blocked ? (
				<p role="alert" className="text-destructive">
					System payees can't be merged into another payee. Select at most one
					system payee.
				</p>
			) : (
				survivor && (
					<p className="text-muted-foreground">
						{sources.length === 1
							? `${quotePayeeNames(sources)} will be deleted and its ${formatPayeeUses(movedUses)} moved to "${survivor.name}".`
							: `${quotePayeeNames(sources)} will be deleted and their ${formatPayeeUses(movedUses)} moved to "${survivor.name}".`}
						{hasSystem && " System payees can only be kept, not merged away."}
					</p>
				)
			)}
			{!blocked && survivor && (
				<CreateRenameRuleCheckbox
					checked={createRenameRule}
					disabled={mergePayees.isPending}
					onCheckedChange={setCreateRenameRule}
					sources={sources}
					survivorName={survivor.name}
				/>
			)}
			{mergePayees.error && (
				<p role="alert" className="text-destructive">
					{mergePayees.error.message}
				</p>
			)}
			<DialogFooter showCloseButton>
				<Button
					type="button"
					onClick={handleMerge}
					disabled={blocked || !survivor || mergePayees.isPending}
				>
					Merge payees
				</Button>
			</DialogFooter>
		</DialogContent>
	);
}

/**
 * The merge option that adds a rule renaming future imports of the merged-away
 * Payees to the survivor.
 */
export function CreateRenameRuleCheckbox({
	checked,
	disabled,
	onCheckedChange,
	sources,
	survivorName,
}: {
	checked: boolean;
	disabled: boolean;
	onCheckedChange: (checked: boolean) => void;
	sources: Pick<PayeeListItem, "name">[];
	survivorName: string;
}) {
	return (
		<div className="space-y-1">
			<Label className="flex items-center gap-2">
				<input
					type="checkbox"
					className="size-4 accent-primary"
					checked={checked}
					disabled={disabled}
					onChange={(event) => onCheckedChange(event.target.checked)}
				/>
				Create Rename Payee rule
			</Label>
			<p className="text-sm text-muted-foreground">
				{`Future imports of ${quotePayeeNames(sources)} will be renamed to "${survivorName}".`}
			</p>
		</div>
	);
}
