import {
	RULE_AMOUNT_COMPARISONS,
	RULE_CONTAINS_OPERATORS,
	RULE_MEMBERSHIP_OPERATORS,
	RULE_TAG_OPERATORS,
	RULE_TEXT_OPERATORS,
	type RuleConditionField,
} from "@/lib/contracts/common";
import {
	createTransactionRuleInput,
	type RuleCondition,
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
		amount: [...RULE_AMOUNT_COMPARISONS, "between"],
		account: RULE_MEMBERSHIP_OPERATORS,
		category: [...RULE_MEMBERSHIP_OPERATORS, "is_uncategorized"],
		memo: [...RULE_CONTAINS_OPERATORS, "is_empty"],
		tags: RULE_TAG_OPERATORS,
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
	const result = createTransactionRuleInput.safeParse(draft);
	if (result.success) return [];
	const issues = new Set<string>();
	for (const issue of result.error.issues) {
		const [section, index] = issue.path;
		if (section === "name") issues.add("Name the rule.");
		else if (section === "conditions" && typeof index === "number")
			issues.add(`Finish condition ${index + 1}.`);
		else if (section === "conditions")
			issues.add("Add at least one condition.");
		else issues.add(issue.message);
	}
	return [...issues];
}

/** Reads the editor target from Settings > Rules search params. */
export function validateRuleEditorSearch(
	search: Record<string, unknown>,
): RuleEditorSearch {
	const result: RuleEditorSearch = {};
	if (typeof search.rule === "string" && search.rule) result.rule = search.rule;
	const draft = transactionRuleDraftSchema.safeParse(search.draft);
	if (search.draft !== undefined && draft.success) result.draft = draft.data;
	return result;
}

export function ruleEditorTargetFromSearch(
	search: RuleEditorSearch,
): RuleEditorTarget | undefined {
	if (search.rule) return { ruleId: search.rule };
	if (search.draft) return { draft: search.draft };
	return undefined;
}
