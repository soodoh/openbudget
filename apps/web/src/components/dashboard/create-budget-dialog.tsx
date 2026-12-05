import { Plus } from "lucide-react";
import { useState } from "react";
import { BudgetModeSelector } from "@/components/budget-mode-selector";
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

const templateLabels: Record<BudgetTemplateId, string> = {
	standard: "Recommended starter categories",
	blank: "Empty budget",
};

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
			<BudgetModeSelector
				value={mode}
				onChange={setMode}
				name="budget-mode"
				legend="Budget Mode"
			/>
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
