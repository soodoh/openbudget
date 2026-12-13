import { autoSplitRuleIssues } from "@/lib/auto-split";
import {
	RULE_AMOUNT_COMPARISONS,
	RULE_AMOUNT_RANGE_OPERATORS,
	RULE_CATEGORY_STATE_OPERATORS,
	RULE_CONDITION_FIELDS,
	RULE_CONTAINS_OPERATORS,
	RULE_MEMBERSHIP_OPERATORS,
	RULE_MEMO_STATE_OPERATORS,
	RULE_TAG_OPERATORS,
	RULE_TEXT_OPERATORS,
	type RuleConditionField,
} from "@/lib/contracts/common";
import {
	createTransactionRuleInput,
	type RuleCondition,
	ruleConditionSchema,
	type TransactionRuleDraft,
	type TransactionRuleDto,
	transactionRuleDraftSchema,
} from "@/lib/contracts/transaction-rules";

/**
 * What the rule editor opens on: a saved rule, or a new rule that may come
 * pre-filled (Quick Rule's "Open in Studio…", Payee settings shortcuts).
 */
export type RuleEditorTarget =
	| { ruleId: string }
	| { draft: TransactionRuleDraft };

/** Settings > Rules search params that open the editor on page load. */
export interface RuleEditorSearch {
	/** A saved rule's ID. */
	rule?: string;
	/** A new rule, pre-filled. */
	draft?: TransactionRuleDraft;
}

export type RuleConditionOperator = RuleCondition["operator"];

const OPERATORS: Record<RuleConditionField, readonly RuleConditionOperator[]> =
	{
		originalStatement: RULE_TEXT_OPERATORS,
		payee: [...RULE_MEMBERSHIP_OPERATORS, ...RULE_CONTAINS_OPERATORS],
		amount: [...RULE_AMOUNT_COMPARISONS, ...RULE_AMOUNT_RANGE_OPERATORS],
		account: RULE_MEMBERSHIP_OPERATORS,
		category: [...RULE_MEMBERSHIP_OPERATORS, ...RULE_CATEGORY_STATE_OPERATORS],
		memo: [...RULE_CONTAINS_OPERATORS, ...RULE_MEMO_STATE_OPERATORS],
		tags: RULE_TAG_OPERATORS,
		memberAttribution: RULE_MEMBERSHIP_OPERATORS,
	};

/** The operators an IF criterion offers. */
export function operatorsFor(
	field: RuleConditionField,
): readonly RuleConditionOperator[] {
	return OPERATORS[field];
}

/** A criterion on `field` with its first operator and nothing filled in. */
export function blankCondition(field: RuleConditionField): RuleCondition {
	return withOperator(
		{ field: "memo", enabled: true, operator: "is_empty" },
		OPERATORS[field][0],
		field,
	);
}

/**
 * Switches a criterion's field or operator, keeping whatever value still fits
 * the new shape (text, IDs, or amounts).
 */
export function withOperator(
	condition: RuleCondition,
	operator: RuleConditionOperator,
	field: RuleConditionField = condition.field as RuleConditionField,
): RuleCondition {
	const enabled = condition.enabled;
	const text = "value" in condition ? condition.value : "";
	const ids = (key: string) =>
		condition.field === field && key in condition
			? ((condition as unknown as Record<string, string[]>)[key] ?? [])
			: [];
	switch (field) {
		case "originalStatement":
			return {
				field,
				enabled,
				operator: operator as (typeof RULE_TEXT_OPERATORS)[number],
				value: text,
			};
		case "payee":
			return operator === "is" || operator === "is_not"
				? { field, enabled, operator, payeeIds: ids("payeeIds") }
				: {
						field,
						enabled,
						operator: operator as (typeof RULE_CONTAINS_OPERATORS)[number],
						value: text,
					};
		case "amount": {
			const direction =
				condition.field === "amount" ? condition.direction : "outflow";
			const amount =
				condition.field !== "amount"
					? 0
					: condition.operator === "between"
						? condition.min
						: condition.amount;
			const max =
				condition.field === "amount" && condition.operator === "between"
					? condition.max
					: amount;
			return operator === "between"
				? { field, enabled, direction, operator, min: amount, max }
				: {
						field,
						enabled,
						direction,
						operator: operator as (typeof RULE_AMOUNT_COMPARISONS)[number],
						amount,
					};
		}
		case "account":
			return {
				field,
				enabled,
				operator: operator as (typeof RULE_MEMBERSHIP_OPERATORS)[number],
				accountIds: ids("accountIds"),
			};
		case "category":
			return operator === "is_uncategorized"
				? { field, enabled, operator }
				: {
						field,
						enabled,
						operator: operator as (typeof RULE_MEMBERSHIP_OPERATORS)[number],
						categoryIds: ids("categoryIds"),
					};
		case "memo":
			return operator === "is_empty"
				? { field, enabled, operator }
				: {
						field,
						enabled,
						operator: operator as (typeof RULE_CONTAINS_OPERATORS)[number],
						value: text,
					};
		case "tags":
			return {
				field,
				enabled,
				operator: operator as (typeof RULE_TAG_OPERATORS)[number],
				tagIds: ids("tagIds"),
			};
		case "memberAttribution":
			return {
				field,
				enabled,
				operator: operator as (typeof RULE_MEMBERSHIP_OPERATORS)[number],
				userIds: ids("userIds"),
			};
	}
}

const EMPTY_ACTIONS: TransactionRuleDraft["actions"] = {
	classification: { type: "unchanged" },
	addTagIds: [],
	removeTagIds: [],
};

/** A new rule: unnamed, with one empty Original Statement criterion. */
export function newRuleDraft(): TransactionRuleDraft {
	return {
		name: "",
		enabled: true,
		stopProcessing: false,
		conditions: [blankCondition("originalStatement")],
		actions: EMPTY_ACTIONS,
	};
}

/**
 * Builds a pre-filled new rule from a partial one, for links that open the
 * editor (e.g. `{ actions: { setPayeeId } }`). Missing parts get defaults.
 */
export function ruleDraft(
	partial: Partial<Omit<TransactionRuleDraft, "actions">> & {
		actions?: Partial<TransactionRuleDraft["actions"]>;
	} = {},
): TransactionRuleDraft {
	const draft = newRuleDraft();
	return {
		...draft,
		...partial,
		conditions: partial.conditions ?? draft.conditions,
		actions: { ...EMPTY_ACTIONS, ...partial.actions },
	};
}

export function draftFromRule(rule: TransactionRuleDto): TransactionRuleDraft {
	return {
		name: rule.name,
		enabled: rule.enabled,
		stopProcessing: rule.stopProcessing,
		conditions: rule.conditions,
		actions: rule.actions,
	};
}

/** Why a draft can't be saved or previewed yet; empty when it can. */
export function ruleDraftIssues(draft: TransactionRuleDraft): string[] {
	const autoSplitErrors = autoSplitRuleIssues(
		draft.conditions,
		draft.actions.classification,
	).errors;
	const result = createTransactionRuleInput.safeParse(draft);
	if (result.success) return autoSplitErrors;
	const issues = new Set<string>();
	for (const issue of result.error.issues) {
		const [section, index, part] = issue.path;
		if (section === "name") issues.add("Name the rule.");
		else if (
			section === "actions" &&
			index === "classification" &&
			part === "lines"
		)
			issues.add("Pick a Category for every Auto-Split line.");
		else if (section === "conditions" && typeof index === "number")
			issues.add(`Finish condition ${index + 1}.`);
		else if (section === "conditions")
			issues.add("Add at least one condition.");
		else issues.add(issue.message);
	}
	for (const error of autoSplitErrors) issues.add(error);
	return [...issues];
}

/** Reads the editor target from Settings > Rules search params. */
export function validateRuleEditorSearch(
	search: Record<string, unknown>,
): RuleEditorSearch {
	const result: RuleEditorSearch = {};
	if (typeof search.rule === "string" && search.rule) result.rule = search.rule;
	const draft = parseDraftSearch(search.draft);
	if (draft) result.draft = draft;
	return result;
}

/**
 * A pre-filled draft may still hold blank criteria (e.g. from `ruleDraft`),
 * which the strict rule schema rejects; keep those as typed blanks.
 */
function parseDraftSearch(value: unknown): TransactionRuleDraft | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const raw = value as { conditions?: unknown };
	const conditions = Array.isArray(raw.conditions) ? raw.conditions : [];
	const parsed = transactionRuleDraftSchema.safeParse({
		...raw,
		conditions: [],
	});
	if (!parsed.success) return undefined;
	const kept = conditions.flatMap((condition): RuleCondition[] => {
		const strict = ruleConditionSchema.safeParse(condition);
		if (strict.success) return [strict.data];
		const field = (condition as { field?: unknown })?.field;
		return RULE_CONDITION_FIELDS.some((f) => f === field) &&
			JSON.stringify(condition) ===
				JSON.stringify(blankCondition(field as RuleConditionField))
			? [blankCondition(field as RuleConditionField)]
			: [];
	});
	return {
		...parsed.data,
		conditions: kept.length > 0 ? kept : [blankCondition("originalStatement")],
	};
}

export function ruleEditorTargetFromSearch(
	search: RuleEditorSearch,
): RuleEditorTarget | undefined {
	if (search.rule) return { ruleId: search.rule };
	if (search.draft) return { draft: search.draft };
	return undefined;
}
