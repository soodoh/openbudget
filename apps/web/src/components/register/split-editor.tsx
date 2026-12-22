import { Plus, Trash2 } from "lucide-react";
import { GoalLinkSelect } from "@/components/goals/goal-link-controls";
import { MemberAttributionSelect } from "@/components/member-attribution-controls";
import { TagPicker } from "@/components/tags/tag-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { GridGroup, MemberAvatarDto } from "@/lib/contracts/budget";
import {
	BUDGET_MODE_LABELS,
	type BudgetMode,
	isOpenTransferDestination,
	type Minor,
	nullCategoryLabel,
} from "@/lib/contracts/common";
import {
	type GoalLink,
	goalLinkAmountRefusal,
	type LinkableGoal,
} from "@/lib/contracts/goals";
import type {
	AccountSummary,
	PayeeSummary,
	SplitDraft,
	TagReference,
	TagSummary,
} from "@/lib/contracts/ledger";
import { formatCurrency, formatMinorForInput } from "@/lib/currency";
import { distributeSplitRemainder } from "@/lib/distribute-split-remainder";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { cn } from "@/lib/utils";
import {
	type SplitClassification,
	SplitClassificationFields,
	splitTransferRequiresCategory,
} from "./split-line-selects";

export interface SplitLineState extends SplitClassification {
	id: string;
	persistedId?: string;
	memo: string;
	outflow: string;
	inflow: string;
	tagIds: string[];
	selectedTags?: TagReference[];
	/** Per-split Member Attribution override (`null` = Shared); `undefined` follows parent. */
	attributedUserId?: string | null;
	/** The line's Goal link (`null` = none); `undefined` is none, not yet chosen. */
	goalLink?: GoalLink | null;
}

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

export function splitAmountInputs(amount: Minor, currency: string) {
	return {
		outflow: amount < 0 ? formatMinorForInput(-amount, currency) : "",
		inflow: amount > 0 ? formatMinorForInput(amount, currency) : "",
	};
}

interface SplitTransferContext {
	accounts: AccountSummary[];
	source: AccountSummary | undefined;
	budgetMode: BudgetMode;
	/** Set when Member Attribution editing is active, so inherited split lines follow the parent. */
	parentAttributedUserId?: string | null;
}

export function validateSplitLines(
	lines: SplitLineState[],
	parent: { amount: Minor; valid: boolean },
	currency: string,
	{
		accounts,
		source,
		budgetMode,
		parentAttributedUserId,
	}: SplitTransferContext,
): {
	valid: boolean;
	remaining: bigint;
	error: string | null;
	drafts: SplitDraft[];
	distributableAmounts: Minor[] | null;
} {
	const total = BigInt(parent.amount);
	if (lines.length === 0) {
		return {
			valid: false,
			remaining: total,
			error: "Add at least one split line.",
			drafts: [],
			distributableAmounts: null,
		};
	}

	let sum = 0n;
	let lineError: string | null = null;
	// Kept apart: a linked line still at 0 mustn't block Auto-Distribute.
	let goalLinkError: string | null = null;
	const drafts: SplitDraft[] = [];

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const evaluated = evaluateSplitLineAmount(line, currency);
		if (!evaluated.valid) {
			return {
				valid: false,
				remaining: total - sum,
				error: `Split line ${i + 1} has an invalid amount expression.`,
				drafts: [],
				distributableAmounts: null,
			};
		}
		sum += BigInt(evaluated.amount);
		if (line.goalLink && goalLinkError === null) {
			const refusal = goalLinkAmountRefusal(
				line.goalLink.goalLinkKind,
				evaluated.amount,
			);
			if (refusal) goalLinkError = `Split line ${i + 1}: ${refusal}.`;
		}
		if (line.transferAccountId && lineError === null) {
			const destination = accounts.find(
				(account) => account.id === line.transferAccountId,
			);
			if (!isOpenTransferDestination(source?.id, destination)) {
				lineError = `Split line ${i + 1} needs a different, open destination account.`;
			} else if (
				!line.categoryId &&
				splitTransferRequiresCategory(budgetMode, source, destination)
			) {
				lineError = `Split line ${i + 1} requires a category for this transfer in ${BUDGET_MODE_LABELS[budgetMode]}.`;
			}
		}
		const resolvedAttribution =
			line.attributedUserId !== undefined
				? line.attributedUserId
				: parentAttributedUserId;
		drafts.push({
			...(line.persistedId ? { id: line.persistedId } : {}),
			categoryId: line.categoryId,
			...(line.persistedId || line.payeeId ? { payeeId: line.payeeId } : {}),
			...(line.persistedId || line.transferAccountId
				? { transferAccountId: line.transferAccountId }
				: {}),
			amount: evaluated.amount,
			memo: line.memo.trim() || null,
			tagIds: line.tagIds,
			...(resolvedAttribution !== undefined
				? { attributedUserId: resolvedAttribution }
				: {}),
			...(line.goalLink !== undefined
				? {
						goalId: line.goalLink?.goalId ?? null,
						goalLinkKind: line.goalLink?.goalLinkKind ?? null,
					}
				: {}),
		});
	}

	const remaining = total - sum;
	if (remaining !== 0n) {
		return {
			valid: false,
			remaining,
			error: `Split amounts must equal the transaction total (${formatCurrency(Number(remaining), currency)} remaining).`,
			drafts: [],
			distributableAmounts:
				parent.valid && lineError === null
					? drafts.map((draft) => draft.amount)
					: null,
		};
	}

	const error = lineError ?? goalLinkError;
	return {
		valid: error === null,
		remaining,
		error,
		drafts: error === null ? drafts : [],
		distributableAmounts: null,
	};
}

export function createEmptySplitLine(index: number): SplitLineState {
	return {
		id: `split-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
		categoryId: null,
		payeeId: null,
		transferAccountId: null,
		memo: "",
		outflow: "",
		inflow: "",
		tagIds: [],
	};
}

interface SplitEditorProps extends SplitTransferContext {
	validation: ReturnType<typeof validateSplitLines>;
	showValidationError: boolean;
	parentAmount: Minor;
	payees: PayeeSummary[];
	currency: string;
	groups: GridGroup[];
	tags?: readonly TagSummary[];
	attributionMembers?: readonly MemberAvatarDto[];
	/** The Budget's Goals; only a Forecast Mode Budget has any to link. */
	goals?: readonly LinkableGoal[];
	lines: SplitLineState[];
	onChange: (lines: SplitLineState[]) => void;
	disabled?: boolean;
}

export function SplitEditor({
	validation,
	showValidationError,
	parentAmount,
	payees,
	accounts,
	source,
	budgetMode,
	currency,
	groups,
	tags = [],
	attributionMembers,
	goals,
	lines,
	onChange,
	disabled = false,
}: SplitEditorProps) {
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
		updateLine(
			id,
			splitAmountInputs(
				Number(BigInt(currentAmount) + validation.remaining),
				currency,
			),
		);
	}

	const distributableAmounts = disabled
		? null
		: validation.distributableAmounts;

	function autoDistribute() {
		if (!distributableAmounts) return;
		const amounts = distributeSplitRemainder(
			distributableAmounts,
			validation.remaining,
		);
		onChange(
			lines.map((line, i) =>
				amounts[i] === distributableAmounts[i]
					? line
					: { ...line, ...splitAmountInputs(amounts[i], currency) },
			),
		);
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
				<div className="flex flex-wrap items-center gap-3 text-xs">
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
							validation.remaining === 0n
								? "text-emerald-600 dark:text-emerald-400"
								: "text-destructive",
						)}
					>
						Remaining to assign:{" "}
						<span className="font-mono">
							{formatCurrency(Number(validation.remaining), currency)}
						</span>
					</span>
					{distributableAmounts && (
						<Button
							type="button"
							variant="outline"
							size="xs"
							onClick={autoDistribute}
						>
							Auto-Distribute
						</Button>
					)}
				</div>
			</div>

			<div className="space-y-2">
				{lines.map((line, index) => {
					const label = `Split ${index + 1}`;
					return (
						<div
							key={line.id}
							className="space-y-1.5 rounded-md border border-border/60 bg-background/60 p-2"
							data-testid={`split-line-${index}`}
						>
							<div className="grid gap-2 sm:grid-cols-3">
								<SplitClassificationFields
									line={line}
									onChange={(patch) => updateLine(line.id, patch)}
									accounts={accounts}
									source={source}
									budgetMode={budgetMode}
									groups={groups}
									payees={payees}
									label={label}
									nullCategoryLabel={nullCategoryLabel(line, budgetMode)}
									disabled={disabled}
								/>
							</div>

							<div className="grid grid-cols-1 gap-2 sm:grid-cols-[1.2fr_0.8fr_0.8fr_auto]">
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
									{validation.remaining !== 0n && !disabled && (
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

							<div className="flex flex-wrap items-center gap-2">
								<div className="min-w-44 flex-1">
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
								{attributionMembers && (
									<MemberAttributionSelect
										ariaLabel={`Split ${index + 1} Member Attribution`}
										members={attributionMembers}
										value={line.attributedUserId}
										inheritLabel="Same attribution"
										disabled={disabled}
										onChange={(next) =>
											updateLine(line.id, { attributedUserId: next })
										}
										className="h-8 text-xs"
									/>
								)}
								{goals && (
									<GoalLinkSelect
										ariaLabel={`Split ${index + 1} Goal`}
										goals={goals}
										value={line.goalLink ?? null}
										amount={evaluateSplitLineAmount(line, currency).amount}
										disabled={disabled}
										onChange={(goalLink) => updateLine(line.id, { goalLink })}
										className="h-8 max-w-64 text-xs"
									/>
								)}
							</div>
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

				{showValidationError && validation.error && (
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
