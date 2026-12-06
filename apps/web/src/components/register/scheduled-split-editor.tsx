import { Plus, Trash2 } from "lucide-react";
import { TagPicker } from "@/components/tags/tag-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { GridGroup } from "@/lib/contracts/budget";
import type { BudgetMode } from "@/lib/contracts/common";
import type {
	AccountSummary,
	PayeeSummary,
	TagSummary,
} from "@/lib/contracts/ledger";
import { formatCurrency } from "@/lib/currency";
import { SplitCategorySelect } from "./split-category-select";
import { createEmptySplitLine, type SplitLineState } from "./split-editor";
import {
	SplitPayeeSelect,
	SplitTransferAccountSelect,
	splitTransferRequiresCategory,
} from "./split-line-selects";

interface ScheduledSplitEditorProps {
	lines: SplitLineState[];
	onChange: (lines: SplitLineState[]) => void;
	accounts: AccountSummary[];
	source: AccountSummary | undefined;
	budgetMode: BudgetMode;
	groups: GridGroup[];
	payees: PayeeSummary[];
	tags: TagSummary[];
	currency: string;
	remaining: bigint | null;
	disabled: boolean;
}

export function ScheduledSplitEditor({
	lines,
	onChange,
	accounts,
	source,
	budgetMode,
	groups,
	payees,
	tags,
	currency,
	remaining,
	disabled,
}: ScheduledSplitEditorProps) {
	function updateLine(id: string, patch: Partial<SplitLineState>) {
		onChange(
			lines.map((line) => (line.id === id ? { ...line, ...patch } : line)),
		);
	}

	return (
		<div className="space-y-2">
			{lines.length > 0 && (
				<p role="status" className="text-sm">
					{remaining === null
						? "Enter valid amounts to balance the splits."
						: `Remaining to assign: ${formatCurrency(Number(remaining), currency)}`}
				</p>
			)}
			{lines.map((line, index) => {
				const label = `Split ${index + 1}`;
				const destination = accounts.find(
					(a) => a.id === line.transferAccountId,
				);
				const requiredCategory = splitTransferRequiresCategory(
					budgetMode,
					source,
					destination,
				);
				return (
					<fieldset key={line.id} className="space-y-2 rounded-md border p-2">
						<legend className="px-1 text-sm font-medium">{label}</legend>
						<div className="grid grid-cols-2 gap-2">
							<SplitCategorySelect
								groups={groups}
								categoryId={line.categoryId}
								onChange={(categoryId) => updateLine(line.id, { categoryId })}
								ariaLabel={`${label} category`}
								nullLabel="Uncategorized"
								required={requiredCategory}
								includeSelectedHiddenGroup
							/>
							<SplitPayeeSelect
								payees={payees}
								value={line.payeeId}
								onChange={(payeeId) => updateLine(line.id, { payeeId })}
								ariaLabel={`${label} payee`}
								disabled={disabled}
							/>
							<SplitTransferAccountSelect
								accounts={accounts}
								source={source}
								value={line.transferAccountId}
								onChange={(transferAccountId) =>
									updateLine(line.id, { transferAccountId })
								}
								ariaLabel={`${label} transfer account`}
								disabled={disabled}
							/>
							<Input
								aria-label={`${label} memo`}
								placeholder="Split memo"
								value={line.memo}
								onChange={(e) => updateLine(line.id, { memo: e.target.value })}
							/>
							<Input
								aria-label={`${label} outflow`}
								placeholder="Outflow"
								inputMode="decimal"
								value={line.outflow}
								onChange={(e) =>
									updateLine(line.id, {
										outflow: e.target.value,
										inflow: e.target.value ? "" : line.inflow,
									})
								}
							/>
							<Input
								aria-label={`${label} inflow`}
								placeholder="Inflow"
								inputMode="decimal"
								value={line.inflow}
								onChange={(e) =>
									updateLine(line.id, {
										inflow: e.target.value,
										outflow: e.target.value ? "" : line.outflow,
									})
								}
							/>
						</div>
						<div className="flex items-center justify-between gap-2">
							<TagPicker
								tags={tags}
								selectedIds={line.tagIds}
								selectedTags={line.selectedTags}
								onChange={(tagIds) => updateLine(line.id, { tagIds })}
								ariaLabel={`${label} tags`}
								placeholder="Add split tags"
							/>
							<Button
								type="button"
								variant="ghost"
								size="icon-sm"
								aria-label={`Remove split ${index + 1}`}
								onClick={() =>
									onChange(lines.filter((item) => item.id !== line.id))
								}
							>
								<Trash2 className="size-3.5" />
							</Button>
						</div>
					</fieldset>
				);
			})}
			<Button
				type="button"
				variant="outline"
				size="sm"
				disabled={disabled}
				onClick={() =>
					onChange([
						...lines,
						{
							...createEmptySplitLine(lines.length),
							transferAccountId: null,
							payeeId: null,
						},
					])
				}
			>
				<Plus className="size-3.5" /> Add Split
			</Button>
		</div>
	);
}
