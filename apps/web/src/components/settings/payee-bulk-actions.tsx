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
import { isUnusedPayee, type PayeeListItem } from "@/lib/contracts/ledger";
import { useBulkPayeeAction } from "@/lib/hooks/use-payees";
import { formatCount, quotePayeeNames } from "./payee-uses";

/**
 * The toolbar's Select Unused, Hide and Delete actions. Select Unused replaces
 * the selection with every unused Payee in `payees` (the whole budget, not
 * only the rows the search or Hidden filter shows).
 */
export function PayeeBulkActions({
	budgetId,
	payees,
	checked,
	readOnly,
	onSelect,
	onDone,
}: {
	budgetId: string;
	payees: PayeeListItem[];
	checked: PayeeListItem[];
	/** Viewers get no bulk actions; nothing renders. */
	readOnly: boolean;
	onSelect: (payeeIds: string[]) => void;
	onDone: () => void;
}) {
	const hide = useBulkPayeeAction(budgetId);
	const [confirmingDelete, setConfirmingDelete] = useState(false);
	if (readOnly) return null;
	const payeeIds = checked.map(({ id }) => id);
	return (
		<>
			<Button
				type="button"
				size="sm"
				variant="outline"
				onClick={() =>
					onSelect(payees.filter(isUnusedPayee).map(({ id }) => id))
				}
			>
				Select Unused
			</Button>
			<Button
				type="button"
				size="sm"
				variant="outline"
				disabled={checked.length === 0 || hide.isPending}
				onClick={() =>
					hide.mutate({ action: "hide", payeeIds }, { onSuccess: onDone })
				}
			>
				Hide
			</Button>
			<Button
				type="button"
				size="sm"
				variant="destructive"
				disabled={checked.length === 0}
				onClick={() => setConfirmingDelete(true)}
			>
				Delete
			</Button>
			{hide.error && (
				<span role="alert" className="text-sm text-destructive">
					{hide.error.message}
				</span>
			)}
			<Dialog open={confirmingDelete} onOpenChange={setConfirmingDelete}>
				{confirmingDelete && (
					<DeletePayeesDialogContent
						budgetId={budgetId}
						payees={checked}
						onDeleted={() => {
							setConfirmingDelete(false);
							onDone();
						}}
					/>
				)}
			</Dialog>
		</>
	);
}

function DeletePayeesDialogContent({
	budgetId,
	payees,
	onDeleted,
}: {
	budgetId: string;
	payees: PayeeListItem[];
	onDeleted: () => void;
}) {
	const remove = useBulkPayeeAction(budgetId);
	const kept = payees.filter((payee) => !isUnusedPayee(payee));
	return (
		<DialogContent>
			<DialogHeader>
				<DialogTitle>
					Delete {formatCount(payees.length, "payee", "payees")}
				</DialogTitle>
				<DialogDescription>
					{quotePayeeNames(payees)} will be permanently deleted.
				</DialogDescription>
			</DialogHeader>
			{kept.length > 0 && (
				<p role="alert" className="text-destructive">
					Only unused payees can be deleted, and system payees never can. Clear{" "}
					{quotePayeeNames(kept)} from the selection, or merge or hide them
					instead.
				</p>
			)}
			{remove.error && (
				<p role="alert" className="text-destructive">
					{remove.error.message}
				</p>
			)}
			<DialogFooter showCloseButton>
				<Button
					type="button"
					variant="destructive"
					disabled={kept.length > 0 || remove.isPending}
					onClick={() =>
						remove.mutate(
							{ action: "delete", payeeIds: payees.map(({ id }) => id) },
							{ onSuccess: onDeleted },
						)
					}
				>
					Delete payees
				</Button>
			</DialogFooter>
		</DialogContent>
	);
}
