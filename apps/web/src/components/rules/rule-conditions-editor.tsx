import { Plus, Trash2 } from "lucide-react";
import { MoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	RULE_AMOUNT_DIRECTION_LABELS,
	RULE_AMOUNT_DIRECTIONS,
	RULE_CONDITION_FIELD_LABELS,
	RULE_CONDITION_FIELDS,
	RULE_OPERATOR_LABELS,
	RULE_UNSET_REFERENCE_LABEL,
	type RuleAmountDirection,
	type RuleConditionField,
} from "@/lib/contracts/common";
import type { RuleCondition } from "@/lib/contracts/transaction-rules";
import {
	canShowRuleAttribution,
	type RuleNames,
} from "@/lib/transaction-rule-summary";
import {
	blankCondition,
	operatorsFor,
	type RuleConditionOperator,
	withOperator,
} from "./rule-editor-draft";
import { IdListPicker, selectClass } from "./rule-editor-fields";

function operatorLabel(operator: RuleConditionOperator) {
	return operator in RULE_OPERATOR_LABELS
		? RULE_OPERATOR_LABELS[operator as keyof typeof RULE_OPERATOR_LABELS]
		: operator;
}

/** The IF half of the rule editor: every criterion must match (AND). */
export function RuleConditionsEditor({
	conditions,
	names,
	readOnly,
	onChange,
}: {
	conditions: RuleCondition[];
	names: RuleNames;
	readOnly: boolean;
	onChange: (conditions: RuleCondition[]) => void;
}) {
	const replace = (index: number, next: RuleCondition) =>
		onChange(conditions.map((c, i) => (i === index ? next : c)));
	return (
		<section aria-labelledby="rule-if" className="space-y-2">
			<div className="flex items-center justify-between">
				<h3
					id="rule-if"
					className="text-xs font-semibold tracking-wide text-blue-700 uppercase dark:text-blue-300"
				>
					If all conditions match
				</h3>
				{!readOnly && (
					<Button
						type="button"
						size="sm"
						variant="outline"
						className="h-7 gap-1 text-xs"
						onClick={() =>
							onChange([...conditions, blankCondition("originalStatement")])
						}
					>
						<Plus aria-hidden="true" className="size-3" />
						Add Condition
					</Button>
				)}
			</div>
			<ol className="space-y-1.5">
				{conditions.map((condition, index) => (
					<RuleConditionRow
						// Conditions have no IDs; position is their identity.
						// biome-ignore lint/suspicious/noArrayIndexKey: see above
						key={index}
						index={index}
						condition={condition}
						names={names}
						readOnly={readOnly}
						onChange={(next) => replace(index, next)}
						onRemove={
							conditions.length > 1
								? () => onChange(conditions.filter((_, i) => i !== index))
								: undefined
						}
					/>
				))}
			</ol>
		</section>
	);
}

function RuleConditionRow({
	index,
	condition,
	names,
	readOnly,
	onChange,
	onRemove,
}: {
	index: number;
	condition: RuleCondition;
	names: RuleNames;
	readOnly: boolean;
	onChange: (condition: RuleCondition) => void;
	onRemove?: () => void;
}) {
	const field: RuleConditionField = condition.field;
	// Member Attribution is offered when enabled on the Budget, or where a rule already uses it.
	const fieldOptions: readonly RuleConditionField[] =
		canShowRuleAttribution(names) || field === "memberAttribution"
			? [...RULE_CONDITION_FIELDS, "memberAttribution"]
			: RULE_CONDITION_FIELDS;
	const label = `Condition ${index + 1}`;
	return (
		<li
			aria-label={label}
			className="flex flex-wrap items-center gap-1.5 rounded-lg border bg-card px-2.5 py-2"
		>
			<input
				type="checkbox"
				aria-label={`Use ${label}`}
				checked={condition.enabled}
				disabled={readOnly}
				onChange={(event) =>
					onChange({ ...condition, enabled: event.target.checked })
				}
				className="size-3.5"
			/>
			<select
				aria-label={`${label} field`}
				value={field}
				disabled={readOnly}
				onChange={(event) => {
					const next = event.target.value as RuleConditionField;
					onChange({
						...blankCondition(next),
						enabled: condition.enabled,
					});
				}}
				className={selectClass}
			>
				{fieldOptions.map((f) => (
					<option key={f} value={f}>
						{RULE_CONDITION_FIELD_LABELS[f]}
					</option>
				))}
			</select>
			{condition.field === "amount" && (
				<select
					aria-label={`${label} direction`}
					value={condition.direction}
					disabled={readOnly}
					onChange={(event) =>
						onChange({
							...condition,
							direction: event.target.value as RuleAmountDirection,
						})
					}
					className={selectClass}
				>
					{RULE_AMOUNT_DIRECTIONS.map((direction) => (
						<option key={direction} value={direction}>
							{RULE_AMOUNT_DIRECTION_LABELS[direction]}
						</option>
					))}
				</select>
			)}
			<select
				aria-label={`${label} operator`}
				value={condition.operator}
				disabled={readOnly}
				onChange={(event) =>
					onChange(
						withOperator(
							condition,
							event.target.value as RuleConditionOperator,
						),
					)
				}
				className={selectClass}
			>
				{operatorsFor(field).map((operator) => (
					<option key={operator} value={operator}>
						{operatorLabel(operator)}
					</option>
				))}
			</select>
			<ConditionValue
				label={label}
				condition={condition}
				names={names}
				readOnly={readOnly}
				onChange={onChange}
			/>
			{onRemove && !readOnly && (
				<Button
					type="button"
					size="icon-sm"
					variant="ghost"
					aria-label={`Remove ${label}`}
					className="ml-auto text-muted-foreground hover:text-destructive"
					onClick={onRemove}
				>
					<Trash2 aria-hidden="true" className="size-3.5" />
				</Button>
			)}
		</li>
	);
}

function ConditionValue({
	label,
	condition,
	names,
	readOnly,
	onChange,
}: {
	label: string;
	condition: RuleCondition;
	names: RuleNames;
	readOnly: boolean;
	onChange: (condition: RuleCondition) => void;
}) {
	if ("value" in condition) {
		return (
			<Input
				aria-label={`${label} value`}
				value={condition.value}
				readOnly={readOnly}
				placeholder="Text to match"
				onChange={(event) =>
					onChange({ ...condition, value: event.target.value })
				}
				className="h-8 min-w-40 flex-1 text-xs"
			/>
		);
	}
	const picker = (options: ReadonlyMap<string, string>, ids: string[]) => ({
		label: `${label} value`,
		options,
		selected: ids,
		readOnly,
		emptyLabel: RULE_UNSET_REFERENCE_LABEL,
	});
	switch (condition.field) {
		case "payee":
			return "payeeIds" in condition ? (
				<IdListPicker
					{...picker(names.payees, condition.payeeIds)}
					onChange={(payeeIds) => onChange({ ...condition, payeeIds })}
				/>
			) : null;
		case "account":
			return (
				<IdListPicker
					{...picker(names.accounts, condition.accountIds)}
					onChange={(accountIds) => onChange({ ...condition, accountIds })}
				/>
			);
		case "category":
			return "categoryIds" in condition ? (
				<IdListPicker
					{...picker(names.categories, condition.categoryIds)}
					onChange={(categoryIds) => onChange({ ...condition, categoryIds })}
				/>
			) : null;
		case "tags":
			return (
				<IdListPicker
					{...picker(names.tags, condition.tagIds)}
					onChange={(tagIds) => onChange({ ...condition, tagIds })}
				/>
			);
		case "memberAttribution":
			return (
				<IdListPicker
					{...picker(names.members, condition.userIds)}
					onChange={(userIds) => onChange({ ...condition, userIds })}
				/>
			);
		case "amount":
			return condition.operator === "between" ? (
				<span className="flex items-center gap-1 text-xs">
					<MoneyInput
						label={`${label} minimum`}
						value={condition.min}
						currency={names.currency}
						readOnly={readOnly}
						onChange={(min) => onChange({ ...condition, min })}
					/>
					and
					<MoneyInput
						label={`${label} maximum`}
						value={condition.max}
						currency={names.currency}
						readOnly={readOnly}
						onChange={(max) => onChange({ ...condition, max })}
					/>
				</span>
			) : (
				<MoneyInput
					label={`${label} amount`}
					value={condition.amount}
					currency={names.currency}
					readOnly={readOnly}
					onChange={(amount) => onChange({ ...condition, amount })}
				/>
			);
		default:
			return null;
	}
}
