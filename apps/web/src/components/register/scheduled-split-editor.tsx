import { Plus, Trash2 } from "lucide-react";
import { TagPicker } from "@/components/tags/tag-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type { GridGroup } from "@/lib/contracts/budget";
import {
	type BudgetMode,
	crossBoundaryTransferRequiresCategory,
} from "@/lib/contracts/common";
import type {
	AccountSummary,
	PayeeSummary,
	TagSummary,
} from "@/lib/contracts/ledger";
import { formatCurrency } from "@/lib/currency";
import { findCategoryName } from "./register-constants";
import { createEmptySplitLine, type SplitLineState } from "./split-editor";

const NONE = "__none__";

export interface ScheduledSplitLine extends SplitLineState {
	transferAccountId: string | null;
	payeeId: string | null;
}

export function splitTransferRequiresCategory(
	mode: BudgetMode,
	source: AccountSummary | undefined,
	destination: AccountSummary | undefined,
) {
	return (
		!!source &&
		!!destination &&
		source.onBudget !== destination.onBudget &&
		crossBoundaryTransferRequiresCategory(mode)
	);
}

interface ScheduledSplitEditorProps {
	lines: ScheduledSplitLine[];
	onChange: (lines: ScheduledSplitLine[]) => void;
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
	const availableDestinations = accounts.filter(
		(a) => !a.closed && a.id !== source?.id,
	);

	function updateLine(id: string, patch: Partial<ScheduledSplitLine>) {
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
				const destinationLabel = destination
					? `${destination.name}${destination.closed ? " (Closed)" : ""}`
					: line.transferAccountId
						? "Unavailable account"
						: "No transfer";
				const requiredCategory = splitTransferRequiresCategory(
					budgetMode,
					source,
					destination,
				);
				return (
					<fieldset key={line.id} className="space-y-2 rounded-md border p-2">
						<legend className="px-1 text-sm font-medium">{label}</legend>
						<div className="grid grid-cols-2 gap-2">
							<Select
								value={line.categoryId ?? NONE}
								onValueChange={(val) => {
									if (val !== null)
										updateLine(line.id, {
											categoryId: val === NONE ? null : val,
										});
								}}
							>
								<SelectTrigger
									aria-label={`${label} category`}
									aria-required={requiredCategory}
									className="w-full"
								>
									<SelectValue>
										{line.categoryId
											? (findCategoryName(groups, line.categoryId) ??
												"Unknown Category")
											: "Uncategorized"}
									</SelectValue>
								</SelectTrigger>
								<SelectContent>
									{!requiredCategory && (
										<SelectItem value={NONE}>Uncategorized</SelectItem>
									)}
									{groups
										.filter(
											(g) =>
												!g.isHidden ||
												g.categories.some((cat) => cat.id === line.categoryId),
										)
										.map((group) => (
											<SelectGroup key={group.id}>
												<SelectLabel>{group.name}</SelectLabel>
												{group.categories
													.filter(
														(cat) =>
															(!group.isHidden && !cat.isHidden) ||
															cat.id === line.categoryId,
													)
													.map((cat) => (
														<SelectItem key={cat.id} value={cat.id}>
															{cat.name}
														</SelectItem>
													))}
											</SelectGroup>
										))}
								</SelectContent>
							</Select>
							<Select
								value={line.payeeId ?? NONE}
								onValueChange={(val) => {
									if (val !== null)
										updateLine(line.id, { payeeId: val === NONE ? null : val });
								}}
							>
								<SelectTrigger aria-label={`${label} payee`} className="w-full">
									<SelectValue>
										{payees.find((p) => p.id === line.payeeId)?.name ??
											"No Payee"}
									</SelectValue>
								</SelectTrigger>
								<SelectContent>
									<SelectItem value={NONE}>No Payee</SelectItem>
									{payees.map((p) => (
										<SelectItem key={p.id} value={p.id}>
											{p.name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							<Select
								value={line.transferAccountId ?? NONE}
								onValueChange={(val) => {
									// Replacing an unavailable option can also emit a null value.
									if (val === null) return;
									updateLine(line.id, {
										transferAccountId: val === NONE ? null : val,
									});
								}}
							>
								<SelectTrigger
									aria-label={`${label} transfer account`}
									className="w-full"
								>
									<SelectValue>{destinationLabel}</SelectValue>
								</SelectTrigger>
								<SelectContent>
									<SelectItem value={NONE}>No transfer</SelectItem>
									{line.transferAccountId &&
										!availableDestinations.some(
											(a) => a.id === line.transferAccountId,
										) && (
											<SelectItem value={line.transferAccountId} disabled>
												{destinationLabel}
											</SelectItem>
										)}
									{availableDestinations.map((a) => (
										<SelectItem key={a.id} value={a.id}>
											{a.name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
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
