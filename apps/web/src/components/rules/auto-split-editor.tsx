import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { MemberAttributionSelect } from "@/components/member-attribution-controls";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	AUTO_SPLIT_MODE_RULES,
	allocateAutoSplit,
	autoSplitRuleIssues,
	FULL_BASIS_POINTS,
} from "@/lib/auto-split";
import {
	AUTO_SPLIT_MODE_LABELS,
	AUTO_SPLIT_MODES,
	type AutoSplitMode,
} from "@/lib/contracts/common";
import type {
	AutoSplitLine,
	RuleClassification,
	RuleCondition,
} from "@/lib/contracts/transaction-rules";
import { formatCurrency } from "@/lib/currency";
import {
	canShowRuleAttribution,
	type RuleNames,
} from "@/lib/transaction-rule-summary";
import { IdListPicker, selectClass } from "./rule-editor-fields";

export type AutoSplitClassification = Extract<
	RuleClassification,
	{ type: "autoSplit" }
>;

/** The example amount the allocation bar splits when no Amount condition sets one. */
const SAMPLE_MINOR = 10000;

function blankLine(share: AutoSplitLine["share"]): AutoSplitLine {
	return { categoryId: "", payeeId: null, memo: null, tagIds: [], share };
}

/** A new Auto-Split: two blank lines sharing 50% each. */
export function newAutoSplit(): AutoSplitClassification {
	return {
		type: "autoSplit",
		mode: "percent",
		lines: [
			blankLine({ type: "percent", basisPoints: 5000 }),
			blankLine({ type: "percent", basisPoints: 5000 }),
		],
	};
}

/**
 * Lines reshaped for `mode`. A line keeps its share when the mode starts it
 * with the same type, unless lines pick their own type.
 */
function linesForMode(
	lines: readonly AutoSplitLine[],
	mode: AutoSplitMode,
): AutoSplitLine[] {
	const rule = AUTO_SPLIT_MODE_RULES[mode];
	const shares = rule.initialShares(lines.length);
	return lines.map((line, index) =>
		!rule.perLineType && line.share.type === shares[index].type
			? line
			: { ...line, share: shares[index] },
	);
}

/** A row size that shows how the lines divide, taken from the Amount condition when there is one. */
function sampleMagnitude(
	conditions: readonly RuleCondition[],
	split: AutoSplitClassification,
): number {
	const fixed = split.lines.reduce(
		(sum, line) => sum + (line.share.type === "fixed" ? line.share.amount : 0),
		0,
	);
	if (AUTO_SPLIT_MODE_RULES[split.mode].exactTotal) return fixed;
	for (const condition of conditions) {
		if (condition.field !== "amount" || !condition.enabled) continue;
		const amount =
			condition.operator === "between" ? condition.min : condition.amount;
		if (amount > fixed) return amount;
	}
	return fixed + SAMPLE_MINOR;
}

/** A percent typed with up to two decimals, kept as typed until it parses. */
function PercentInput({
	label,
	basisPoints,
	onChange,
	readOnly,
}: {
	label: string;
	basisPoints: number;
	onChange: (basisPoints: number) => void;
	readOnly: boolean;
}) {
	const [text, setText] = useState(() => String(basisPoints / 100));
	return (
		<div className="flex items-center gap-1">
			<Input
				aria-label={label}
				inputMode="decimal"
				value={text}
				readOnly={readOnly}
				onChange={(event) => {
					setText(event.target.value);
					const value = event.target.value.trim();
					if (/^\d{1,3}(\.\d{0,2})?$/.test(value)) {
						const next = Math.round(Number(value) * 100);
						if (next <= FULL_BASIS_POINTS) onChange(next);
					}
				}}
				className="h-8 w-20 text-xs tabular-nums"
			/>
			<span className="text-xs text-muted-foreground">%</span>
		</div>
	);
}

const SEGMENT_COLORS = [
	"bg-sky-500",
	"bg-emerald-500",
	"bg-amber-500",
	"bg-violet-500",
	"bg-rose-500",
	"bg-teal-500",
];

/** How an example row divides across the lines, sized by each line's amount. */
function AllocationBar({
	split,
	conditions,
	names,
}: {
	split: AutoSplitClassification;
	conditions: readonly RuleCondition[];
	names: RuleNames;
}) {
	const magnitude = sampleMagnitude(conditions, split);
	const allocation = allocateAutoSplit(-magnitude, split.mode, split.lines);
	if (!allocation) return null;
	const segments = split.lines.map((line, index) => ({
		name: names.categories.get(line.categoryId) ?? `Line ${index + 1}`,
		amount: Math.abs(allocation.amounts[index]),
		residual: index === allocation.residualIndex,
	}));
	const label = `Allocation of ${formatCurrency(magnitude, names.currency)}: ${segments
		.map(
			(segment) =>
				`${segment.name} ${formatCurrency(segment.amount, names.currency)}`,
		)
		.join(", ")}`;
	return (
		<div className="space-y-1">
			<div
				role="img"
				aria-label={label}
				className="flex h-2.5 overflow-hidden rounded-full bg-muted"
			>
				{segments.map((segment, index) => (
					<span
						// Segments follow the lines' order and are never reordered.
						// biome-ignore lint/suspicious/noArrayIndexKey: see above
						key={index}
						title={`${segment.name} ${formatCurrency(segment.amount, names.currency)}`}
						className={SEGMENT_COLORS[index % SEGMENT_COLORS.length]}
						style={{ width: `${(segment.amount / magnitude) * 100}%` }}
					/>
				))}
			</div>
			<p className="text-[11px] text-muted-foreground">
				Example {formatCurrency(magnitude, names.currency)}:{" "}
				{segments
					.map(
						(segment) =>
							`${segment.name} ${formatCurrency(segment.amount, names.currency)}${segment.residual ? " (+ rounding)" : ""}`,
					)
					.join(" · ")}
			</p>
		</div>
	);
}

/**
 * The Auto-Split editor under THEN: mode, lines (Category plus optional
 * Payee, Memo, and Tags), a live allocation bar, and validation alerts.
 */
export function AutoSplitEditor({
	split,
	conditions,
	names,
	readOnly,
	onChange,
}: {
	split: AutoSplitClassification;
	conditions: readonly RuleCondition[];
	names: RuleNames;
	readOnly: boolean;
	onChange: (split: AutoSplitClassification) => void;
}) {
	const { errors, warnings } = autoSplitRuleIssues(conditions, split);
	const setLine = (index: number, next: Partial<AutoSplitLine>) =>
		onChange({
			...split,
			lines: split.lines.map((line, i) =>
				i === index ? { ...line, ...next } : line,
			),
		});
	const shareType = (index: number): AutoSplitLine["share"]["type"] =>
		split.lines[index].share.type;
	// Remount line inputs whenever the line set or mode changes, so typed text
	// never sticks to the wrong line.
	const generation = `${split.mode}-${split.lines.length}`;

	return (
		<fieldset
			aria-label="Auto-Split"
			className="min-w-0 space-y-2.5 rounded-lg border bg-muted/20 p-3"
		>
			<div className="flex flex-wrap items-center gap-2">
				<label htmlFor="auto-split-mode" className="text-xs font-medium">
					Auto-Split mode
				</label>
				<select
					id="auto-split-mode"
					value={split.mode}
					disabled={readOnly}
					onChange={(event) => {
						const mode = event.target.value as AutoSplitMode;
						onChange({
							...split,
							mode,
							lines: linesForMode(split.lines, mode),
						});
					}}
					className={selectClass}
				>
					{AUTO_SPLIT_MODES.map((mode) => (
						<option key={mode} value={mode}>
							{AUTO_SPLIT_MODE_LABELS[mode]}
						</option>
					))}
				</select>
			</div>

			<ol aria-label="Split lines" className="space-y-2">
				{split.lines.map((line, index) => {
					const n = index + 1;
					return (
						<li
							// Lines have no IDs; `generation` remounts them when the
							// set changes.
							// biome-ignore lint/suspicious/noArrayIndexKey: see above
							key={`${generation}-${index}`}
							aria-label={`Split line ${n}`}
							className="flex flex-wrap items-center gap-1.5 rounded-md border bg-background p-2"
						>
							{AUTO_SPLIT_MODE_RULES[split.mode].perLineType && (
								<select
									aria-label={`Split line ${n} type`}
									value={shareType(index)}
									disabled={readOnly}
									onChange={(event) =>
										setLine(index, {
											share:
												event.target.value === "fixed"
													? { type: "fixed", amount: 0 }
													: { type: "percent", basisPoints: 0 },
										})
									}
									className={selectClass}
								>
									<option value="fixed">Fixed</option>
									<option value="percent">% of remainder</option>
								</select>
							)}
							{line.share.type === "fixed" ? (
								<MoneyInput
									label={`Split line ${n} amount`}
									value={line.share.amount}
									currency={names.currency}
									readOnly={readOnly}
									onChange={(amount) =>
										setLine(index, { share: { type: "fixed", amount } })
									}
								/>
							) : (
								<PercentInput
									label={`Split line ${n} percent`}
									basisPoints={line.share.basisPoints}
									readOnly={readOnly}
									onChange={(basisPoints) =>
										setLine(index, { share: { type: "percent", basisPoints } })
									}
								/>
							)}
							<select
								aria-label={`Split line ${n} category`}
								value={line.categoryId}
								disabled={readOnly}
								onChange={(event) =>
									setLine(index, { categoryId: event.target.value })
								}
								className={selectClass}
							>
								<option value="">Pick a Category…</option>
								{[...names.categories].map(([id, name]) => (
									<option key={id} value={id}>
										{name}
									</option>
								))}
							</select>
							<select
								aria-label={`Split line ${n} payee`}
								value={line.payeeId ?? ""}
								disabled={readOnly}
								onChange={(event) =>
									setLine(index, { payeeId: event.target.value || null })
								}
								className={selectClass}
							>
								<option value="">Same Payee</option>
								{[...names.payees].map(([id, name]) => (
									<option key={id} value={id}>
										{name}
									</option>
								))}
							</select>
							{(canShowRuleAttribution(names) ||
								line.attributedUserId !== undefined) && (
								<MemberAttributionSelect
									ariaLabel={`Split line ${n} Member Attribution`}
									members={[...names.members].map(([userId, name]) => ({
										userId,
										name,
									}))}
									value={line.attributedUserId}
									inheritLabel="Same attribution"
									disabled={readOnly}
									onChange={(next) =>
										onChange({
											...split,
											lines: split.lines.map((entry, i) => {
												if (i !== index) return entry;
												if (next === undefined) {
													const { attributedUserId: _omit, ...rest } = entry;
													return rest;
												}
												return { ...entry, attributedUserId: next };
											}),
										})
									}
									className={selectClass}
								/>
							)}
							<Input
								aria-label={`Split line ${n} memo`}
								placeholder="Memo"
								value={line.memo ?? ""}
								readOnly={readOnly}
								onChange={(event) =>
									setLine(index, { memo: event.target.value || null })
								}
								className="h-8 w-32 text-xs"
							/>
							<IdListPicker
								label={`Split line ${n} tags`}
								options={names.tags}
								selected={line.tagIds}
								readOnly={readOnly}
								onChange={(tagIds) => setLine(index, { tagIds })}
							/>
							{!readOnly && (
								<Button
									type="button"
									size="icon-sm"
									variant="ghost"
									aria-label={`Remove split line ${n}`}
									disabled={split.lines.length <= 2}
									onClick={() =>
										onChange({
											...split,
											lines: split.lines.filter((_, i) => i !== index),
										})
									}
								>
									<Trash2 aria-hidden="true" className="size-3.5" />
								</Button>
							)}
						</li>
					);
				})}
			</ol>

			{!readOnly && (
				<Button
					type="button"
					size="sm"
					variant="outline"
					className="h-7 gap-1 text-xs"
					onClick={() =>
						onChange({
							...split,
							lines: [
								...split.lines,
								blankLine(AUTO_SPLIT_MODE_RULES[split.mode].newLineShare()),
							],
						})
					}
				>
					<Plus aria-hidden="true" className="size-3.5" />
					Add split line
				</Button>
			)}

			{errors.length === 0 && (
				<AllocationBar split={split} conditions={conditions} names={names} />
			)}
			{errors.length > 0 && (
				<div
					role="alert"
					className="rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
				>
					{errors.join(" ")}
				</div>
			)}
			{warnings.length > 0 && (
				<output
					aria-label="Auto-Split warning"
					className="block rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-800 dark:text-amber-300"
				>
					{warnings.join(" ")}
				</output>
			)}
			<p className="text-[11px] text-muted-foreground">
				Each line rounds down to whole cents; any leftover goes to the largest
				percent line. Already-split transactions are never re-split.
			</p>
		</fieldset>
	);
}
