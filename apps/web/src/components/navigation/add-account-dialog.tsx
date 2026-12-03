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
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { type AccountType, isValidDay } from "@/lib/contracts/common";
import { useCreateAccount } from "@/lib/hooks/use-accounts";
import { evaluateMinorExpression } from "@/lib/math-expression";

const accountTypes: Record<AccountType, string> = {
	checking: "Checking",
	savings: "Savings",
	cash: "Cash",
	credit_card: "Credit Card",
	tracking: "Tracking",
};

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
	const [balance, setBalance] = useState("0");
	const [date, setDate] = useState(() => {
		const today = new Date();
		return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
	});
	const [validationError, setValidationError] = useState<string>();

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
		createAccount.mutate(
			{
				name: name.trim(),
				type,
				onBudget: type !== "tracking" && onBudget,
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
					items={accountTypes}
				>
					<SelectTrigger id="new-account-type" className="w-full">
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{Object.entries(accountTypes).map(([value, label]) => (
							<SelectItem key={value} value={value}>
								{label}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</div>
			<Label className="flex items-center gap-2">
				<input
					type="checkbox"
					role="switch"
					className="size-4 accent-primary"
					checked={type !== "tracking" && onBudget}
					aria-checked={type !== "tracking" && onBudget}
					disabled={type === "tracking"}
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
