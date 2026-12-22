import { useEffect, useState } from "react";
import { CreditCardDebtTermsFields } from "@/components/loans/credit-card-debt-terms-fields";
import {
	formatAprBasisPointsInput,
	parseCreditCardDebtTermsInputs,
} from "@/components/loans/loan-form-utils";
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
	isLoanAccountType,
	isTrackingAccountType,
	LOAN_ACCOUNT_TYPES,
	type LoanAccountType,
	TRACKING_ACCOUNT_TYPES,
	type TrackingAccountType,
} from "@/lib/contracts/common";
import type { AccountSummary } from "@/lib/contracts/ledger";
import type { CreditCardDebtTerms } from "@/lib/contracts/loans";
import { formatMinorForInput } from "@/lib/currency";
import { useHideAmounts } from "@/lib/hide-amounts";
import { useUpdateAccount } from "@/lib/hooks/use-accounts";
import { AccountNotesField } from "./account-notes-field";

interface EditAccountDialogProps {
	budgetId: string;
	account: AccountSummary;
	currency?: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

export function EditAccountDialog({
	budgetId,
	account,
	currency = "USD",
	open,
	onOpenChange,
}: EditAccountDialogProps) {
	const hideAmounts = useHideAmounts();
	const isTracking = isTrackingAccountType(account.type);
	const isLoan = isLoanAccountType(account.type);
	const isOnBudgetCreditCard =
		account.type === "credit_card" && account.onBudget;

	const [name, setName] = useState(account.name);
	const [trackingSubtype, setTrackingSubtype] = useState<TrackingAccountType>(
		isTrackingAccountType(account.type) ? account.type : "other_asset",
	);
	const [loanSubtype, setLoanSubtype] = useState<LoanAccountType>(
		isLoanAccountType(account.type) ? account.type : "loan_personal",
	);
	const [notes, setNotes] = useState(account.notes ?? "");
	const [ccApr, setCcApr] = useState(() =>
		formatAprBasisPointsInput(account.aprBasisPoints),
	);
	const [ccMinPayment, setCcMinPayment] = useState(() =>
		account.minimumPayment !== null && account.minimumPayment !== undefined
			? formatMinorForInput(account.minimumPayment, currency)
			: "",
	);
	const [error, setError] = useState<string | null>(null);
	const updateAccount = useUpdateAccount(budgetId);

	useEffect(() => {
		if (open) {
			setName(account.name);
			if (isTrackingAccountType(account.type)) {
				setTrackingSubtype(account.type);
			}
			if (isLoanAccountType(account.type)) {
				setLoanSubtype(account.type);
			}
			setNotes(account.notes ?? "");
			setCcApr(formatAprBasisPointsInput(account.aprBasisPoints));
			setCcMinPayment(
				account.minimumPayment !== null && account.minimumPayment !== undefined
					? formatMinorForInput(account.minimumPayment, currency)
					: "",
			);
			setError(null);
		}
	}, [
		open,
		account.name,
		account.type,
		account.notes,
		account.aprBasisPoints,
		account.minimumPayment,
		currency,
	]);

	function handleSave(e: React.FormEvent) {
		e.preventDefault();
		const trimmed = name.trim();
		if (!trimmed) {
			setError("Account name cannot be empty.");
			return;
		}

		const ccPatch: CreditCardDebtTerms = {};
		if (isOnBudgetCreditCard && !hideAmounts) {
			const parsedCc = parseCreditCardDebtTermsInputs(
				ccApr,
				ccMinPayment,
				currency,
			);
			if (!parsedCc.ok) {
				setError(parsedCc.error);
				return;
			}
			if (parsedCc.aprBasisPoints !== (account.aprBasisPoints ?? null)) {
				ccPatch.aprBasisPoints = parsedCc.aprBasisPoints;
			}
			if (parsedCc.minimumPayment !== (account.minimumPayment ?? null)) {
				ccPatch.minimumPayment = parsedCc.minimumPayment;
			}
		}

		setError(null);
		const normalizedNotes = notes.trim() || null;
		updateAccount.mutate(
			{
				accountId: account.id,
				name: trimmed,
				...(isTracking && trackingSubtype !== account.type
					? { type: trackingSubtype }
					: {}),
				...(isLoan && loanSubtype !== account.type
					? { type: loanSubtype }
					: {}),
				notes: normalizedNotes,
				...ccPatch,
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
								value={trackingSubtype}
								onValueChange={(value) => value && setTrackingSubtype(value)}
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

					{isLoan && (
						<div className="space-y-1.5">
							<Label htmlFor="edit-account-loan-subtype">
								Loan Account Subtype
							</Label>
							<Select
								value={loanSubtype}
								onValueChange={(value) => value && setLoanSubtype(value)}
								items={ACCOUNT_TYPE_LABELS}
							>
								<SelectTrigger
									id="edit-account-loan-subtype"
									className="w-full"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{LOAN_ACCOUNT_TYPES.map((value) => (
										<SelectItem key={value} value={value}>
											{ACCOUNT_TYPE_LABELS[value]}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
					)}

					{isOnBudgetCreditCard && !hideAmounts && (
						<div className="space-y-3 rounded-lg border bg-muted/30 p-3">
							<p className="text-xs font-medium text-muted-foreground">
								Optional Debt Payoff Terms (for Loan Planner)
							</p>
							<CreditCardDebtTermsFields
								idPrefix="edit-account-cc"
								currency={currency}
								apr={ccApr}
								onAprChange={setCcApr}
								minPayment={ccMinPayment}
								onMinPaymentChange={setCcMinPayment}
							/>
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
