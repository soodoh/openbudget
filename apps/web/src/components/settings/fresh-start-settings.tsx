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
import { type BudgetMode, isValidMonth } from "@/lib/contracts/common";
import { useFreshStartBudget } from "@/lib/hooks/use-budgets";
import { cn } from "@/lib/utils";

const modeOptions: ReadonlyArray<{
	value: BudgetMode;
	label: string;
	description: string;
}> = [
	{
		value: "zero_based",
		label: "Zero-Based Mode",
		description:
			"Budget cash on hand across Budget Accounts with Ready to Assign, Targets, and Credit Card Payment Categories.",
	},
	{
		value: "forecast",
		label: "Forecast Mode",
		description:
			"Plan monthly spending against Expected Income with Income Category Groups and plain credit card transfers.",
	},
];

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
		"Expense Category Groups and Categories (including notes and hidden state), Payees, active Scheduled Transactions, and Import Mappings.",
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
					mode with your open accounts, categories, payees, active scheduled
					transactions, and import mappings. Current account balances become
					opening balances in the new budget. Your original budget stays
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
			<fieldset className="space-y-2">
				<legend className="text-sm font-medium leading-none">
					Target Budget Mode
				</legend>
				<div className="grid gap-2">
					{modeOptions.map((option) => {
						const selected = targetMode === option.value;
						const isCurrent = budget.mode === option.value;
						return (
							<label
								key={option.value}
								className={cn(
									"flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
									selected
										? "border-primary bg-primary/5"
										: "border-border hover:bg-muted/50",
								)}
							>
								<input
									type="radio"
									name="fresh-start-mode"
									value={option.value}
									checked={selected}
									onChange={() => setTargetMode(option.value)}
									className="mt-0.5 accent-primary"
								/>
								<span className="space-y-1">
									<span className="block text-sm font-medium leading-none">
										{option.label}
										{isCurrent ? " (Current)" : ""}
									</span>
									<span className="block text-xs text-muted-foreground">
										{option.description}
									</span>
								</span>
							</label>
						);
					})}
				</div>
			</fieldset>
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
							Transforms for{" "}
							{targetMode === "forecast" ? "Forecast Mode" : "Zero-Based Mode"}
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
