import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { BudgetModeSelector } from "@/components/budget-mode-selector";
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
import {
	BUDGET_MODE_LABELS,
	type BudgetMode,
	isValidMonth,
} from "@/lib/contracts/common";
import { useFreshStartBudget } from "@/lib/hooks/use-budgets";

function getConversionPreview(
	sourceMode: BudgetMode,
	targetMode: BudgetMode,
	budgetName: string,
): {
	carriesOver: string[];
	transforms: string[];
	staysArchived: string;
} {
	const sharedCarryOver = [
		"Currency, timezone, and open Budget Accounts & Tracking Accounts (non-zero net balances become opening balances on the start month).",
		"Expense Category Groups and Categories (including notes and hidden state), Tags, Payees, active Scheduled Transactions, and Import Mappings.",
	];

	if (sourceMode === "zero_based" && targetMode === "zero_based") {
		return {
			carriesOver: [
				...sharedCarryOver,
				"Credit Card Payment Categories (linked to cloned credit cards) and Targets; positive cash opening balances feed Ready to Assign.",
			],
			transforms: [],
			staysArchived: `Transaction history, monthly assignments, and closed accounts stay archived in ${budgetName}.`,
		};
	}

	if (sourceMode === "forecast" && targetMode === "forecast") {
		return {
			carriesOver: [
				...sharedCarryOver,
				"Income Category Groups and Categories (no Credit Card Payment Categories or Targets are created).",
			],
			transforms: [],
			staysArchived: `Transaction history, monthly plans, and closed accounts stay archived in ${budgetName}.`,
		};
	}

	if (sourceMode === "zero_based" && targetMode === "forecast") {
		return {
			carriesOver: sharedCarryOver,
			transforms: [
				"Drops Credit Card Payment Categories (and empty credit card payment groups) and Targets.",
				"Seeds a default Income Category Group (Paycheck, Interest & Dividends, Other Income).",
				"Cloned credit card accounts become plain Budget Accounts without payment categories.",
			],
			staysArchived: `Transaction history, monthly assignments, Targets, Credit Card Payment Categories, and closed accounts stay archived in ${budgetName}.`,
		};
	}

	return {
		carriesOver: sharedCarryOver,
		transforms: [
			"Drops Income Category Groups and Forecast-only metadata.",
			"Auto-creates 1:1 linked Credit Card Payment Categories for open credit card Budget Accounts.",
			"Positive cash opening balances route to Ready to Assign.",
		],
		staysArchived: `Transaction history, Income Category Groups, Forecast-only metadata, and closed accounts stay archived in ${budgetName}.`,
	};
}

export function FreshStartSettings({ budget }: { budget: BudgetSummary }) {
	const [open, setOpen] = useState(false);
	return (
		<Card id="fresh-start">
			<CardHeader>
				<CardTitle>
					<h2>Fresh Start</h2>
				</CardTitle>
				<CardDescription>
					Create a new budget in the same Budget Mode or convert to the other
					mode with your open accounts, categories, tags, payees, active
					scheduled transactions, and import mappings. Current account balances
					become opening balances in the new budget. Your original budget stays
					untouched.
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Dialog open={open} onOpenChange={setOpen}>
					<DialogTrigger render={<Button variant="outline" />}>
						Fresh Start
					</DialogTrigger>
					<DialogContent className="sm:max-w-lg">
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
	const [targetMode, setTargetMode] = useState<BudgetMode>(budget.mode);
	const valid = Boolean(name.trim()) && isValidMonth(month);
	const preview = getConversionPreview(budget.mode, targetMode, budget.name);
	const isCrossMode = budget.mode !== targetMode;

	function submit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!valid) return;
		freshStart.mutate(
			{ name: name.trim(), month, mode: targetMode },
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
			<BudgetModeSelector
				value={targetMode}
				onChange={setTargetMode}
				name="fresh-start-mode"
				legend="Target Budget Mode"
				currentMode={budget.mode}
			/>
			<section
				aria-label="Conversion preview"
				className="space-y-2.5 rounded-lg border bg-muted/40 p-3 text-xs"
			>
				<div>
					<p className="font-medium text-foreground">Carries over</p>
					<ul className="mt-1 list-disc space-y-1 pl-4 text-muted-foreground">
						{preview.carriesOver.map((item) => (
							<li key={item}>{item}</li>
						))}
					</ul>
				</div>
				{isCrossMode && preview.transforms.length > 0 && (
					<div>
						<p className="font-medium text-foreground">
							Transforms for {BUDGET_MODE_LABELS[targetMode]}
						</p>
						<ul className="mt-1 list-disc space-y-1 pl-4 text-muted-foreground">
							{preview.transforms.map((item) => (
								<li key={item}>{item}</li>
							))}
						</ul>
					</div>
				)}
				<div>
					<p className="font-medium text-foreground">Stays archived</p>
					<p className="mt-1 text-muted-foreground">{preview.staysArchived}</p>
				</div>
			</section>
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
