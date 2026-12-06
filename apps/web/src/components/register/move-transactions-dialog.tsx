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
import type { AccountSummary, TransactionDto } from "@/lib/contracts/ledger";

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
	onConfirm: (accountId: string, confirmedReconciledIds: string[]) => void;
}) {
	const [accountId, setAccountId] = useState<string | null>(null);
	const [acknowledgement, setAcknowledgement] = useState<string | null>(null);
	const confirmationId = useId();
	if (readOnly) return null;
	const destination = destinations.find((account) => account.id === accountId);
	const reconciledIds = transactions
		.filter((tx) => tx.reconciled)
		.map((tx) => tx.id);
	const confirmationKey = JSON.stringify([
		accountId,
		[...reconciledIds].sort(),
	]);
	const confirmed = acknowledgement === confirmationKey;
	const canMove =
		!pending && destination && (!reconciledIds.length || confirmed);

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
						setAccountId(value);
						setAcknowledgement(null);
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
				{reconciledIds.length > 0 && (
					<div className="flex items-start gap-2">
						<input
							type="checkbox"
							className="mt-0.5 accent-primary"
							id={confirmationId}
							checked={confirmed}
							onChange={(event) =>
								setAcknowledgement(
									event.target.checked ? confirmationKey : null,
								)
							}
							disabled={pending || !destination}
						/>
						<Label htmlFor={confirmationId} className="leading-normal">
							Move reconciled transactions and clear their reconciled status in
							the destination account.
						</Label>
					</div>
				)}
				{error && (
					<p role="alert" className="text-sm text-destructive">
						{error}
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
							if (canMove) onConfirm(destination.id, reconciledIds);
						}}
					>
						{pending ? "Moving..." : "Move Transactions"}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
