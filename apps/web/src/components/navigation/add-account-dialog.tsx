import { Plus } from "lucide-react";
import { useState } from "react";
import { AccountNotesField } from "@/components/register/account-notes-field";
import {
	CardTermsFields,
	parseCardTermsDraft,
	toCardTermsDraft,
} from "@/components/register/card-terms-fields";
import {
	LoanPairingFields,
	parseLoanPairingDraft,
	toLoanPairingDraft,
} from "@/components/register/loan-pairing-fields";
import {
	LoanTermsFields,
	parseLoanTermsDraft,
	toLoanTermsDraft,
} from "@/components/register/loan-terms-fields";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectSeparator,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	ACCOUNT_TYPE_LABELS,
	type AccountType,
	BUDGET_ACCOUNT_TYPES,
	INVESTMENT_ACCOUNT_TYPES,
	INVESTMENT_VALUATION_MODE_LABELS,
	INVESTMENT_VALUATION_MODES,
	type InvestmentValuationMode,
	isInvestmentAccountType,
	isLoanAccountType,
	isOffBudgetOnlyAccountType,
	isValidDay,
	LOAN_ACCOUNT_TYPES,
	TRACKING_ACCOUNT_TYPES,
} from "@/lib/contracts/common";
import { DEFAULT_LOAN_TERMS, takesCardTerms } from "@/lib/contracts/loans";
import { useCreateAccount } from "@/lib/hooks/use-accounts";
import { useLoanPairingOptions } from "@/lib/hooks/use-loan-pairing";
import { evaluateMinorExpression } from "@/lib/math-expression";

export function AddAccountDialog({
	budgetId,
	currency,
	defaultType = "checking",
	triggerLabel = "Add Account",
	triggerVariant = "outline",
	triggerClassName = "w-full justify-start",
}: {
	budgetId: string;
	currency: string;
	defaultType?: AccountType;
	triggerLabel?: string;
	triggerVariant?: "default" | "outline";
	triggerClassName?: string;
}) {
	const [open, setOpen] = useState(false);

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger
				render={
					<Button variant={triggerVariant} className={triggerClassName} />
				}
			>
				<Plus /> {triggerLabel}
			</DialogTrigger>
			<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
				<DialogHeader>
					<DialogTitle>Add Account</DialogTitle>
					<DialogDescription>
						Set up an account and enter its starting balance in {currency}.
					</DialogDescription>
				</DialogHeader>
				{open && (
					<AddAccountForm
						budgetId={budgetId}
						currency={currency}
						defaultType={defaultType}
						onCreated={() => setOpen(false)}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
}

function AddAccountForm({
	budgetId,
	currency,
	defaultType,
	onCreated,
}: {
	budgetId: string;
	currency: string;
	defaultType: AccountType;
	onCreated: () => void;
}) {
	const createAccount = useCreateAccount(budgetId);
	const [name, setName] = useState("");
	const [type, setType] = useState<AccountType>(defaultType);
	const [onBudget, setOnBudget] = useState(
		!isOffBudgetOnlyAccountType(defaultType),
	);
	const [valuationMode, setValuationMode] =
		useState<InvestmentValuationMode>("holdings");
	const [cashSettlement, setCashSettlement] = useState("0");
	const [notes, setNotes] = useState("");
	const [balance, setBalance] = useState("0");
	const [date, setDate] = useState(() => {
		const today = new Date();
		return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
	});
	const [termsDraft, setTermsDraft] = useState(() =>
		toLoanTermsDraft(DEFAULT_LOAN_TERMS, currency),
	);
	const [cardDraft, setCardDraft] = useState(() =>
		toCardTermsDraft(null, currency),
	);
	const [pairingDraft, setPairingDraft] = useState(() =>
		toLoanPairingDraft(null),
	);
	const [validationError, setValidationError] = useState<string>();
	const isInvestment = isInvestmentAccountType(type);
	const isLoan = isLoanAccountType(type);
	const pairingOptions = useLoanPairingOptions(budgetId, null, {
		enabled: isLoan,
	});
	const isOffBudgetOnly = isOffBudgetOnlyAccountType(type);
	const isCard = takesCardTerms(type, onBudget);

	function submit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		const enteredBalance = evaluateMinorExpression(balance, currency);
		if (!name.trim() || !isValidDay(date)) return;
		if (isLoan && (enteredBalance === null || enteredBalance < 0)) {
			setValidationError(
				"Enter what you owe as a positive amount, such as 18500.00.",
			);
			return;
		}
		if (enteredBalance === null) {
			setValidationError(
				"Enter a valid opening balance, such as -25.50 or 100 + 25.",
			);
			return;
		}
		// What a loan owes is a negative balance.
		const openingBalance =
			isLoan && enteredBalance > 0 ? -enteredBalance : enteredBalance;
		const loanTerms = isLoan ? parseLoanTermsDraft(termsDraft, currency) : null;
		if (typeof loanTerms === "string") {
			setValidationError(loanTerms);
			return;
		}
		const pairing =
			loanTerms &&
			parseLoanPairingDraft(pairingDraft, {
				pairedCategoryId: null,
				minimumPayment: loanTerms.minimumPayment,
				options: pairingOptions.options,
				currency,
			});
		if (typeof pairing === "string") {
			setValidationError(pairing);
			return;
		}
		const cardTerms = isCard ? parseCardTermsDraft(cardDraft, currency) : null;
		if (typeof cardTerms === "string") {
			setValidationError(cardTerms);
			return;
		}
		let cashSettlementBalance: number | undefined;
		if (isInvestment) {
			const parsedCash = evaluateMinorExpression(cashSettlement, currency);
			if (parsedCash === null) {
				setValidationError(
					"Enter a valid cash settlement balance, such as 25.00 or 0.",
				);
				return;
			}
			cashSettlementBalance = parsedCash;
		}
		setValidationError(undefined);
		const trimmedNotes = notes.trim();
		createAccount.mutate(
			{
				name: name.trim(),
				type,
				onBudget: isOffBudgetOnly ? false : onBudget,
				...(isInvestment ? { valuationMode, cashSettlementBalance } : {}),
				...(loanTerms ? { loanTerms } : {}),
				...(pairing ? { pairing } : {}),
				...(cardTerms ? { cardTerms } : {}),
				...(trimmedNotes ? { notes: trimmedNotes } : {}),
				openingBalance,
				openingDate: date,
			},
			{ onSuccess: onCreated },
		);
	}

	return (
		<form className="space-y-4" onSubmit={submit}>
			<div className="space-y-2">
				<Label htmlFor="new-account-name">Account Name</Label>
				<Input
					id="new-account-name"
					value={name}
					onChange={(event) => setName(event.target.value)}
					required
				/>
			</div>
			<div className="space-y-2">
				<Label htmlFor="new-account-type">Account Type</Label>
				<Select
					value={type}
					onValueChange={(value) => value && setType(value)}
					items={ACCOUNT_TYPE_LABELS}
				>
					<SelectTrigger id="new-account-type" className="w-full">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectGroup>
							<SelectLabel>Budget Accounts</SelectLabel>
							{BUDGET_ACCOUNT_TYPES.map((value) => (
								<SelectItem key={value} value={value}>
									{ACCOUNT_TYPE_LABELS[value]}
								</SelectItem>
							))}
						</SelectGroup>
						<SelectSeparator />
						<SelectGroup>
							<SelectLabel>Investment Accounts</SelectLabel>
							{INVESTMENT_ACCOUNT_TYPES.map((value) => (
								<SelectItem key={value} value={value}>
									{ACCOUNT_TYPE_LABELS[value]}
								</SelectItem>
							))}
						</SelectGroup>
						<SelectSeparator />
						<SelectGroup>
							<SelectLabel>Loan Accounts</SelectLabel>
							{LOAN_ACCOUNT_TYPES.map((value) => (
								<SelectItem key={value} value={value}>
									{ACCOUNT_TYPE_LABELS[value]}
								</SelectItem>
							))}
						</SelectGroup>
						<SelectSeparator />
						<SelectGroup>
							<SelectLabel>Tracking Accounts</SelectLabel>
							{TRACKING_ACCOUNT_TYPES.map((value) => (
								<SelectItem key={value} value={value}>
									{ACCOUNT_TYPE_LABELS[value]}
								</SelectItem>
							))}
						</SelectGroup>
					</SelectContent>
				</Select>
			</div>
			<Label className="flex items-center gap-2">
				<input
					type="checkbox"
					role="switch"
					className="size-4 accent-primary"
					checked={!isOffBudgetOnly && onBudget}
					aria-checked={!isOffBudgetOnly && onBudget}
					disabled={isOffBudgetOnly}
					onChange={(event) => setOnBudget(event.target.checked)}
				/>
				On-Budget
			</Label>
			{isInvestment && (
				<>
					<div className="space-y-2">
						<Label htmlFor="new-account-valuation-mode">Valuation Mode</Label>
						<Select
							value={valuationMode}
							onValueChange={(value) => value && setValuationMode(value)}
							items={INVESTMENT_VALUATION_MODE_LABELS}
						>
							<SelectTrigger id="new-account-valuation-mode" className="w-full">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{INVESTMENT_VALUATION_MODES.map((mode) => (
									<SelectItem key={mode} value={mode}>
										{INVESTMENT_VALUATION_MODE_LABELS[mode]}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
					<div className="space-y-2">
						<Label htmlFor="new-account-cash-settlement">
							Cash Settlement Balance ({currency})
						</Label>
						<Input
							id="new-account-cash-settlement"
							value={cashSettlement}
							onChange={(event) => {
								setCashSettlement(event.target.value);
								setValidationError(undefined);
							}}
							required
						/>
					</div>
				</>
			)}
			<div className="space-y-2">
				<Label htmlFor="new-account-balance">
					{isLoan ? "Amount Owed" : "Opening Balance"} ({currency})
				</Label>
				<Input
					id="new-account-balance"
					value={balance}
					onChange={(event) => {
						setBalance(event.target.value);
						setValidationError(undefined);
					}}
					aria-invalid={Boolean(validationError)}
					required
				/>
			</div>
			<div className="space-y-2">
				<Label htmlFor="new-account-date">Opening Date</Label>
				<Input
					id="new-account-date"
					type="date"
					value={date}
					onChange={(event) => setDate(event.target.value)}
					required
				/>
			</div>
			{isLoan && (
				<LoanTermsFields
					idPrefix="new-account"
					draft={termsDraft}
					currency={currency}
					onChange={(patch) => {
						setTermsDraft((current) => ({ ...current, ...patch }));
						setValidationError(undefined);
					}}
				/>
			)}
			{pairingOptions.available && (
				<LoanPairingFields
					idPrefix="new-account"
					draft={pairingDraft}
					pairedCategoryId={null}
					options={pairingOptions.options}
					error={pairingOptions.error}
					currency={currency}
					onChange={(patch) => {
						setPairingDraft((current) => ({ ...current, ...patch }));
						setValidationError(undefined);
					}}
				/>
			)}
			{isCard && (
				<CardTermsFields
					idPrefix="new-account"
					draft={cardDraft}
					currency={currency}
					onChange={(patch) => {
						setCardDraft((current) => ({ ...current, ...patch }));
						setValidationError(undefined);
					}}
				/>
			)}
			<AccountNotesField
				id="new-account-notes"
				value={notes}
				onChange={setNotes}
				rows={2}
				className="space-y-2"
			/>
			{(validationError || createAccount.error) && (
				<p role="alert" className="text-sm text-destructive">
					{validationError ?? createAccount.error?.message}
				</p>
			)}
			<DialogFooter showCloseButton>
				<Button
					type="submit"
					disabled={!name.trim() || createAccount.isPending}
				>
					Add Account
				</Button>
			</DialogFooter>
		</form>
	);
}
