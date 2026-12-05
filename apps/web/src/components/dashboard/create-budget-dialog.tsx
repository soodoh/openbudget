import { Plus } from "lucide-react";
import { useState } from "react";
import { CurrencySelect } from "@/components/dashboard/currency-select";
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
import { getBudgetTemplate } from "@/lib/budget-templates";
import type { BudgetTemplateId } from "@/lib/contracts/budget";
import { type BudgetMode, detectBrowserTimezone } from "@/lib/contracts/common";
import { useCreateBudget } from "@/lib/hooks/use-budgets";
import { cn } from "@/lib/utils";

const templateLabels: Record<BudgetTemplateId, string> = {
	standard: "Recommended starter categories",
	blank: "Empty budget",
};

const modeOptions: ReadonlyArray<{
	value: BudgetMode;
	label: string;
	description: string;
}> = [
	{
		value: "zero_based",
		label: "Zero-Based Mode",
		description:
			"Budget only the cash you have on hand, rolling category balances forward and reserving credit card payments.",
	},
	{
		value: "forecast",
		label: "Forecast Mode",
		description:
			"Plan monthly spending against Expected Income with income groups, opt-in rollover, and plain credit card transfers.",
	},
];

export function CreateBudgetDialog() {
	const [open, setOpen] = useState(false);
	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger render={<Button />}>
				<Plus /> New Budget
			</DialogTrigger>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>Create Budget</DialogTitle>
					<DialogDescription>
						Create a new budget to start tracking your spending.
					</DialogDescription>
				</DialogHeader>
				{open && <CreateBudgetForm onCreated={() => setOpen(false)} />}
			</DialogContent>
		</Dialog>
	);
}

function CreateBudgetForm({ onCreated }: { onCreated: () => void }) {
	const createBudget = useCreateBudget();
	const [name, setName] = useState("");
	const [currency, setCurrency] = useState("USD");
	const [mode, setMode] = useState<BudgetMode>("zero_based");
	const [timezone] = useState(() => detectBrowserTimezone());
	const [template, setTemplate] = useState<BudgetTemplateId>("standard");
	const groups = getBudgetTemplate(mode, template);

	function submit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		if (name.trim())
			createBudget.mutate(
				{ name: name.trim(), currency, mode, timezone, template },
				{ onSuccess: onCreated },
			);
	}

	return (
		<form className="space-y-4" onSubmit={submit}>
			<div className="space-y-2">
				<Label htmlFor="budget-name">Budget Name</Label>
				<Input
					id="budget-name"
					value={name}
					onChange={(event) => setName(event.target.value)}
					placeholder="e.g., Personal Budget"
					required
				/>
			</div>
			<fieldset className="space-y-2">
				<legend className="text-sm font-medium leading-none">
					Budget Mode
				</legend>
				<div className="grid gap-2">
					{modeOptions.map((option) => {
						const selected = mode === option.value;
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
									name="budget-mode"
									value={option.value}
									checked={selected}
									onChange={() => setMode(option.value)}
									className="mt-0.5 accent-primary"
								/>
								<span className="space-y-1">
									<span className="block text-sm font-medium leading-none">
										{option.label}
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
			<div className="space-y-2">
				<Label htmlFor="budget-currency">Currency</Label>
				<CurrencySelect
					id="budget-currency"
					value={currency}
					onChange={setCurrency}
				/>
			</div>
			<div className="space-y-2">
				<Label htmlFor="budget-template">Starter Template</Label>
				<Select
					items={templateLabels}
					value={template}
					onValueChange={(value) => value && setTemplate(value)}
				>
					<SelectTrigger
						id="budget-template"
						aria-describedby="budget-template-help"
						className="w-full"
					>
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="standard">{templateLabels.standard}</SelectItem>
						<SelectItem value="blank">{templateLabels.blank}</SelectItem>
					</SelectContent>
				</Select>
				<p id="budget-template-help" className="text-sm text-muted-foreground">
					{groups.length
						? `Includes ${groups.map((group) => group.name).join(", ")} category groups.`
						: "Start without any categories and add your own."}
				</p>
			</div>
			<p className="text-xs text-muted-foreground">Timezone: {timezone}</p>
			{createBudget.error && (
				<p role="alert" className="text-destructive">
					{createBudget.error.message}
				</p>
			)}
			<DialogFooter showCloseButton>
				<Button type="submit" disabled={!name.trim() || createBudget.isPending}>
					{createBudget.isPending ? "Creating…" : "Create Budget"}
				</Button>
			</DialogFooter>
		</form>
	);
}
