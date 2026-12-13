import { Plus } from "lucide-react";
import { useState } from "react";
import {
	parseAprPercentInput,
	parseDueDayInput,
} from "@/components/loans/loan-form-utils";
import { AccountNotesField } from "@/components/register/account-notes-field";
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
	isLoanAccountType,
	isOffBudgetAccountType,
	isValidDay,
	LOAN_ACCOUNT_TYPES,
	TRACKING_ACCOUNT_TYPES,
} from "@/lib/contracts/common";
import { useCreateAccount } from "@/lib/hooks/use-accounts";
import { evaluateMinorExpression } from "@/lib/math-expression";

export function AddAccountDialog({
	budgetId,
	currency,
}: {
	budgetId: string;
	currency: string;
}) {
	const [open, setOpen] = useState(false);

	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger
				render={<Button variant="outline" className="w-full justify-start" />}
			>
				<Plus /> Add Account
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
	onCreated,
}: {
	budgetId: string;
	currency: string;
	onCreated: () => void;
}) {
	const createAccount = useCreateAccount(budgetId);
	const [name, setName] = useState("");
	const [type, setType] = useState<AccountType>("checking");
	const [onBudget, setOnBudget] = useState(true);
	const [notes, setNotes] = useState("");
	const [balance, setBalance] = useState("0");
	const [date, setDate] = useState(() => {
		const today = new Date();
		return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
	});
	const [apr, setApr] = useState("");
	const [minPayment, setMinPayment] = useState("");
	const [escrowFees, setEscrowFees] = useState("0");
	const [dueDay, setDueDay] = useState("1");
	const [validationError, setValidationError] = useState<string>();
	const isOffBudget = isOffBudgetAccountType(type);
	const isLoan = isLoanAccountType(type);
	const isOnBudgetCreditCard = type === "credit_card" && onBudget;

	function submit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		const openingBalance = evaluateMinorExpression(balance, currency);
		if (!name.trim() || !isValidDay(date)) return;
		if (openingBalance === null) {
			setValidationError(
				"Enter a valid opening balance, such as -25.50 or 100 + 25.",
			);
			return;
		}

		let loanProfile:
			| {
					aprBasisPoints: number;
					minimumPayment: number;
					monthlyEscrowFees: number;
					paymentDueDay: number;
			  }
			| undefined;
		let ccFields:
			| {
					aprBasisPoints?: number;
					minimumPayment?: number;
					paymentDueDay?: number;
			  }
			| undefined;

		if (isLoan) {
			const aprBasisPoints = parseAprPercentInput(apr || "0");
			if (aprBasisPoints === null) {
				setValidationError("Enter a valid APR between 0% and 100%.");
				return;
			}
			const minimumPayment = evaluateMinorExpression(
				minPayment || "0",
				currency,
			);
			if (minimumPayment === null || minimumPayment < 0) {
				setValidationError("Enter a valid non-negative minimum payment.");
				return;
			}
			const monthlyEscrowFees = evaluateMinorExpression(
				escrowFees || "0",
				currency,
			);
			if (monthlyEscrowFees === null || monthlyEscrowFees < 0) {
				setValidationError(
					"Enter a valid non-negative monthly escrow or fees amount.",
				);
				return;
			}
			const paymentDueDay = parseDueDayInput(dueDay || "1");
			if (paymentDueDay === null) {
				setValidationError("Enter a payment due day between 1 and 31.");
				return;
			}
			loanProfile = {
				aprBasisPoints,
				minimumPayment,
				monthlyEscrowFees,
				paymentDueDay,
			};
		} else if (isOnBudgetCreditCard) {
			const hasApr = apr.trim().length > 0;
			const hasMin = minPayment.trim().length > 0;
			if (hasApr || hasMin) {
				ccFields = {};
				if (hasApr) {
					const parsedApr = parseAprPercentInput(apr);
					if (parsedApr === null) {
						setValidationError("Enter a valid APR between 0% and 100%.");
						return;
					}
					ccFields.aprBasisPoints = parsedApr;
				}
				if (hasMin) {
					const parsedMin = evaluateMinorExpression(minPayment, currency);
					if (parsedMin === null || parsedMin < 0) {
						setValidationError("Enter a valid non-negative minimum payment.");
						return;
					}
					ccFields.minimumPayment = parsedMin;
				}
				if (dueDay.trim().length > 0) {
					const parsedDue = parseDueDayInput(dueDay);
					if (parsedDue === null) {
						setValidationError("Enter a payment due day between 1 and 31.");
						return;
					}
					ccFields.paymentDueDay = parsedDue;
				}
			}
		}

		setValidationError(undefined);
		const trimmedNotes = notes.trim();
		createAccount.mutate(
			{
				name: name.trim(),
				type,
				onBudget: isOffBudget ? false : onBudget,
				...(trimmedNotes ? { notes: trimmedNotes } : {}),
				openingBalance,
				openingDate: date,
				...(loanProfile ? { loanProfile } : {}),
				...(ccFields ?? {}),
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
					checked={!isOffBudget && onBudget}
					aria-checked={!isOffBudget && onBudget}
					disabled={isOffBudget}
					onChange={(event) => setOnBudget(event.target.checked)}
				/>
				On-Budget
			</Label>
			<div className="space-y-2">
				<Label htmlFor="new-account-balance">
					Opening Balance ({currency})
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
				{isLoan && (
					<p className="text-xs text-muted-foreground">
						Enter a negative balance for debt principal owed (for example,
						-25000).
					</p>
				)}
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
			{(isLoan || isOnBudgetCreditCard) && (
				<div className="space-y-3 rounded-lg border bg-muted/30 p-3">
					<p className="text-xs font-medium text-muted-foreground">
						{isLoan ? "Loan Terms" : "Optional Debt Payoff Terms"}
					</p>
					<div className="grid grid-cols-2 gap-3">
						<div className="space-y-1.5">
							<Label htmlFor="new-account-apr">APR (%)</Label>
							<Input
								id="new-account-apr"
								value={apr}
								onChange={(event) => setApr(event.target.value)}
								placeholder={isLoan ? "6.25" : "Optional (e.g. 22.90)"}
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="new-account-min-payment">
								Minimum Payment ({currency})
							</Label>
							<Input
								id="new-account-min-payment"
								value={minPayment}
								onChange={(event) => setMinPayment(event.target.value)}
								placeholder={isLoan ? "450.00" : "Optional"}
							/>
						</div>
						{isLoan && (
							<div className="space-y-1.5">
								<Label htmlFor="new-account-escrow">
									Monthly Escrow / Fees ({currency})
								</Label>
								<Input
									id="new-account-escrow"
									value={escrowFees}
									onChange={(event) => setEscrowFees(event.target.value)}
									placeholder="0.00"
								/>
							</div>
						)}
						<div className="space-y-1.5">
							<Label htmlFor="new-account-due-day">
								Payment Due Day (1–31)
							</Label>
							<Input
								id="new-account-due-day"
								value={dueDay}
								onChange={(event) => setDueDay(event.target.value)}
								placeholder="1"
							/>
						</div>
					</div>
				</div>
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
