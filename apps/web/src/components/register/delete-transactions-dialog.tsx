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
	ConfirmedSplitRemoval,
	TransactionDto,
} from "@/lib/contracts/ledger";
import { useFormatAmount } from "@/lib/hide-amounts";
import { SplitTransferParentLink } from "./split-transfer-parent-link";

export function DeleteTransactionsDialog({
	budgetId,
	currency,
	transactions,
	readOnly,
	pending,
	onCancel,
	onConfirm,
}: {
	budgetId: string;
	currency: string;
	transactions: TransactionDto[];
	readOnly: boolean;
	pending: boolean;
	onCancel: () => void;
	onConfirm: (confirmed: ConfirmedSplitRemoval[]) => void;
}) {
	const formatAmount = useFormatAmount();
	if (readOnly) return null;
	const selectedIds = new Set(transactions.map(({ id }) => id));
	const affected = transactions.flatMap((tx) => {
		const parent = tx.splitTransferParent;
		return parent && !selectedIds.has(parent.id) ? [{ tx, parent }] : [];
	});
	const removedByParent = new Map<string, number>();
	for (const { parent } of affected) {
		removedByParent.set(parent.id, (removedByParent.get(parent.id) ?? 0) + 1);
	}
	const impacts = affected.map(({ tx, parent }) => ({
		tx,
		parent,
		confirmation: {
			splitId: parent.splitId,
			amount: -tx.amount,
			deletesParent: removedByParent.get(parent.id) === parent.splitCount,
			parentAccountId: parent.accountId,
			parentDate: parent.date,
		},
	}));

	return (
		<Dialog open onOpenChange={(open) => !open && !pending && onCancel()}>
			<DialogContent showCloseButton={!pending}>
				<DialogHeader>
					<DialogTitle>
						Delete {transactions.length} transaction
						{transactions.length === 1 ? "" : "s"}?
					</DialogTitle>
					<DialogDescription>
						This action cannot be undone.
						{impacts.length > 0
							? " Deleting linked transfers also changes their parent splits."
							: ""}
						{transactions.some((tx) => tx.reconciled)
							? " Reconciled transactions cannot be deleted. This selection will be rejected."
							: ""}
					</DialogDescription>
				</DialogHeader>
				{impacts.length > 0 && (
					<ul className="max-h-64 space-y-3 overflow-auto text-sm">
						{impacts.map(({ tx, parent, confirmation }) => (
							<li key={tx.id}>
								<p>
									Remove split line {parent.splitPosition}:{" "}
									{formatAmount(Math.abs(tx.amount), currency)}{" "}
									{tx.amount === 0
										? "transfer"
										: tx.amount > 0
											? "inflow"
											: "outflow"}{" "}
									in {tx.accountName}
									{parent.splitMemo ? ` (${parent.splitMemo})` : ""} from the
									parent split in {parent.accountName} on {parent.date}.
									{confirmation.deletesParent
										? " No lines will remain, so the parent will also be deleted."
										: " The parent amount will change to match the remaining lines."}
								</p>
								<SplitTransferParentLink budgetId={budgetId} parent={parent} />
							</li>
						))}
					</ul>
				)}
				<DialogFooter>
					<Button
						type="button"
						variant="outline"
						onClick={onCancel}
						disabled={pending}
					>
						Cancel
					</Button>
					<Button
						type="button"
						variant="destructive"
						disabled={pending}
						onClick={() =>
							onConfirm(impacts.map(({ confirmation }) => confirmation))
						}
					>
						{pending ? "Deleting..." : "Confirm Delete"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
