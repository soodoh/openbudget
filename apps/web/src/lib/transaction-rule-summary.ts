import {
	type BudgetMode,
	goalModeRefusal,
	NO_GOAL_LABEL,
	RULE_AMOUNT_DIRECTION_LABELS,
	RULE_MEMO_MODE_LABELS,
	RULE_OPERATOR_LABELS,
	RULE_UNSET_CATEGORY_LABEL,
	RULE_UNSET_REFERENCE_LABEL,
	SHARED_ATTRIBUTION_FILTER,
	TRANSACTION_HIDE_ACTION_LABELS,
	TRANSACTION_UNHIDE_ACTION_LABELS,
	type TransactionRuleFilter,
} from "@/lib/contracts/common";
import {
	goalLinkLabel,
	goalLinkOf,
	type LinkableGoal,
} from "@/lib/contracts/goals";
import type {
	RuleActions,
	RuleCondition,
	RulePreviewSnapshot,
	TransactionRuleDto,
} from "@/lib/contracts/transaction-rules";
import { formatCurrency } from "@/lib/currency";

/** Display names for the IDs a Transaction Rule stores. */
export interface RuleNames {
	payees: ReadonlyMap<string, string>;
	accounts: ReadonlyMap<string, string>;
	categories: ReadonlyMap<string, string>;
	tags: ReadonlyMap<string, string>;
	/** Every member: any of them can hold Member Attribution. */
	members: ReadonlyMap<string, string>;
	/** Owner and Editor members, who can be a Reviewer; `members` when absent. */
	reviewers?: ReadonlyMap<string, string>;
	/** Whether Member Attribution controls show (shared Budget or `showAttributionOnSolo`). */
	showAttribution?: boolean;
	/** Every Goal, archived ones included; only a Forecast Mode Budget has any. */
	goals?: readonly LinkableGoal[];
	currency: string;
	mode: BudgetMode;
}

/** Whether Member Attribution rule controls should be offered for `names`. */
export function canShowRuleAttribution(names: RuleNames): boolean {
	return names.showAttribution ?? names.members.size > 1;
}

/** Whether Link to Goal shows: account-backed Goals are Forecast Mode only. */
export function canShowRuleGoalLink(names: RuleNames): boolean {
	return goalModeRefusal(names.mode) === null;
}

/**
 * The Goal link a preview or X-Ray snapshot has, e.g. `Spend from Goal: Japan
 * Trip`. An Auto-Split gives all its lines the row's link, so the first linked
 * line speaks for them. A row split before the cascade comes without its lines,
 * so the label says where its links are rather than that it has none.
 */
export function snapshotGoalLinkLabel(
	snapshot: RulePreviewSnapshot,
	names: RuleNames,
): string {
	if (snapshot.isSplit && !snapshot.splitLines) {
		return "Set on each split line";
	}
	const link = [snapshot, ...(snapshot.splitLines ?? [])]
		.map(goalLinkOf)
		.find((found) => found !== null);
	return link ? goalLinkLabel(link, names.goals ?? []) : NO_GOAL_LABEL;
}

function namesOf(
	ids: readonly string[],
	names: ReadonlyMap<string, string>,
	missing: string,
) {
	if (ids.length === 0) return RULE_UNSET_REFERENCE_LABEL;
	return ids.map((id) => names.get(id) ?? missing).join(", ");
}

/** One IF criterion as a sentence fragment, e.g. `Payee is Blue Bottle`. */
export function describeRuleCondition(
	condition: RuleCondition,
	names: RuleNames,
): string {
	switch (condition.field) {
		case "originalStatement":
			return `Original Statement ${RULE_OPERATOR_LABELS[condition.operator]} "${condition.value}"`;
		case "payee":
			return "payeeIds" in condition
				? `Payee ${RULE_OPERATOR_LABELS[condition.operator]} ${namesOf(condition.payeeIds, names.payees, "Unknown Payee")}`
				: `Payee ${RULE_OPERATOR_LABELS[condition.operator]} "${condition.value}"`;
		case "amount": {
			const subject = RULE_AMOUNT_DIRECTION_LABELS[condition.direction];
			const money = (value: number) => formatCurrency(value, names.currency);
			return condition.operator === "between"
				? `${subject} between ${money(condition.min)} and ${money(condition.max)}`
				: `${subject} ${condition.operator} ${money(condition.amount)}`;
		}
		case "account":
			return `Account ${RULE_OPERATOR_LABELS[condition.operator]} ${namesOf(condition.accountIds, names.accounts, "Unknown Account")}`;
		case "category":
			return condition.operator === "is_uncategorized"
				? `Category ${RULE_OPERATOR_LABELS[condition.operator]}`
				: `Category ${RULE_OPERATOR_LABELS[condition.operator]} ${namesOf(condition.categoryIds, names.categories, "Unknown Category")}`;
		case "memo":
			return condition.operator === "is_empty"
				? `Memo ${RULE_OPERATOR_LABELS[condition.operator]}`
				: `Memo ${RULE_OPERATOR_LABELS[condition.operator]} "${condition.value}"`;
		case "tags":
			return `Tags ${RULE_OPERATOR_LABELS[condition.operator]} ${namesOf(condition.tagIds, names.tags, "Unknown Tag")}`;
		case "memberAttribution":
			return `Member ${RULE_OPERATOR_LABELS[condition.operator]} ${namesOf(condition.userIds, names.members, "Unknown member")}`;
	}
}

/** The enabled IF criteria, joined with `&`. */
export function describeRuleConditions(
	conditions: readonly RuleCondition[],
	names: RuleNames,
): string {
	return conditions
		.filter((condition) => condition.enabled)
		.map((condition) => describeRuleCondition(condition, names))
		.join(" & ");
}

/** Each THEN action as a short phrase, in the order the cascade applies them. */
export function describeRuleActions(
	actions: RuleActions,
	names: RuleNames,
): string[] {
	const parts: string[] = [];
	if (actions.setPayeeId !== undefined) {
		parts.push(
			`Payee → ${names.payees.get(actions.setPayeeId) ?? "Unknown Payee"}`,
		);
	} else if (actions.setPayeeName !== undefined) {
		parts.push(`Payee → "${actions.setPayeeName}"`);
	}
	const classification = actions.classification;
	switch (classification.type) {
		case "setCategory":
			parts.push(
				`Category → ${names.categories.get(classification.categoryId) ?? "Unknown Category"}`,
			);
			break;
		case "convertToTransfer":
			parts.push(
				`Convert to Transfer ↔ ${names.accounts.get(classification.targetAccountId) ?? "Unknown Account"}`,
			);
			break;
		case "autoSplit":
			parts.push(
				`Auto-Split (${classification.lines
					.map((line) => {
						const share =
							line.share.type === "percent"
								? `${line.share.basisPoints / 100}%`
								: formatCurrency(line.share.amount, names.currency);
						const categoryName =
							line.categoryId === ""
								? RULE_UNSET_CATEGORY_LABEL
								: (names.categories.get(line.categoryId) ?? "Unknown Category");
						const attribution =
							line.attributedUserId === undefined
								? ""
								: ` [${
										line.attributedUserId === null
											? "Shared"
											: (names.members.get(line.attributedUserId) ??
												"Unknown member")
									}]`;
						return `${share} ${categoryName}${attribution}`;
					})
					.join(" / ")})`,
			);
			break;
		case "unchanged":
			break;
	}
	const goalLink = goalLinkOf({
		goalId: actions.linkGoalId,
		goalLinkKind: actions.goalLinkKind,
	});
	if (goalLink && canShowRuleGoalLink(names)) {
		parts.push(`Link to Goal → ${goalLinkLabel(goalLink, names.goals ?? [])}`);
	}
	if (actions.addTagIds.length > 0) {
		parts.push(`+Tag ${namesOf(actions.addTagIds, names.tags, "Unknown Tag")}`);
	}
	if (actions.removeTagIds.length > 0) {
		parts.push(
			`−Tag ${namesOf(actions.removeTagIds, names.tags, "Unknown Tag")}`,
		);
	}
	if (actions.setMemo) {
		parts.push(
			`Memo (${RULE_MEMO_MODE_LABELS[actions.setMemo.mode]}) "${actions.setMemo.text}"`,
		);
	}
	if (actions.setHidden !== undefined) {
		parts.push(
			(actions.setHidden
				? TRANSACTION_HIDE_ACTION_LABELS
				: TRANSACTION_UNHIDE_ACTION_LABELS)[names.mode],
		);
	}
	if (actions.setMemberAttribution) {
		const { userId } = actions.setMemberAttribution;
		parts.push(
			`Member Attribution → ${
				userId === null
					? "Shared"
					: (names.members.get(userId) ?? "Unknown member")
			}`,
		);
	}
	if (actions.setReviewStatus?.status === "reviewed") {
		parts.push("Mark Reviewed");
	} else if (actions.setReviewStatus) {
		const { reviewerId } = actions.setReviewStatus;
		parts.push(
			`Needs Review (${
				reviewerId === null
					? "Anyone"
					: (names.members.get(reviewerId) ?? "Unknown Reviewer")
			})`,
		);
	}
	return parts;
}

/** Whether a rule belongs under a Settings > Rules quick filter. */
export function ruleMatchesFilter(
	rule: Pick<TransactionRuleDto, "actions" | "stopProcessing" | "hasWarning">,
	filter: TransactionRuleFilter,
): boolean {
	switch (filter) {
		case "all":
			return true;
		case "auto_splits":
			return rule.actions.classification.type === "autoSplit";
		case "transfers":
			return rule.actions.classification.type === "convertToTransfer";
		case "stop_gates":
			return rule.stopProcessing;
		case "needs_attention":
			return rule.hasWarning;
	}
}

/**
 * Whether a rule names the Member Attribution `filter` picks: a criterion
 * listing the member, Set Member Attribution, or an Auto-Split line's
 * attribution. `""` matches every rule; `shared` matches a rule that sets
 * Shared (on the row or on a split line).
 */
export function ruleMatchesAttributionFilter(
	rule: Pick<TransactionRuleDto, "conditions" | "actions">,
	filter: string,
): boolean {
	if (filter === "") return true;
	const target = filter === SHARED_ATTRIBUTION_FILTER ? null : filter;
	if (
		rule.conditions.some(
			(condition) =>
				condition.field === "memberAttribution" &&
				target !== null &&
				condition.userIds.includes(target),
		)
	) {
		return true;
	}
	const { setMemberAttribution, classification } = rule.actions;
	if (setMemberAttribution && setMemberAttribution.userId === target)
		return true;
	return (
		classification.type === "autoSplit" &&
		classification.lines.some(
			(line) =>
				line.attributedUserId !== undefined && line.attributedUserId === target,
		)
	);
}
