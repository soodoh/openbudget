import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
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
import type { BudgetSummary } from "@/lib/contracts/budget";
import { isValidMonth } from "@/lib/contracts/common";
import { useFreshStartBudget } from "@/lib/hooks/use-budgets";

export function FreshStartSettings({ budget }: { budget: BudgetSummary }) {
	const [open, setOpen] = useState(false);
	return (
		<Card id="fresh-start">
			<CardHeader>
				<CardTitle>
					<h2>Fresh Start</h2>
				</CardTitle>
				<CardDescription>
					Create a new budget with your categories, targets, and open accounts.
					Current account balances become opening balances in the new budget.
					Your original budget stays untouched.
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Dialog open={open} onOpenChange={setOpen}>
					<DialogTrigger render={<Button variant="outline" />}>
						Fresh Start
					</DialogTrigger>
					<DialogContent>
						<DialogHeader>
							<DialogTitle>Start a fresh budget</DialogTitle>
							<DialogDescription>
								This creates a separate budget without copying your transaction
								or assignment history. {budget.name} will not change.
							</DialogDescription>
						</DialogHeader>
						{open && (
							<FreshStartForm
								budget={budget}
								onCreated={() => setOpen(false)}
							/>
						)}
					</DialogContent>
				</Dialog>
			</CardContent>
		</Card>
	);
}

function FreshStartForm({
	budget,
	onCreated,
}: {
	budget: BudgetSummary;
	onCreated: () => void;
}) {
	const freshStart = useFreshStartBudget(budget.id);
	const navigate = useNavigate();
	const [name, setName] = useState(`${budget.name} Fresh Start`);
	const [month, setMonth] = useState(() => {
		const date = new Date();
		return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
	});
	const valid = Boolean(name.trim()) && isValidMonth(month);

	function submit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!valid) return;
		freshStart.mutate(
			{ name: name.trim(), month },
			{
				onSuccess: ({ id }) => {
					onCreated();
					void navigate({ to: "/budgets/$budgetId", params: { budgetId: id } });
				},
			},
		);
	}

	return (
		<form className="space-y-4" onSubmit={submit}>
			<div className="space-y-1.5">
				<Label htmlFor="fresh-budget-name">New Budget Name</Label>
				<Input
					id="fresh-budget-name"
					value={name}
					onChange={(event) => setName(event.target.value)}
					required
				/>
			</div>
			<div className="space-y-1.5">
				<Label htmlFor="fresh-budget-month">Start Month</Label>
				<Input
					id="fresh-budget-month"
					type="month"
					placeholder="YYYY-MM"
					value={month}
					onChange={(event) => setMonth(event.target.value)}
					required
				/>
			</div>
			{freshStart.error && (
				<p role="alert" className="text-destructive">
					{freshStart.error.message}
				</p>
			)}
			<DialogFooter showCloseButton>
				<Button type="submit" disabled={!valid || freshStart.isPending}>
					{freshStart.isPending ? "Creating…" : "Create Fresh Budget"}
				</Button>
			</DialogFooter>
		</form>
	);
}
