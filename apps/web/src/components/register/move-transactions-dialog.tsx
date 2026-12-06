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
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type {
	AccountSummary,
	ConfirmedReconciledMove,
	MoveTransactionsInput,
	TransactionDto,
} from "@/lib/contracts/ledger";

export function MoveTransactionsDialog({
	transactions,
	destinations,
	readOnly,
	pending,
	error,
	onCancel,
	onConfirm,
}: {
	transactions: TransactionDto[];
	destinations: AccountSummary[];
	readOnly: boolean;
	pending: boolean;
	error: string | null;
	onCancel: () => void;
	onConfirm: (input: MoveTransactionsInput) => void;
}) {
	const [destinationAccountId, setDestinationAccountId] = useState<
		string | null
	>(null);
	const [acknowledged, setAcknowledged] = useState<ConfirmedReconciledMove[]>(
		[],
	);
	const confirmationId = useId();
	if (readOnly) return null;
	const destination = destinations.find(
		(account) => account.id === destinationAccountId,
	);
	const reconciledRows = transactions.filter((tx) => tx.reconciled);
	const confirmations = reconciledRows
		.flatMap((row): ConfirmedReconciledMove[] =>
			row.reconciliationVersion === undefined
				? []
				: [
						{
							transactionId: row.id,
							sourceAccountId: row.accountId,
							version: row.reconciliationVersion,
						},
					],
		)
		.sort((a, b) => a.transactionId.localeCompare(b.transactionId));
	const canConfirm = confirmations.length === reconciledRows.length;
	const confirmed =
		canConfirm &&
		acknowledged.length === confirmations.length &&
		confirmations.every(
			(row, index) =>
				row.transactionId === acknowledged[index].transactionId &&
				row.sourceAccountId === acknowledged[index].sourceAccountId &&
				row.version === acknowledged[index].version,
		);
	const canMove = !pending && destination && confirmed;

	return (
		<Dialog open onOpenChange={(open) => !open && !pending && onCancel()}>
			<DialogContent showCloseButton={!pending}>
				<DialogHeader>
					<DialogTitle>Move to Account</DialogTitle>
					<DialogDescription>
						Move {transactions.length} selected{" "}
						{transactions.length === 1 ? "transaction" : "transactions"}{" "}
						together. If any transaction cannot be moved, none will move.
					</DialogDescription>
				</DialogHeader>
				<Select
					value={destination?.id ?? null}
					onValueChange={(value) => {
						setDestinationAccountId(value);
						setAcknowledged([]);
					}}
					disabled={pending}
				>
					<SelectTrigger className="w-full" aria-label="Destination account">
						<SelectValue>
							{destination?.name ?? "Choose a destination account"}
						</SelectValue>
					</SelectTrigger>
					<SelectContent>
						{destinations.map((account) => (
							<SelectItem key={account.id} value={account.id}>
								{account.name}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				{reconciledRows.length > 0 && (
					<div className="flex items-start gap-2">
						<input
							type="checkbox"
							className="mt-0.5 accent-primary"
							id={confirmationId}
							checked={confirmed}
							onChange={(event) =>
								setAcknowledged(event.target.checked ? confirmations : [])
							}
							disabled={pending || !destination || !canConfirm}
						/>
						<Label htmlFor={confirmationId} className="leading-normal">
							Move reconciled transactions and clear their reconciled status in
							the destination account.
						</Label>
					</div>
				)}
				{(error || !canConfirm) && (
					<p role="alert" className="text-sm text-destructive">
						{error ??
							"Refresh the Register before moving reconciled transactions."}
					</p>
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
						disabled={!canMove}
						onClick={() => {
							if (canMove)
								onConfirm({
									destinationAccountId: destination.id,
									confirmedReconciledMoves: confirmations,
								});
						}}
					>
						{pending ? "Moving..." : "Move Transactions"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
