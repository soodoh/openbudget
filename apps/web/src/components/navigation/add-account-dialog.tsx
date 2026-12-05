import { Plus } from "lucide-react";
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
	isTrackingAccountType,
	isValidDay,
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
	const [validationError, setValidationError] = useState<string>();
	const isTracking = isTrackingAccountType(type);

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
		setValidationError(undefined);
		const trimmedNotes = notes.trim();
		createAccount.mutate(
			{
				name: name.trim(),
				type,
				onBudget: isTracking ? false : onBudget,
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
					checked={!isTracking && onBudget}
					aria-checked={!isTracking && onBudget}
					disabled={isTracking}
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
			<div className="space-y-2">
				<Label htmlFor="new-account-notes">Account Notes</Label>
				<textarea
					id="new-account-notes"
					value={notes}
					onChange={(event) => setNotes(event.target.value)}
					rows={2}
					placeholder="Optional notes (e.g., property address, VIN, appraisal details)"
					className="w-full resize-y rounded-lg border border-input bg-background px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
				/>
			</div>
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
