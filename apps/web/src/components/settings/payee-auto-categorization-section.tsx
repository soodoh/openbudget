import { useState } from "react";
import {
	findCategoryName,
	getCurrentMonth,
} from "@/components/register/register-constants";
import { SplitCategorySelect } from "@/components/register/split-category-select";
import { Button } from "@/components/ui/button";
import {
	PAYEE_AUTO_CATEGORY_MODE_LABELS,
	PAYEE_AUTO_CATEGORY_MODES,
	type PayeeAutoCategoryMode,
} from "@/lib/contracts/common";
import type { PayeeListItem } from "@/lib/contracts/ledger";
import { useBudgetGrid } from "@/lib/hooks/use-budget-grid";
import { useUpdatePayee } from "@/lib/hooks/use-payees";
import { cn } from "@/lib/utils";
import { PayeeInspectorSection } from "./payee-inspector-section";

const MODE_DESCRIPTIONS: Record<PayeeAutoCategoryMode, string> = {
	auto_learn:
		"Suggests the category used by at least two of this payee's last three reviewed transactions.",
	always: "Always suggests the category you choose and stops learning.",
	off: "Leaves the category blank on new, scheduled, and imported transactions, and stops learning.",
};

/**
 * Auto-Categorization mode for one Payee. Remount it per Payee
 * (`key={payee.id}`) so the draft starts from the selected Payee.
 */
export function PayeeAutoCategorizationSection({
	payee,
	readOnly,
}: {
	payee: PayeeListItem;
	readOnly: boolean;
}) {
	const updatePayee = useUpdatePayee(payee.budgetId);
	const [month] = useState(getCurrentMonth);
	const groups = useBudgetGrid(payee.budgetId, month).data?.groups ?? [];
	const [mode, setMode] = useState(payee.autoCategoryMode);
	// Prefilled with the current category so Always can lock in what was learned.
	const [alwaysCategoryId, setAlwaysCategoryId] = useState(
		payee.autoCategoryId,
	);
	const categoryName = (id: string | null) =>
		id ? (findCategoryName(groups, id) ?? "Unknown Category") : null;

	if (readOnly) {
		return (
			<PayeeInspectorSection title="Auto-Categorization">
				<p className="text-sm">{currentSummary()}</p>
			</PayeeInspectorSection>
		);
	}

	const unchanged =
		mode === payee.autoCategoryMode &&
		(mode !== "always" || alwaysCategoryId === payee.autoCategoryId);
	const canSave =
		!unchanged &&
		(mode !== "always" || alwaysCategoryId !== null) &&
		!updatePayee.isPending;

	function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!canSave) return;
		updatePayee.mutate(
			mode === "always"
				? {
						payeeId: payee.id,
						autoCategoryMode: mode,
						autoCategoryId: alwaysCategoryId,
					}
				: { payeeId: payee.id, autoCategoryMode: mode },
		);
	}

	return (
		<PayeeInspectorSection title="Auto-Categorization">
			<form onSubmit={handleSubmit} className="space-y-3">
				<fieldset className="space-y-2" disabled={updatePayee.isPending}>
					<legend className="sr-only">Auto-Categorization mode</legend>
					{PAYEE_AUTO_CATEGORY_MODES.map((option) => {
						const optionId = `payee-auto-category-${payee.id}-${option}`;
						return (
							<label
								key={option}
								className={cn(
									"flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
									mode === option
										? "border-primary bg-primary/5"
										: "border-border hover:bg-muted/50",
								)}
							>
								<input
									type="radio"
									name={`payee-auto-category-${payee.id}`}
									value={option}
									checked={mode === option}
									onChange={() => setMode(option)}
									aria-labelledby={`${optionId}-label`}
									aria-describedby={`${optionId}-description`}
									className="mt-0.5 accent-primary"
								/>
								<span className="space-y-1">
									<span
										id={`${optionId}-label`}
										className="block text-sm font-medium leading-none"
									>
										{PAYEE_AUTO_CATEGORY_MODE_LABELS[option]}
									</span>
									<span
										id={`${optionId}-description`}
										className="block text-xs text-muted-foreground"
									>
										{option === "auto_learn"
											? `${MODE_DESCRIPTIONS.auto_learn} ${learnedText()}`
											: MODE_DESCRIPTIONS[option]}
									</span>
								</span>
							</label>
						);
					})}
				</fieldset>
				{mode === "always" && (
					<SplitCategorySelect
						groups={groups}
						categoryId={alwaysCategoryId}
						onChange={setAlwaysCategoryId}
						ariaLabel="Category to always use"
						nullLabel="Choose a category"
						required
						disabled={updatePayee.isPending}
						includeSelectedHiddenGroup
					/>
				)}
				<Button type="submit" disabled={!canSave}>
					Save
				</Button>
				{updatePayee.error && (
					<p role="alert" className="text-sm text-destructive">
						{updatePayee.error.message}
					</p>
				)}
			</form>
		</PayeeInspectorSection>
	);

	function learnedText() {
		const name = categoryName(payee.autoCategoryId);
		return name ? `Currently ${name}.` : "Nothing learned yet.";
	}

	function currentSummary() {
		const labels = PAYEE_AUTO_CATEGORY_MODE_LABELS;
		switch (payee.autoCategoryMode) {
			case "always":
				return `${labels.always} ${categoryName(payee.autoCategoryId) ?? "a category"}`;
			case "auto_learn":
				return `${labels.auto_learn}: ${learnedText()}`;
			case "off":
				return labels.off;
		}
	}
}
