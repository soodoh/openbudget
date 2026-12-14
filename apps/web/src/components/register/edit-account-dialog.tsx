import { useEffect, useState } from "react";
import { MemberAttributionSelect } from "@/components/member-attribution-controls";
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
import type { MemberAvatarDto } from "@/lib/contracts/budget";
import {
	ACCOUNT_TYPE_LABELS,
	INVESTMENT_ACCOUNT_TYPES,
	type InvestmentAccountType,
	isInvestmentAccountType,
	isOffBudgetOnlyAccountType,
	isTrackingAccountType,
	offBudgetSubtypeFieldLabel,
	TRACKING_ACCOUNT_TYPES,
	type TrackingAccountType,
} from "@/lib/contracts/common";
import type { AccountSummary } from "@/lib/contracts/ledger";
import { useUpdateAccount } from "@/lib/hooks/use-accounts";
import { AccountNotesField } from "./account-notes-field";

interface EditAccountDialogProps {
	budgetId: string;
	account: AccountSummary;
	/** The Budget's members, when Member Attribution chrome is on. */
	attributionMembers?: readonly MemberAvatarDto[];
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

export function EditAccountDialog({
	budgetId,
	account,
	attributionMembers,
	open,
	onOpenChange,
}: EditAccountDialogProps) {
	const isTracking = isTrackingAccountType(account.type);
	const isInvestment = isInvestmentAccountType(account.type);
	const [name, setName] = useState(account.name);
	const [subtype, setSubtype] = useState<
		TrackingAccountType | InvestmentAccountType
	>(isOffBudgetOnlyAccountType(account.type) ? account.type : "other_asset");
	const [notes, setNotes] = useState(account.notes ?? "");
	const [attributedUserId, setAttributedUserId] = useState<string | null>(
		account.attributedUserId ?? null,
	);
	const [applyToExisting, setApplyToExisting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const updateAccount = useUpdateAccount(budgetId);

	const attributionChanged =
		attributionMembers !== undefined &&
		attributedUserId !== (account.attributedUserId ?? null);

	useEffect(() => {
		if (open) {
			setName(account.name);
			if (isOffBudgetOnlyAccountType(account.type)) {
				setSubtype(account.type);
			}
			setNotes(account.notes ?? "");
			setAttributedUserId(account.attributedUserId ?? null);
			setApplyToExisting(false);
			setError(null);
		}
	}, [
		open,
		account.name,
		account.type,
		account.notes,
		account.attributedUserId,
	]);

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
				...(attributionChanged
					? {
							attributedUserId,
							...(applyToExisting ? { applyAttributionToExisting: true } : {}),
						}
					: {}),
				...((isTracking || isInvestment) && subtype !== account.type
					? { type: subtype }
					: {}),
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

	const subtypeOptions = isInvestment
		? INVESTMENT_ACCOUNT_TYPES
		: TRACKING_ACCOUNT_TYPES;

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

					{attributionMembers && (
						<div className="space-y-1.5">
							<Label htmlFor="edit-account-attribution">
								Member Attribution
							</Label>
							<MemberAttributionSelect
								id="edit-account-attribution"
								className="w-full"
								members={attributionMembers}
								value={attributedUserId}
								onChange={(next) => {
									const normalized = next ?? null;
									setAttributedUserId(normalized);
									if (normalized === (account.attributedUserId ?? null)) {
										setApplyToExisting(false);
									}
								}}
							/>
							<Label className="flex items-center gap-2 text-sm font-normal">
								<input
									type="checkbox"
									className="size-4 accent-primary"
									disabled={!attributionChanged}
									checked={attributionChanged && applyToExisting}
									onChange={(e) => setApplyToExisting(e.target.checked)}
								/>
								Also update existing transactions in this account
							</Label>
							<p className="text-xs text-muted-foreground">
								New transactions follow this attribution. Existing ones keep
								theirs unless you check the box.
							</p>
						</div>
					)}

					{(isTracking || isInvestment) && (
						<div className="space-y-1.5">
							<Label htmlFor="edit-account-subtype">
								{offBudgetSubtypeFieldLabel(account.type)}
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
									{subtypeOptions.map((value) => (
										<SelectItem key={value} value={value}>
											{ACCOUNT_TYPE_LABELS[value]}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
					)}

					<AccountNotesField
						id="edit-account-notes"
						value={notes}
						onChange={setNotes}
						rows={3}
					/>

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
