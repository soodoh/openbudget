import { useId, useState } from "react";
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
import type { PayeeListItem, PayeeSummary } from "@/lib/contracts/ledger";
import { useMergePayees } from "@/lib/hooks/use-payees";
import { formatPayeeUses } from "./payee-uses";

/**
 * The toolbar's Merge action: enabled for two or more selected Payees, it opens
 * a dialog to choose the survivor and merges the rest into it.
 */
export function MergePayeesButton({
	budgetId,
	payees,
	onMerged,
}: {
	budgetId: string;
	payees: PayeeListItem[];
	onMerged: (survivor: PayeeSummary) => void;
}) {
	const [open, setOpen] = useState(false);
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

/**
 * System Payees can't be merge sources, so a selected one must survive. Else
 * the most-used Payee is suggested.
 */
export function defaultMergeSurvivor(
	payees: PayeeListItem[],
): PayeeListItem | undefined {
	const system = payees.filter(({ isSystem }) => isSystem);
	if (system.length > 0) return system.length === 1 ? system[0] : undefined;
	return payees.reduce<PayeeListItem | undefined>(
		(best, payee) =>
			!best || payee.references.total > best.references.total ? payee : best,
		undefined,
	);
}

function quoteNames(payees: PayeeListItem[]): string {
	return payees.map(({ name }) => `"${name}"`).join(", ");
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
	const groupName = useId();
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
			{ survivorId: survivor.id, sourceIds: sources.map(({ id }) => id) },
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
				{payees.map((payee) => (
					<label
						key={payee.id}
						className="flex items-center gap-2 rounded-md px-2 py-1.5 has-[:disabled]:opacity-60"
					>
						<input
							type="radio"
							name={groupName}
							value={payee.id}
							checked={payee.id === survivorId}
							disabled={hasSystem && !payee.isSystem}
							onChange={() => setSurvivorId(payee.id)}
						/>
						<span className="min-w-0 flex-1 truncate font-medium">
							{payee.name}
						</span>
						{payee.isSystem && <Badge variant="secondary">System</Badge>}
						<span className="shrink-0 text-muted-foreground">
							{formatPayeeUses(payee.references.total)}
						</span>
					</label>
				))}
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
							? `${quoteNames(sources)} will be deleted and its ${formatPayeeUses(movedUses)} moved to "${survivor.name}".`
							: `${quoteNames(sources)} will be deleted and their ${formatPayeeUses(movedUses)} moved to "${survivor.name}".`}
						{hasSystem && " System payees can only be kept, not merged away."}
					</p>
				)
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
