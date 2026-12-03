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
import { useDeleteBudget } from "@/lib/hooks/use-budgets";

export function DeleteBudgetSettings({ budget }: { budget: BudgetSummary }) {
	const [open, setOpen] = useState(false);
	return (
		<Card className="ring-destructive/30">
			<CardHeader>
				<CardTitle className="text-destructive">
					<h2>Danger Zone</h2>
				</CardTitle>
				<CardDescription>
					Permanently delete this budget and its data for everyone who has
					access.
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Dialog open={open} onOpenChange={setOpen}>
					<DialogTrigger render={<Button variant="destructive" />}>
						Delete Budget
					</DialogTrigger>
					<DialogContent>
						<DialogHeader>
							<DialogTitle>Delete {budget.name}?</DialogTitle>
							<DialogDescription>
								This cannot be undone. Type the budget name exactly to confirm.
							</DialogDescription>
						</DialogHeader>
						{open && (
							<DeleteBudgetForm
								budget={budget}
								onDeleted={() => setOpen(false)}
							/>
						)}
					</DialogContent>
				</Dialog>
			</CardContent>
		</Card>
	);
}

function DeleteBudgetForm({
	budget,
	onDeleted,
}: {
	budget: BudgetSummary;
	onDeleted: () => void;
}) {
	const deleteBudget = useDeleteBudget(budget.id);
	const navigate = useNavigate();
	const [confirmation, setConfirmation] = useState("");
	const confirmed = confirmation === budget.name;

	async function submit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!confirmed) return;
		try {
			await deleteBudget.mutateAsync();
		} catch {
			return;
		}
		onDeleted();
		void navigate({ to: "/" });
	}

	return (
		<form className="space-y-4" onSubmit={submit}>
			<div className="space-y-1.5">
				<Label htmlFor="delete-budget-name">Budget Name</Label>
				<Input
					id="delete-budget-name"
					value={confirmation}
					onChange={(event) => setConfirmation(event.target.value)}
					autoComplete="off"
					required
				/>
			</div>
			{deleteBudget.error && (
				<p role="alert" className="text-destructive">
					{deleteBudget.error.message}
				</p>
			)}
			<DialogFooter showCloseButton>
				<Button
					type="submit"
					variant="destructive"
					disabled={!confirmed || deleteBudget.isPending}
				>
					{deleteBudget.isPending ? "Deleting…" : "Permanently Delete Budget"}
				</Button>
			</DialogFooter>
		</form>
	);
}
