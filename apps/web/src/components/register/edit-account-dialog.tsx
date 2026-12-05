import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	ACCOUNT_TYPE_LABELS,
	isTrackingAccountType,
	TRACKING_ACCOUNT_TYPES,
	type TrackingAccountType,
} from "@/lib/contracts/common";
import type { AccountSummary } from "@/lib/contracts/ledger";
import { useUpdateAccount } from "@/lib/hooks/use-accounts";

interface EditAccountDialogProps {
	budgetId: string;
	account: AccountSummary;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

export function EditAccountDialog({
	budgetId,
	account,
	open,
	onOpenChange,
}: EditAccountDialogProps) {
	const isTracking = isTrackingAccountType(account.type);
	const [name, setName] = useState(account.name);
	const [subtype, setSubtype] = useState<TrackingAccountType>(
		isTrackingAccountType(account.type) ? account.type : "other_asset",
	);
	const [notes, setNotes] = useState(account.notes ?? "");
	const [error, setError] = useState<string | null>(null);
	const updateAccount = useUpdateAccount(budgetId);

	useEffect(() => {
		if (open) {
			setName(account.name);
			if (isTrackingAccountType(account.type)) {
				setSubtype(account.type);
			}
			setNotes(account.notes ?? "");
			setError(null);
		}
	}, [open, account.name, account.type, account.notes]);

	function handleSave(e: React.FormEvent) {
		e.preventDefault();
		const trimmed = name.trim();
		if (!trimmed) {
			setError("Account name cannot be empty.");
			return;
		}
		setError(null);
		const normalizedNotes = notes.trim() || null;
		updateAccount.mutate(
			{
				accountId: account.id,
				name: trimmed,
				...(isTracking && subtype !== account.type ? { type: subtype } : {}),
				notes: normalizedNotes,
			},
			{
				onSuccess: () => onOpenChange(false),
				onError: (err) =>
					setError(
						err instanceof Error ? err.message : "Failed to update account",
					),
			},
		);
	}

	function handleToggleClosed() {
		setError(null);
		updateAccount.mutate(
			{ accountId: account.id, closed: !account.closed },
			{
				onSuccess: () => onOpenChange(false),
				onError: (err) =>
					setError(
						err instanceof Error
							? err.message
							: "Failed to update account status",
					),
			},
		);
	}

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
				<DialogHeader>
					<DialogTitle>Edit Account</DialogTitle>
					<DialogDescription>
						Update account details, notes, or open/closed status.
					</DialogDescription>
				</DialogHeader>

				{error && (
					<Alert variant="destructive">
						<AlertDescription>{error}</AlertDescription>
					</Alert>
				)}

				<form onSubmit={handleSave} className="space-y-4">
					<div className="space-y-1.5">
						<Label htmlFor="edit-account-name">Account Name</Label>
						<Input
							id="edit-account-name"
							value={name}
							onChange={(e) => setName(e.target.value)}
							placeholder="Checking"
							required
						/>
					</div>

					{isTracking && (
						<div className="space-y-1.5">
							<Label htmlFor="edit-account-subtype">
								Tracking Account Subtype
							</Label>
							<Select
								value={subtype}
								onValueChange={(value) => value && setSubtype(value)}
								items={ACCOUNT_TYPE_LABELS}
							>
								<SelectTrigger id="edit-account-subtype" className="w-full">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{TRACKING_ACCOUNT_TYPES.map((value) => (
										<SelectItem key={value} value={value}>
											{ACCOUNT_TYPE_LABELS[value]}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
					)}

					<div className="space-y-1.5">
						<Label htmlFor="edit-account-notes">Account Notes</Label>
						<textarea
							id="edit-account-notes"
							value={notes}
							onChange={(e) => setNotes(e.target.value)}
							rows={3}
							placeholder="Optional notes (e.g., property address, VIN, appraisal details)"
							className="w-full resize-y rounded-lg border border-input bg-background px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
						/>
					</div>

					<div className="flex items-center justify-between rounded-lg border p-3">
						<div className="space-y-0.5">
							<p className="text-sm font-medium">
								{account.closed ? "Reopen Account" : "Close Account"}
							</p>
							<p className="text-xs text-muted-foreground">
								{account.closed
									? "Reopening lets you add and edit transactions again."
									: "Closed accounts keep history read-only and stop new postings."}
							</p>
						</div>
						<Button
							type="button"
							variant={account.closed ? "outline" : "destructive"}
							size="sm"
							disabled={updateAccount.isPending}
							onClick={handleToggleClosed}
						>
							{account.closed ? "Reopen" : "Close Account"}
						</Button>
					</div>

					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => onOpenChange(false)}
						>
							Cancel
						</Button>
						<Button
							type="submit"
							disabled={updateAccount.isPending || !name.trim()}
						>
							{updateAccount.isPending ? "Saving..." : "Save Changes"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
