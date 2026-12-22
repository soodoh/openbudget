import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import type { BudgetMemberDto } from "@/lib/contracts/planning";
import { useLeaveBudget, useTransferOwnership } from "@/lib/hooks/use-members";

/**
 * Transfer Ownership: promote another member to Owner and step down to
 * Editor, or stay a co-Owner. One request, so the Budget always has an Owner.
 */
export function TransferOwnershipDialog({
	budgetId,
	members,
	signedInEmail,
}: {
	budgetId: string;
	members: readonly BudgetMemberDto[];
	signedInEmail: string;
}) {
	const candidates = members.filter((member) => member.email !== signedInEmail);
	const transfer = useTransferOwnership(budgetId);
	const [open, setOpen] = useState(false);
	const [targetUserId, setTargetUserId] = useState("");
	const [keepCoOwner, setKeepCoOwner] = useState(false);
	if (candidates.length === 0) return null;

	function submit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!targetUserId) return;
		transfer.mutate(
			{ targetUserId, keepCoOwner },
			{ onSuccess: () => setOpen(false) },
		);
	}

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				setOpen(next);
				if (next) {
					transfer.reset();
					setTargetUserId("");
					setKeepCoOwner(false);
				}
			}}
		>
			<DialogTrigger render={<Button variant="outline" />}>
				Transfer Ownership
			</DialogTrigger>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Transfer Ownership</DialogTitle>
					<DialogDescription>
						Make another member an Owner. You become an Editor unless you stay a
						co-Owner.
					</DialogDescription>
				</DialogHeader>
				<form className="space-y-4" onSubmit={submit}>
					<div className="space-y-1.5">
						<Label htmlFor="transfer-target">New Owner</Label>
						<select
							id="transfer-target"
							className="h-8 w-full rounded-lg border bg-background px-2 text-sm"
							value={targetUserId}
							onChange={(event) => setTargetUserId(event.target.value)}
							required
						>
							<option value="">Choose a member…</option>
							{candidates.map((member) => (
								<option key={member.userId} value={member.userId}>
									{member.name} ({member.email})
								</option>
							))}
						</select>
					</div>
					<Label className="flex items-center gap-2">
						<input
							type="checkbox"
							className="size-4 accent-primary"
							checked={keepCoOwner}
							onChange={(event) => setKeepCoOwner(event.target.checked)}
						/>
						Stay an Owner too
					</Label>
					{transfer.error && (
						<p role="alert" className="text-destructive">
							{transfer.error.message}
						</p>
					)}
					<DialogFooter showCloseButton>
						<Button
							type="submit"
							disabled={!targetUserId || transfer.isPending}
						>
							{transfer.isPending ? "Transferring…" : "Transfer ownership"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

/**
 * Leave Budget: any member can, except the sole Owner, who must transfer
 * ownership first.
 */
export function LeaveBudgetButton({
	budgetId,
	budgetName,
	isSoleOwner,
}: {
	budgetId: string;
	budgetName: string;
	isSoleOwner: boolean;
}) {
	const navigate = useNavigate();
	const leave = useLeaveBudget(budgetId, () =>
		navigate({ to: "/", replace: true }),
	);
	const [open, setOpen] = useState(false);

	return (
		<div className="space-y-1">
			<Dialog open={open} onOpenChange={setOpen}>
				<DialogTrigger
					render={<Button variant="destructive" disabled={isSoleOwner} />}
				>
					Leave Budget
				</DialogTrigger>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Leave {budgetName}?</DialogTitle>
						<DialogDescription>
							You lose access. Transactions assigned to you for review go back
							to Anyone, and accounts and transactions attributed to you become
							Shared.
						</DialogDescription>
					</DialogHeader>
					{leave.error && (
						<p role="alert" className="text-destructive">
							{leave.error.message}
						</p>
					)}
					<DialogFooter showCloseButton>
						<Button
							variant="destructive"
							disabled={leave.isPending}
							onClick={() => leave.mutate()}
						>
							{leave.isPending ? "Leaving…" : "Leave Budget"}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
			{isSoleOwner && (
				<p className="text-xs text-muted-foreground">
					You are the only Owner. Transfer ownership before leaving.
				</p>
			)}
		</div>
	);
}
