import { useState } from "react";
import { CurrencySelect } from "@/components/dashboard/currency-select";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { BudgetSummary } from "@/lib/contracts/budget";
import { useUpdateBudget } from "@/lib/hooks/use-budgets";

export function GeneralSettings({ budget }: { budget: BudgetSummary }) {
	const updateBudget = useUpdateBudget(budget.id);
	const [draftName, setDraftName] = useState<string>();
	const [draftCurrency, setDraftCurrency] = useState<string>();
	const name = draftName ?? budget.name;
	const currency = draftCurrency ?? budget.currency;
	const readOnly = budget.role === "viewer";
	const unchanged = name.trim() === budget.name && currency === budget.currency;

	function save(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		if (readOnly || unchanged || !name.trim()) return;
		updateBudget.mutate(
			{
				...(name.trim() !== budget.name ? { name: name.trim() } : {}),
				...(currency !== budget.currency ? { currency } : {}),
			},
			{
				onSuccess: () => {
					setDraftName(undefined);
					setDraftCurrency(undefined);
				},
			},
		);
	}

	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h2>General Settings</h2>
				</CardTitle>
				<CardDescription>
					{readOnly
						? "Viewers cannot change budget settings."
						: "Update this budget’s name and currency."}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<form className="space-y-4" onSubmit={save}>
					<div className="grid max-w-2xl gap-4 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label htmlFor="settings-name">Budget Name</Label>
							<Input
								id="settings-name"
								value={name}
								disabled={readOnly || updateBudget.isPending}
								onChange={(event) => {
									setDraftName(event.target.value);
									updateBudget.reset();
								}}
								required
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="settings-currency">Currency</Label>
							<CurrencySelect
								id="settings-currency"
								value={currency}
								disabled={readOnly || updateBudget.isPending}
								onChange={(value) => {
									setDraftCurrency(value);
									updateBudget.reset();
								}}
							/>
							<p className="text-xs text-muted-foreground">
								Changing currency does not convert stored amounts at an exchange
								rate.
							</p>
						</div>
					</div>
					{updateBudget.error && (
						<p role="alert" className="text-destructive">
							{updateBudget.error.message}
						</p>
					)}
					{updateBudget.isSuccess && (
						<p role="status" className="text-muted-foreground">
							Settings saved.
						</p>
					)}
					<Button
						type="submit"
						disabled={
							readOnly || unchanged || !name.trim() || updateBudget.isPending
						}
					>
						{updateBudget.isPending ? "Saving…" : "Save Changes"}
					</Button>
				</form>
			</CardContent>
		</Card>
	);
}
