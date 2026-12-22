import {
	BUDGET_MODE_LABELS,
	BUDGET_MODES,
	type BudgetMode,
} from "@/lib/contracts/common";
import { cn } from "@/lib/utils";

const BUDGET_MODE_DESCRIPTIONS: Record<BudgetMode, string> = {
	zero_based:
		"Budget only the cash you have on hand, rolling category balances forward and reserving credit card payments.",
	forecast:
		"Plan monthly spending against Expected Income with income groups, opt-in rollover, and plain credit card transfers.",
};

export interface BudgetModeSelectorProps {
	value: BudgetMode;
	onChange: (mode: BudgetMode) => void;
	name: string;
	legend?: string;
	currentMode?: BudgetMode;
	disabled?: boolean;
}

export function BudgetModeSelector({
	value,
	onChange,
	name,
	legend = "Budget Mode",
	currentMode,
	disabled,
}: BudgetModeSelectorProps) {
	return (
		<fieldset className="space-y-2" disabled={disabled}>
			<legend className="text-sm font-medium leading-none">{legend}</legend>
			<div className="grid gap-2">
				{BUDGET_MODES.map((mode) => {
					const selected = value === mode;
					const isCurrent = currentMode === mode;
					return (
						<label
							key={mode}
							className={cn(
								"flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
								selected
									? "border-primary bg-primary/5"
									: "border-border hover:bg-muted/50",
							)}
						>
							<input
								type="radio"
								name={name}
								value={mode}
								checked={selected}
								onChange={() => onChange(mode)}
								className="mt-0.5 accent-primary"
							/>
							<span className="space-y-1">
								<span className="block text-sm font-medium leading-none">
									{BUDGET_MODE_LABELS[mode]}
									{isCurrent ? " (Current)" : ""}
								</span>
								<span className="block text-xs text-muted-foreground">
									{BUDGET_MODE_DESCRIPTIONS[mode]}
								</span>
							</span>
						</label>
					);
				})}
			</div>
		</fieldset>
	);
}
