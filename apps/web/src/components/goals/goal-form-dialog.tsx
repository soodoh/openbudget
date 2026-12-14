import { useState } from "react";
import { MoneyInput } from "@/components/money-input";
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
	type CreateSaveUpGoalInput,
	createSaveUpGoalInput,
	type GoalDto,
	MAX_GOAL_GROWTH_BPS,
	type UpdateGoalInput,
	updateGoalInput,
} from "@/lib/contracts/goals";

export type GoalFormSubmitPayload =
	| { mode: "create"; input: CreateSaveUpGoalInput }
	| { mode: "edit"; goalId: string; input: UpdateGoalInput };

/** Percent text to basis points; range rules live in the contract schemas. */
function parseGrowthPercentToBps(text: string): number | null | "invalid" {
	const trimmed = text.trim();
	if (trimmed === "") return null;
	const parsed = Number(trimmed);
	if (!Number.isFinite(parsed)) return "invalid";
	return Math.round(parsed * 100);
}

export function GoalFormDialog({
	open,
	onOpenChange,
	editingGoal,
	currency,
	saving,
	error,
	onSubmit,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	editingGoal: GoalDto | null;
	currency: string;
	saving: boolean;
	error: string | null;
	onSubmit: (payload: GoalFormSubmitPayload) => void;
}) {
	const [name, setName] = useState(editingGoal?.name ?? "");
	const [targetAmount, setTargetAmount] = useState(
		editingGoal?.targetAmount ?? 100_000,
	);
	const [targetDate, setTargetDate] = useState(editingGoal?.targetDate ?? "");
	const [monthlyPlanned, setMonthlyPlanned] = useState(
		editingGoal?.monthlyPlanned ?? 0,
	);
	const [growthPctText, setGrowthPctText] = useState(
		editingGoal?.expectedAnnualGrowthBps !== null &&
			editingGoal?.expectedAnnualGrowthBps !== undefined
			? (editingGoal.expectedAnnualGrowthBps / 100).toString()
			: "",
	);
	const [validationError, setValidationError] = useState<string | null>(null);

	function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const growthBps = parseGrowthPercentToBps(growthPctText);
		if (growthBps === "invalid") {
			setValidationError("Expected annual growth must be a number.");
			return;
		}
		const normalizedDate = targetDate.trim() === "" ? null : targetDate.trim();
		const fields = {
			name,
			targetAmount,
			targetDate: normalizedDate,
			monthlyPlanned,
			expectedAnnualGrowthBps: growthBps,
		};

		if (editingGoal) {
			const parsed = updateGoalInput.safeParse(fields);
			if (!parsed.success) {
				setValidationError(parsed.error.issues[0].message);
				return;
			}
			setValidationError(null);
			onSubmit({ mode: "edit", goalId: editingGoal.id, input: parsed.data });
		} else {
			const parsed = createSaveUpGoalInput.safeParse({
				kind: "save_up",
				...fields,
			});
			if (!parsed.success) {
				setValidationError(parsed.error.issues[0].message);
				return;
			}
			setValidationError(null);
			onSubmit({ mode: "create", input: parsed.data });
		}
	}

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>
						{editingGoal ? "Edit Save Up Goal" : "New Save Up Goal"}
					</DialogTitle>
					<DialogDescription>
						Set a target amount, optional target date, monthly Planned
						contribution, and optional annual growth estimate.
					</DialogDescription>
				</DialogHeader>

				<form onSubmit={handleSubmit} className="space-y-4">
					<div className="space-y-1.5">
						<Label htmlFor="goal-name">Goal name</Label>
						<Input
							id="goal-name"
							placeholder="Emergency Fund"
							value={name}
							onChange={(e) => setName(e.target.value)}
							required
						/>
					</div>

					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label htmlFor="goal-target-amount">Target amount</Label>
							<MoneyInput
								id="goal-target-amount"
								label="Target amount"
								value={targetAmount}
								currency={currency}
								onChange={setTargetAmount}
								className="h-9 w-full text-sm"
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="goal-monthly-planned">Monthly Planned</Label>
							<MoneyInput
								id="goal-monthly-planned"
								label="Monthly Planned"
								value={monthlyPlanned}
								currency={currency}
								onChange={setMonthlyPlanned}
								className="h-9 w-full text-sm"
							/>
						</div>
					</div>

					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label htmlFor="goal-target-date">Target date (optional)</Label>
							<Input
								id="goal-target-date"
								type="date"
								value={targetDate}
								onChange={(e) => setTargetDate(e.target.value)}
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="goal-growth-rate">
								Expected annual growth % (optional)
							</Label>
							<Input
								id="goal-growth-rate"
								type="number"
								inputMode="decimal"
								min={0}
								max={MAX_GOAL_GROWTH_BPS / 100}
								step="0.01"
								placeholder="e.g. 4.25"
								value={growthPctText}
								onChange={(e) => setGrowthPctText(e.target.value)}
							/>
						</div>
					</div>

					{(validationError || error) && (
						<p role="alert" className="text-xs text-destructive">
							{validationError ?? error}
						</p>
					)}

					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => onOpenChange(false)}
							disabled={saving}
						>
							Cancel
						</Button>
						<Button type="submit" disabled={saving}>
							{saving
								? "Saving…"
								: editingGoal
									? "Save changes"
									: "Create Goal"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
