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
import type { Minor } from "@/lib/contracts/common";
import type {
	SplitDraft,
	TagReference,
	TagSummary,
} from "@/lib/contracts/ledger";
import { formatCurrency, formatMinorForInput } from "@/lib/currency";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { cn } from "@/lib/utils";
import { findCategoryName } from "./register-constants";

export interface SplitLineState {
	id: string;
	categoryId: string | null;
	memo: string;
	outflow: string;
	inflow: string;
	tagIds: string[];
	selectedTags?: TagReference[];
}

const RTA_VALUE = "__rta__";

export function evaluateSplitLineAmount(
	line: Pick<SplitLineState, "outflow" | "inflow">,
	currency: string,
): { valid: boolean; amount: Minor } {
	const outflowText = line.outflow.trim();
	const inflowText = line.inflow.trim();

	if (!outflowText && !inflowText) {
		return { valid: true, amount: 0 };
	}
	if (outflowText) {
		const parsed = evaluateMinorExpression(outflowText, currency);
		if (parsed === null) return { valid: false, amount: 0 };
		return { valid: true, amount: -Math.abs(parsed) };
	}
	const parsed = evaluateMinorExpression(inflowText, currency);
	if (parsed === null) return { valid: false, amount: 0 };
	return { valid: true, amount: Math.abs(parsed) };
}

export function validateSplitLines(
	lines: SplitLineState[],
	parentAmount: Minor,
	currency: string,
): {
	valid: boolean;
	sum: Minor;
	remaining: Minor;
	error: string | null;
	drafts: SplitDraft[];
} {
	if (lines.length === 0) {
		return {
			valid: false,
			sum: 0,
			remaining: parentAmount,
			error: "Add at least one split line.",
			drafts: [],
		};
	}

	let sum = 0;
	const drafts: SplitDraft[] = [];

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const evaluated = evaluateSplitLineAmount(line, currency);
		if (!evaluated.valid) {
			return {
				valid: false,
				sum,
				remaining: parentAmount - sum,
				error: `Split line ${i + 1} has an invalid amount expression.`,
				drafts: [],
			};
		}
		sum += evaluated.amount;
		drafts.push({
			categoryId: line.categoryId,
			amount: evaluated.amount,
			memo: line.memo.trim() || null,
			tagIds: line.tagIds,
		});
	}

	const remaining = parentAmount - sum;
	if (remaining !== 0) {
		return {
			valid: false,
			sum,
			remaining,
			error: `Split amounts must equal the transaction total (${formatCurrency(remaining, currency)} remaining).`,
			drafts: [],
		};
	}

	return {
		valid: true,
		sum,
		remaining: 0,
		error: null,
		drafts,
	};
}

export function createEmptySplitLine(index: number): SplitLineState {
	return {
		id: `split-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
		categoryId: null,
		memo: "",
		outflow: "",
		inflow: "",
		tagIds: [],
	};
}

interface SplitEditorProps {
	parentAmount: Minor;
	currency: string;
	groups: GridGroup[];
	tags?: readonly TagSummary[];
	lines: SplitLineState[];
	onChange: (lines: SplitLineState[]) => void;
	disabled?: boolean;
}

export function SplitEditor({
	parentAmount,
	currency,
	groups,
	tags = [],
	lines,
	onChange,
	disabled = false,
}: SplitEditorProps) {
	const validation = validateSplitLines(lines, parentAmount, currency);

	function updateLine(id: string, patch: Partial<SplitLineState>) {
		onChange(
			lines.map((line) => (line.id === id ? { ...line, ...patch } : line)),
		);
	}

	function removeLine(id: string) {
		onChange(lines.filter((line) => line.id !== id));
	}

	function addLine() {
		const next = createEmptySplitLine(lines.length);
		onChange([...lines, next]);
	}

	function assignRemaining(id: string) {
		const target = lines.find((l) => l.id === id);
		if (!target) return;
		const current = evaluateSplitLineAmount(target, currency);
		const currentAmount = current.valid ? current.amount : 0;
		const desired = currentAmount + validation.remaining;
		if (desired < 0) {
			updateLine(id, {
				outflow: formatMinorForInput(Math.abs(desired), currency),
				inflow: "",
			});
		} else if (desired > 0) {
			updateLine(id, {
				outflow: "",
				inflow: formatMinorForInput(desired, currency),
			});
		} else {
			updateLine(id, { outflow: "", inflow: "" });
		}
	}

	return (
		<div
			className="space-y-2 rounded-lg border bg-muted/30 p-3"
			data-testid="split-editor"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
					Split Transaction Lines
				</span>
				<div className="flex items-center gap-3 text-xs">
					<span className="text-muted-foreground">
						Total:{" "}
						<strong className="font-mono text-foreground">
							{formatCurrency(parentAmount, currency)}
						</strong>
					</span>
					<span
						data-testid="split-remaining"
						className={cn(
							"font-medium",
							validation.remaining === 0
								? "text-emerald-600 dark:text-emerald-400"
								: "text-destructive",
						)}
					>
						Remaining to assign:{" "}
						<span className="font-mono">
							{formatCurrency(validation.remaining, currency)}
						</span>
					</span>
				</div>
			</div>

			<div className="space-y-2">
				{lines.map((line, index) => {
					const selectedCatLabel = line.categoryId
						? (findCategoryName(groups, line.categoryId) ?? "Unknown Category")
						: "Ready to Assign";

					return (
						<div
							key={line.id}
							className="space-y-1.5 rounded-md border border-border/60 bg-background/60 p-2"
							data-testid={`split-line-${index}`}
						>
							<div className="grid grid-cols-1 gap-2 sm:grid-cols-[1.2fr_1fr_0.8fr_0.8fr_auto]">
								<Select
									value={line.categoryId ?? RTA_VALUE}
									onValueChange={(val) =>
										updateLine(line.id, {
											categoryId: val === RTA_VALUE || !val ? null : val,
										})
									}
									disabled={disabled}
								>
									<SelectTrigger
										className="w-full"
										aria-label={`Split ${index + 1} category`}
									>
										<SelectValue>{selectedCatLabel}</SelectValue>
									</SelectTrigger>
									<SelectContent>
										<SelectItem value={RTA_VALUE}>Ready to Assign</SelectItem>
										{groups
											.filter((g) => !g.isHidden)
											.map((group) => (
												<SelectGroup key={group.id}>
													<SelectLabel>{group.name}</SelectLabel>
													{group.categories
														.filter(
															(c) => !c.isHidden || c.id === line.categoryId,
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

								<Input
									aria-label={`Split ${index + 1} memo`}
									placeholder="Split memo"
									value={line.memo}
									onChange={(e) =>
										updateLine(line.id, { memo: e.target.value })
									}
									disabled={disabled}
								/>

								<Input
									aria-label={`Split ${index + 1} outflow`}
									placeholder="Outflow"
									value={line.outflow}
									onChange={(e) =>
										updateLine(line.id, {
											outflow: e.target.value,
											inflow: e.target.value ? "" : line.inflow,
										})
									}
									disabled={disabled}
									className="font-mono text-right"
								/>

								<Input
									aria-label={`Split ${index + 1} inflow`}
									placeholder="Inflow"
									value={line.inflow}
									onChange={(e) =>
										updateLine(line.id, {
											inflow: e.target.value,
											outflow: e.target.value ? "" : line.outflow,
										})
									}
									disabled={disabled}
									className="font-mono text-right"
								/>

								<div className="flex items-center gap-1">
									{validation.remaining !== 0 && !disabled && (
										<Button
											type="button"
											variant="ghost"
											size="xs"
											onClick={() => assignRemaining(line.id)}
											title="Assign remaining amount to this split"
										>
											Fill
										</Button>
									)}
									<Button
										type="button"
										variant="ghost"
										size="icon-sm"
										aria-label={`Remove split ${index + 1}`}
										onClick={() => removeLine(line.id)}
										disabled={disabled || lines.length <= 1}
									>
										<Trash2 className="size-3.5 text-muted-foreground" />
									</Button>
								</div>
							</div>

							<TagPicker
								tags={tags}
								selectedIds={line.tagIds}
								selectedTags={line.selectedTags}
								onChange={(nextTagIds) =>
									updateLine(line.id, { tagIds: nextTagIds })
								}
								disabled={disabled}
								ariaLabel={`Split ${index + 1} tags`}
								placeholder="Add split tags"
							/>
						</div>
					);
				})}
			</div>

			<div className="flex flex-wrap items-center justify-between gap-2 pt-1">
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={addLine}
					disabled={disabled}
				>
					<Plus className="size-3.5" />
					Add Split
				</Button>

				{validation.error && (
					<p
						role="alert"
						className="text-xs font-medium text-destructive"
						data-testid="split-validation-error"
					>
						{validation.error}
					</p>
				)}
			</div>
		</div>
	);
}
