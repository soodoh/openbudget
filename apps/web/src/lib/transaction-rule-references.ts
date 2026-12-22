import {
	RULE_ROW_REFERENCE_LABELS,
	type RuleRowReferenceKind,
} from "@/lib/contracts/common";
import {
	hasUnresolvedRuleReferences,
	type RuleActions,
	type RuleClassification,
	type RuleCondition,
} from "@/lib/contracts/transaction-rules";

export type { RuleRowReferenceKind };

/** The kinds that name a user rather than a row of the Budget. */
export type RuleUserReferenceKind = "reviewer" | "memberAttribution";

/** The kinds of record a Transaction Rule can name by ID. */
export type RuleReferenceKind = RuleRowReferenceKind | RuleUserReferenceKind;

/**
 * Where a reference sits: an IF criterion's list, a THEN action, or a line of
 * an Auto-Split action.
 */
export type RuleReferenceSite = "condition" | "action" | "splitLine";

/** Whether the reference names a Payee, Category, Tag, Account or Goal row. */
export function isRowReference(
	reference: RuleReference,
): reference is RuleReference & { kind: RuleRowReferenceKind } {
	return (
		reference.kind !== "reviewer" && reference.kind !== "memberAttribution"
	);
}

export interface RuleReference {
	kind: RuleReferenceKind;
	id: string;
	site: RuleReferenceSite;
}

interface RuleReferenceSource {
	conditions: readonly RuleCondition[];
	actions: RuleActions;
}

/**
 * Rewrites one reference: the ID to use instead, or null to drop it. A
 * dropped reference leaves the rule doing less: a list loses the ID (a
 * non-empty criterion whose IDs all map to null is removed, while an
 * already-empty criterion row stays in place as unresolved), Set Payee and
 * Link to Goal are removed, Set Category and Convert to Transfer become
 * Unchanged, and a Reviewer or Member Attribution becomes Anyone. A blank
 * Auto-Split line `categoryId: ""` is already unresolved and is preserved
 * without calling the mapper; a non-blank Auto-Split line `categoryId` keeps
 * its ID when the mapper returns null.
 */
export type RuleReferenceMapper = (reference: RuleReference) => string | null;

/** An IF criterion's ID list and the kind of record it names. */
function conditionList(
	condition: RuleCondition,
): { kind: RuleReferenceKind; ids: string[] } | null {
	if ("payeeIds" in condition)
		return { kind: "payee", ids: condition.payeeIds };
	if ("accountIds" in condition) {
		return { kind: "account", ids: condition.accountIds };
	}
	if ("categoryIds" in condition) {
		return { kind: "category", ids: condition.categoryIds };
	}
	if ("tagIds" in condition) return { kind: "tag", ids: condition.tagIds };
	if ("userIds" in condition) {
		return { kind: "memberAttribution", ids: condition.userIds };
	}
	return null;
}

/** The criterion with its ID list replaced. */
function withConditionIds(
	condition: RuleCondition,
	ids: string[],
): RuleCondition {
	if ("payeeIds" in condition) return { ...condition, payeeIds: ids };
	if ("accountIds" in condition) return { ...condition, accountIds: ids };
	if ("categoryIds" in condition) return { ...condition, categoryIds: ids };
	if ("tagIds" in condition) return { ...condition, tagIds: ids };
	if ("userIds" in condition) return { ...condition, userIds: ids };
	return condition;
}

/** Every ID the rule names, in rule order; repeats are kept. */
export function listRuleReferences(rule: RuleReferenceSource): RuleReference[] {
	const references: RuleReference[] = [];
	mapRuleReferences(rule, (reference) => {
		references.push(reference);
		return reference.id;
	});
	return references;
}

/** The rule's conditions and actions with every reference passed through `map`. */
export function mapRuleReferences(
	rule: RuleReferenceSource,
	map: RuleReferenceMapper,
): { conditions: RuleCondition[]; actions: RuleActions } {
	const mapList = (
		kind: RuleReferenceKind,
		site: RuleReferenceSite,
		ids: readonly string[],
	) => [
		...new Set(
			ids.flatMap((id) => {
				const mapped = map({ kind, id, site });
				return mapped === null ? [] : [mapped];
			}),
		),
	];

	const conditions = rule.conditions.flatMap((condition): RuleCondition[] => {
		const list = conditionList(condition);
		if (!list || list.ids.length === 0) return [condition];
		const ids = mapList(list.kind, "condition", list.ids);
		return ids.length > 0 ? [withConditionIds(condition, ids)] : [];
	});

	const { actions } = rule;
	const next: RuleActions = {
		...actions,
		classification: mapClassification(actions.classification, map, mapList),
		addTagIds: mapList("tag", "action", actions.addTagIds),
		removeTagIds: mapList("tag", "action", actions.removeTagIds),
	};
	if (actions.setPayeeId !== undefined) {
		const setPayeeId = map({
			kind: "payee",
			id: actions.setPayeeId,
			site: "action",
		});
		if (setPayeeId === null) delete next.setPayeeId;
		else next.setPayeeId = setPayeeId;
	}
	if (actions.linkGoalId !== undefined) {
		const linkGoalId = map({
			kind: "goal",
			id: actions.linkGoalId,
			site: "action",
		});
		if (linkGoalId === null) removeGoalLink(next);
		else next.linkGoalId = linkGoalId;
	}
	const review = actions.setReviewStatus;
	if (review?.status === "needs_review" && review.reviewerId !== null) {
		next.setReviewStatus = {
			status: "needs_review",
			reviewerId: map({
				kind: "reviewer",
				id: review.reviewerId,
				site: "action",
			}),
		};
	}
	const attributedId = actions.setMemberAttribution?.userId;
	if (attributedId) {
		next.setMemberAttribution = {
			userId: map({
				kind: "memberAttribution",
				id: attributedId,
				site: "action",
			}),
		};
	}
	return { conditions, actions: next };
}

/** Drops Link to Goal from `actions`: both of its fields, or neither. */
function removeGoalLink(actions: RuleActions): void {
	delete actions.linkGoalId;
	delete actions.goalLinkKind;
}

function mapClassification(
	classification: RuleClassification,
	map: RuleReferenceMapper,
	mapList: (
		kind: RuleReferenceKind,
		site: RuleReferenceSite,
		ids: readonly string[],
	) => string[],
): RuleClassification {
	switch (classification.type) {
		case "unchanged":
			return classification;
		case "setCategory": {
			const categoryId = map({
				kind: "category",
				id: classification.categoryId,
				site: "action",
			});
			return categoryId === null
				? { type: "unchanged" }
				: { type: "setCategory", categoryId };
		}
		case "convertToTransfer": {
			const targetAccountId = map({
				kind: "account",
				id: classification.targetAccountId,
				site: "action",
			});
			return targetAccountId === null
				? { type: "unchanged" }
				: { type: "convertToTransfer", targetAccountId };
		}
		case "autoSplit":
			return {
				...classification,
				lines: classification.lines.map((line) => ({
					...line,
					categoryId:
						line.categoryId === ""
							? ""
							: (map({
									kind: "category",
									id: line.categoryId,
									site: "splitLine",
								}) ?? line.categoryId),
					payeeId:
						line.payeeId === null
							? null
							: map({ kind: "payee", id: line.payeeId, site: "splitLine" }),
					tagIds: mapList("tag", "splitLine", line.tagIds),
					...(typeof line.attributedUserId === "string" && {
						attributedUserId: map({
							kind: "memberAttribution",
							id: line.attributedUserId,
							site: "splitLine",
						}),
					}),
				})),
			};
	}
}

/** The distinct IDs of one kind the rule names. */
export function ruleReferenceIds(
	rule: RuleReferenceSource,
	kind: RuleReferenceKind,
): string[] {
	return [
		...new Set(
			listRuleReferences(rule)
				.filter((reference) => reference.kind === kind)
				.map((reference) => reference.id),
		),
	];
}

/**
 * Strips dead references from slots whose removal leaves the rule's meaning
 * unchanged:
 * - `is` and `has_any` IF criteria when at least one surviving ID remains;
 * - `removeTagIds` THEN actions;
 * - optional Auto-Split line `tagIds` and `payeeId` (`payeeId` → `null`).
 *
 * Non-lossless slots (`is_not`, `has_none`, `has_all`, an `is` or `has_any`
 * criterion that would empty, `setPayeeId`, `setCategory`,
 * `convertToTransfer`, `linkGoalId`, `addTagIds`, and Auto-Split line
 * `categoryId`) keep their IDs so the caller can flag or transition them.
 */
export function pruneLosslessRuleReferences(
	rule: RuleReferenceSource,
	isDead: (reference: { kind: RuleReferenceKind; id: string }) => boolean,
): { conditions: RuleCondition[]; actions: RuleActions; changed: boolean } {
	let changed = false;

	const conditions = rule.conditions.map((condition): RuleCondition => {
		if (condition.operator !== "is" && condition.operator !== "has_any") {
			return condition;
		}
		const list = conditionList(condition);
		if (!list) return condition;
		const kept = list.ids.filter((id) => !isDead({ kind: list.kind, id }));
		if (kept.length === 0 || kept.length === list.ids.length) return condition;
		changed = true;
		return withConditionIds(condition, kept);
	});

	const { actions } = rule;
	const removeTagIds = actions.removeTagIds.filter(
		(id) => !isDead({ kind: "tag", id }),
	);
	let actionsChanged = removeTagIds.length < actions.removeTagIds.length;

	let { classification } = actions;
	if (classification.type === "autoSplit") {
		let splitChanged = false;
		const lines = classification.lines.map((line) => {
			const payeeId =
				line.payeeId !== null && isDead({ kind: "payee", id: line.payeeId })
					? null
					: line.payeeId;
			const tagIds = line.tagIds.filter((id) => !isDead({ kind: "tag", id }));
			if (payeeId === line.payeeId && tagIds.length === line.tagIds.length) {
				return line;
			}
			splitChanged = true;
			return { ...line, payeeId, tagIds };
		});
		if (splitChanged) {
			classification = { ...classification, lines };
			actionsChanged = true;
		}
	}

	if (actionsChanged) changed = true;
	return {
		conditions,
		actions: actionsChanged
			? { ...actions, classification, removeTagIds }
			: actions,
		changed,
	};
}

export interface ReconciledRuleReferences {
	conditions: RuleCondition[];
	actions: RuleActions;
	/** True when any slot (lossless or non-lossless) changed. */
	changed: boolean;
	/** Dead references stripped from non-lossless slots, in rule order. */
	nonLosslessDead: RuleReference[];
}

/**
 * Applies the shared lossless-vs-non-lossless dead-reference policy:
 * 1. Silently prunes lossless slots via `pruneLosslessRuleReferences`.
 * 2. Strips any remaining dead IDs from non-lossless slots (`is_not`,
 *    `has_none`, `has_all`, emptied `is`/`has_any`, `setPayeeId`,
 *    `setCategory`, `convertToTransfer`, `linkGoalId` with its
 *    `goalLinkKind`, `addTagIds`, Auto-Split line `categoryId` → `""`, and
 *    `setMemberAttribution` and Auto-Split line `attributedUserId` → `null`),
 *    preserving empty criterion rows and returning every non-lossless dead reference so
 *    the caller can disable and warn on the rule without retaining dead IDs.
 */
export function reconcileDeadRuleReferences(
	rule: RuleReferenceSource,
	isDead: (reference: { kind: RuleReferenceKind; id: string }) => boolean,
): ReconciledRuleReferences {
	const pruned = pruneLosslessRuleReferences(rule, isDead);
	const nonLosslessDead: RuleReference[] = [];

	const conditions = pruned.conditions.map((condition): RuleCondition => {
		const list = conditionList(condition);
		if (!list) return condition;
		const kept: string[] = [];
		for (const id of list.ids) {
			if (isDead({ kind: list.kind, id })) {
				nonLosslessDead.push({ kind: list.kind, id, site: "condition" });
			} else {
				kept.push(id);
			}
		}
		return kept.length === list.ids.length
			? condition
			: withConditionIds(condition, kept);
	});

	const actions = pruned.actions;
	let actionsChanged = false;
	const nextActions: RuleActions = { ...actions };

	if (
		actions.setPayeeId !== undefined &&
		isDead({ kind: "payee", id: actions.setPayeeId })
	) {
		nonLosslessDead.push({
			kind: "payee",
			id: actions.setPayeeId,
			site: "action",
		});
		delete nextActions.setPayeeId;
		actionsChanged = true;
	}

	if (
		actions.linkGoalId !== undefined &&
		isDead({ kind: "goal", id: actions.linkGoalId })
	) {
		nonLosslessDead.push({
			kind: "goal",
			id: actions.linkGoalId,
			site: "action",
		});
		removeGoalLink(nextActions);
		actionsChanged = true;
	}

	const { classification } = actions;
	if (
		classification.type === "setCategory" &&
		isDead({ kind: "category", id: classification.categoryId })
	) {
		nonLosslessDead.push({
			kind: "category",
			id: classification.categoryId,
			site: "action",
		});
		nextActions.classification = { type: "unchanged" };
		actionsChanged = true;
	} else if (
		classification.type === "convertToTransfer" &&
		isDead({ kind: "account", id: classification.targetAccountId })
	) {
		nonLosslessDead.push({
			kind: "account",
			id: classification.targetAccountId,
			site: "action",
		});
		nextActions.classification = { type: "unchanged" };
		actionsChanged = true;
	} else if (classification.type === "autoSplit") {
		let splitChanged = false;
		const lines = classification.lines.map((line) => {
			let next = line;
			if (
				line.categoryId !== "" &&
				isDead({ kind: "category", id: line.categoryId })
			) {
				nonLosslessDead.push({
					kind: "category",
					id: line.categoryId,
					site: "splitLine",
				});
				splitChanged = true;
				next = { ...next, categoryId: "" };
			}
			if (
				typeof line.attributedUserId === "string" &&
				isDead({ kind: "memberAttribution", id: line.attributedUserId })
			) {
				nonLosslessDead.push({
					kind: "memberAttribution",
					id: line.attributedUserId,
					site: "splitLine",
				});
				splitChanged = true;
				next = { ...next, attributedUserId: null };
			}
			return next;
		});
		if (splitChanged) {
			nextActions.classification = { ...classification, lines };
			actionsChanged = true;
		}
	}

	const keptAddTagIds: string[] = [];
	for (const id of actions.addTagIds) {
		if (isDead({ kind: "tag", id })) {
			nonLosslessDead.push({ kind: "tag", id, site: "action" });
		} else {
			keptAddTagIds.push(id);
		}
	}
	if (keptAddTagIds.length !== actions.addTagIds.length) {
		nextActions.addTagIds = keptAddTagIds;
		actionsChanged = true;
	}

	const attributedId = actions.setMemberAttribution?.userId;
	if (attributedId && isDead({ kind: "memberAttribution", id: attributedId })) {
		nonLosslessDead.push({
			kind: "memberAttribution",
			id: attributedId,
			site: "action",
		});
		nextActions.setMemberAttribution = { userId: null };
		actionsChanged = true;
	}

	return {
		conditions,
		actions: actionsChanged ? nextActions : actions,
		changed: pruned.changed || nonLosslessDead.length > 0,
		nonLosslessDead,
	};
}

/** The Needs Attention message placed on rules naming a deleted Budget row. */
export function deletedRowRuleWarning(
	kind: RuleRowReferenceKind,
	name: string,
): string {
	return `${RULE_ROW_REFERENCE_LABELS[kind]} "${name}" was deleted.`;
}

/** The Needs Attention message placed on rules naming a member who left the Budget. */
export function removedMemberRuleWarning(memberName: string): string {
	return `Member "${memberName}" was removed from this Budget.`;
}

/** The Needs Attention message placed on rules naming a Reviewer demoted to Viewer. */
export function demotedMemberRuleWarning(memberName: string): string {
	return `Member "${memberName}" is now a Viewer and cannot be a Reviewer.`;
}

/** Appended by `fallBackRulesNamingMember` when dropping a member criterion widens the rule. */
export const WIDENED_MEMBER_RULE_WARNING =
	"The rule is off because its criteria named this member.";

const MEMBER_RULE_WARNING_RE =
	/(?:^|(?<=\s))Member "[\s\S]*?" (?:was removed from this Budget|is now a Viewer and cannot be a Reviewer)\.(?:\s+The rule is off because its criteria named this member\.)?\s*/g;

/**
 * Strips warnings placed by `fallBackRulesNamingMember` (including its
 * widened-criteria suffix), clearing `hasWarning` when no other warning text
 * remains. Used when user references are scrubbed to Anyone/Shared on export
 * and restore so removed source member names and stale broken-reference flags
 * don't carry over.
 */
export function withoutRemovedMemberWarnings(warning: {
	hasWarning: boolean;
	warningMessage: string | null;
}): { hasWarning: boolean; warningMessage: string | null } {
	const { hasWarning, warningMessage } = warning;
	if (warningMessage === null) return { hasWarning, warningMessage };
	const replaced = warningMessage.replace(MEMBER_RULE_WARNING_RE, "");
	if (replaced === warningMessage) return { hasWarning, warningMessage };
	const remaining = replaced.trim();
	return remaining.length > 0
		? { hasWarning, warningMessage: remaining }
		: { hasWarning: false, warningMessage: null };
}

/** Fallback warning when stripping removed-member text leaves an unresolved rule with no message. */
export const UNRESOLVED_RULE_REFERENCES_WARNING =
	"This rule has unresolved references and must be fixed before it can run.";

/**
 * Strips removed-member warnings like `withoutRemovedMemberWarnings`, while
 * preserving `hasWarning: true` (with an explanatory message) whenever `rule`
 * still holds unresolved blank reference slots. Shared by Backup export and
 * Migration Import commit.
 */
export function withoutRemovedMemberWarningsForRule(
	warning: {
		hasWarning: boolean;
		warningMessage: string | null;
	},
	rule: RuleReferenceSource,
): { hasWarning: boolean; warningMessage: string | null } {
	const stripped = withoutRemovedMemberWarnings(warning);
	if (stripped.hasWarning || !hasUnresolvedRuleReferences(rule)) {
		return stripped;
	}
	return {
		hasWarning: true,
		warningMessage:
			stripped.warningMessage ?? UNRESOLVED_RULE_REFERENCES_WARNING,
	};
}

/**
 * Scrubs a Transaction Rule's user references (`reviewer` → Anyone,
 * `memberAttribution` → Shared, `memberAttribution` criteria removed) and
 * strips removed-member warnings.
 *
 * Returns `null` when no criteria remain (a rule that matched only on
 * `memberAttribution`, or whose sole `memberAttribution` criterion was already
 * emptied by `fallBackRulesNamingMember`). When removing a `memberAttribution`
 * criterion leaves other criteria behind, the widened rule is switched off
 * (`enabled: false`) so it cannot match more rows than before.
 */
export function scrubRuleUserReferences<
	T extends RuleReferenceSource & {
		enabled: boolean;
		hasWarning: boolean;
		warningMessage: string | null;
	},
>(rule: T): T | null {
	const mapped = mapRuleReferences(rule, (reference) =>
		isRowReference(reference) ? reference.id : null,
	);
	if (mapped.conditions.length === 0) return null;
	const widened = mapped.conditions.length < rule.conditions.length;
	return {
		...rule,
		...mapped,
		...(widened && { enabled: false }),
		...withoutRemovedMemberWarningsForRule(rule, mapped),
	};
}
