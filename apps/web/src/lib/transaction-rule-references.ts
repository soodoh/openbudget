import {
	RULE_ROW_REFERENCE_LABELS,
	type RuleRowReferenceKind,
} from "@/lib/contracts/common";
import type {
	RuleActions,
	RuleClassification,
	RuleCondition,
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

/** Whether the reference names a Payee, Category, Tag or Account row. */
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
 * dropped reference leaves the rule doing less: a list loses the ID (and a
 * criterion whose list empties is removed), Set Payee is removed, Set
 * Category and Convert to Transfer become Unchanged, and a Reviewer or Member
 * Attribution becomes Anyone. An Auto-Split line's Category cannot be dropped,
 * so it keeps its ID.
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
		if (!list) return [condition];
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
						map({ kind: "category", id: line.categoryId, site: "splitLine" }) ??
						line.categoryId,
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
 * `convertToTransfer`, `addTagIds`, and Auto-Split line `categoryId`) keep
 * their IDs so the caller can flag or transition them.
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
		...withoutRemovedMemberWarnings(rule),
	};
}
