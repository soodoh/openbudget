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
	type AccountType,
	INVESTMENT_ACCOUNT_TYPES,
	isInvestmentAccountType,
	isLoanAccountType,
	isTrackingAccountType,
	LOAN_ACCOUNT_TYPES,
	offBudgetSubtypeFieldLabel,
	TRACKING_ACCOUNT_TYPES,
} from "@/lib/contracts/common";
import type { AccountSummary } from "@/lib/contracts/ledger";
import {
	type CardTerms,
	type LoanTerms,
	type LoanTermsPatch,
	takesCardTerms,
} from "@/lib/contracts/loans";
import { useUpdateAccount } from "@/lib/hooks/use-accounts";
import { useLoanPairingOptions } from "@/lib/hooks/use-loan-pairing";
import { AccountNotesField } from "./account-notes-field";
import {
	CardTermsFields,
	parseCardTermsDraft,
	toCardTermsDraft,
} from "./card-terms-fields";
import {
	LoanPairingFields,
	parseLoanPairingDraft,
	toLoanPairingDraft,
} from "./loan-pairing-fields";
import {
	LoanTermsFields,
	parseLoanTermsDraft,
	toLoanTermsDraft,
} from "./loan-terms-fields";

/** The types an account can switch to here, or null when its type is fixed. */
function subtypesOf(type: AccountType): readonly AccountType[] | null {
	if (isInvestmentAccountType(type)) return INVESTMENT_ACCOUNT_TYPES;
	if (isTrackingAccountType(type)) return TRACKING_ACCOUNT_TYPES;
	if (isLoanAccountType(type)) return LOAN_ACCOUNT_TYPES;
	return null;
}

/** The terms in `next` that differ from `saved`, or null when none do. */
function changedLoanTerms(
	saved: LoanTerms,
	next: LoanTerms,
): LoanTermsPatch | null {
	const changed = (Object.keys(next) as (keyof LoanTerms)[]).filter(
		(term) => next[term] !== saved[term],
	);
	return changed.length > 0
		? Object.fromEntries(changed.map((term) => [term, next[term]]))
		: null;
}

function sameCardTerms(a: CardTerms | null, b: CardTerms | null): boolean {
	return (
		a?.aprBasisPoints === b?.aprBasisPoints &&
		a?.minimumPayment === b?.minimumPayment
	);
}

interface EditAccountDialogProps {
	budgetId: string;
	account: AccountSummary;
	currency: string;
	/** The Budget's members, when Member Attribution chrome is on. */
	attributionMembers?: readonly MemberAvatarDto[];
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

export function EditAccountDialog({
	budgetId,
	account,
	currency,
	attributionMembers,
	open,
	onOpenChange,
}: EditAccountDialogProps) {
	const subtypeOptions = subtypesOf(account.type);
	const { loanTerms, cardTerms } = account;
	const isCard = takesCardTerms(account.type, account.onBudget);
	const [name, setName] = useState(account.name);
	const [subtype, setSubtype] = useState<AccountType>(account.type);
	const [termsDraft, setTermsDraft] = useState(
		() => loanTerms && toLoanTermsDraft(loanTerms, currency),
	);
	const { pairedCategoryId } = account;
	const pairing = useLoanPairingOptions(budgetId, account.id, {
		enabled: open && loanTerms !== null && !account.closed,
	});
	const [pairingDraft, setPairingDraft] = useState(() =>
		toLoanPairingDraft(pairedCategoryId),
	);
	const [autoInterest, setAutoInterest] = useState(account.autoInterestEnabled);
	const [cardDraft, setCardDraft] = useState(() =>
		toCardTermsDraft(cardTerms, currency),
	);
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
			setSubtype(account.type);
			setTermsDraft(loanTerms && toLoanTermsDraft(loanTerms, currency));
			setPairingDraft(toLoanPairingDraft(pairedCategoryId));
			setAutoInterest(account.autoInterestEnabled);
			setCardDraft(toCardTermsDraft(cardTerms, currency));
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
		loanTerms,
		pairedCategoryId,
		account.autoInterestEnabled,
		cardTerms,
		currency,
	]);

	function handleSave(e: React.FormEvent) {
		e.preventDefault();
		const trimmed = name.trim();
		if (!trimmed) {
			setError("Account name cannot be empty.");
			return;
		}
		const terms = termsDraft && parseLoanTermsDraft(termsDraft, currency);
		if (typeof terms === "string") {
			setError(terms);
			return;
		}
		const nextPairing =
			terms &&
			parseLoanPairingDraft(pairingDraft, {
				pairedCategoryId,
				minimumPayment: terms.minimumPayment,
				options: pairing.options,
				currency,
			});
		if (typeof nextPairing === "string") {
			setError(nextPairing);
			return;
		}
		const nextCardTerms = isCard
			? parseCardTermsDraft(cardDraft, currency)
			: cardTerms;
		if (typeof nextCardTerms === "string") {
			setError(nextCardTerms);
			return;
		}
		setError(null);
		const changedTerms =
			terms && loanTerms && changedLoanTerms(loanTerms, terms);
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
				...(subtype !== account.type ? { type: subtype } : {}),
				...(changedTerms ? { loanTerms: changedTerms } : {}),
				...(terms && nextPairing !== undefined ? { pairing: nextPairing } : {}),
				...(sameCardTerms(cardTerms, nextCardTerms)
					? {}
					: { cardTerms: nextCardTerms }),
				...(autoInterest !== null &&
				autoInterest !== account.autoInterestEnabled
					? { autoInterestEnabled: autoInterest }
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

					{subtypeOptions && (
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

					{termsDraft && (
						<LoanTermsFields
							idPrefix="edit-account"
							draft={termsDraft}
							currency={currency}
							onChange={(patch) => setTermsDraft({ ...termsDraft, ...patch })}
						/>
					)}

					{pairing.available && (
						<LoanPairingFields
							idPrefix="edit-account"
							draft={pairingDraft}
							pairedCategoryId={pairedCategoryId}
							options={pairing.options}
							error={pairing.error}
							currency={currency}
							onChange={(patch) =>
								setPairingDraft((current) => ({ ...current, ...patch }))
							}
						/>
					)}

					{isCard && (
						<CardTermsFields
							idPrefix="edit-account"
							draft={cardDraft}
							currency={currency}
							onChange={(patch) => setCardDraft({ ...cardDraft, ...patch })}
						/>
					)}

					{autoInterest !== null && (
						<div className="space-y-1.5 rounded-lg border p-3">
							<Label className="flex items-center gap-2">
								<input
									type="checkbox"
									className="size-4 accent-primary"
									checked={autoInterest}
									aria-describedby="edit-account-auto-interest-hint"
									onChange={(e) => setAutoInterest(e.target.checked)}
								/>
								Post interest automatically
							</Label>
							<p
								id="edit-account-auto-interest-hint"
								className="text-xs text-muted-foreground"
							>
								Adds interest, escrow and fees on each payment due day, starting
								with the next one. Leave it off if your lender already reports
								interest through a Bank Connection.
							</p>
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
