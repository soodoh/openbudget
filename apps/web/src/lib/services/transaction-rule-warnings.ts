import { eq } from "drizzle-orm";
import { transactionRule } from "@/db/schema";
import type {
	RuleActions,
	RuleCondition,
} from "@/lib/contracts/transaction-rules";
import type { DbExecutor } from "@/lib/services/payee-service";
import {
	deletedRowRuleWarning,
	isRowReference,
	listRuleReferences,
	pruneLosslessRuleReferences,
	type RuleReferenceKind,
	type RuleRowReferenceKind,
	removedMemberRuleWarning,
	ruleReferenceIds,
} from "@/lib/transaction-rule-references";

function repointRuleCategory(
	rule: { conditions: RuleCondition[]; actions: RuleActions },
	fromCategoryId: string,
	toCategoryId: string,
): { conditions: RuleCondition[]; actions: RuleActions; changed: boolean } {
	let conditionsChanged = false;
	const conditions = rule.conditions.map((condition): RuleCondition => {
		if (
			!("categoryIds" in condition) ||
			!condition.categoryIds.includes(fromCategoryId)
		) {
			return condition;
		}
		conditionsChanged = true;
		return {
			...condition,
			categoryIds: [
				...new Set(
					condition.categoryIds.map((id) =>
						id === fromCategoryId ? toCategoryId : id,
					),
				),
			],
		};
	});

	let actionsChanged = false;
	let { classification } = rule.actions;
	if (
		classification.type === "setCategory" &&
		classification.categoryId === fromCategoryId
	) {
		classification = { type: "setCategory", categoryId: toCategoryId };
		actionsChanged = true;
	} else if (
		classification.type === "autoSplit" &&
		classification.lines.some((line) => line.categoryId === fromCategoryId)
	) {
		classification = {
			...classification,
			lines: classification.lines.map((line) =>
				line.categoryId === fromCategoryId
					? { ...line, categoryId: toCategoryId }
					: line,
			),
		};
		actionsChanged = true;
	}

	return {
		conditions,
		actions: actionsChanged
			? { ...rule.actions, classification }
			: rule.actions,
		changed: conditionsChanged || actionsChanged,
	};
}

/**
 * Repoints every Transaction Rule in the Budget referencing `fromCategoryId` to
 * `toCategoryId` without flagging or disabling repointed rules, preserving any
 * unrelated pre-existing warnings and leaving unrelated rules untouched.
 */
export function repointRulesToCategory(
	db: DbExecutor,
	budgetId: string,
	fromCategoryId: string,
	toCategoryId: string,
): void {
	for (const rule of db
		.select()
		.from(transactionRule)
		.where(eq(transactionRule.budgetId, budgetId))
		.all()) {
		const next = repointRuleCategory(rule, fromCategoryId, toCategoryId);
		if (!next.changed) continue;
		db.update(transactionRule)
			.set({
				conditions: next.conditions,
				actions: next.actions,
				updatedAt: new Date(),
			})
			.where(eq(transactionRule.id, rule.id))
			.run();
	}
}

function joinWarnings(
	existing: string | null,
	added: readonly string[],
): string {
	return [...(existing ? [existing] : []), ...added].join(" ");
}

function deletedRowWarningsFor(
	rule: { conditions: readonly RuleCondition[]; actions: RuleActions },
	kind: RuleRowReferenceKind,
	deleted: readonly { id: string; name: string }[],
): string[] {
	const referencedIds = new Set(ruleReferenceIds(rule, kind));
	if (referencedIds.size === 0) return [];
	return deleted
		.filter((row) => referencedIds.delete(row.id))
		.map((row) => deletedRowRuleWarning(kind, row.name));
}

function appendRuleWarnings(
	db: DbExecutor,
	budgetId: string,
	warningsFor: (rule: typeof transactionRule.$inferSelect) => string[],
): void {
	for (const rule of db
		.select()
		.from(transactionRule)
		.where(eq(transactionRule.budgetId, budgetId))
		.all()) {
		const added = warningsFor(rule);
		if (added.length === 0) continue;
		db.update(transactionRule)
			.set({
				hasWarning: true,
				warningMessage: joinWarnings(rule.warningMessage, added),
				updatedAt: new Date(),
			})
			.where(eq(transactionRule.id, rule.id))
			.run();
	}
}

/**
 * Safe-prunes semantically lossless references to `deleted` rows from every
 * Transaction Rule in the Budget, and flags rules that still reference any
 * deleted row in a non-lossless slot so Needs Attention lists them.
 */
export function pruneAndFlagRulesNamingDeletedRows(
	db: DbExecutor,
	budgetId: string,
	kind: RuleRowReferenceKind,
	deleted: readonly { id: string; name: string }[],
): void {
	if (deleted.length === 0) return;
	const deletedIds = new Set(deleted.map((row) => row.id));
	const isDead = (reference: { kind: RuleReferenceKind; id: string }) =>
		reference.kind === kind && deletedIds.has(reference.id);

	for (const rule of db
		.select()
		.from(transactionRule)
		.where(eq(transactionRule.budgetId, budgetId))
		.all()) {
		const pruned = pruneLosslessRuleReferences(rule, isDead);
		const added = deletedRowWarningsFor(pruned, kind, deleted);
		if (!pruned.changed && added.length === 0) continue;

		db.update(transactionRule)
			.set({
				...(pruned.changed && {
					conditions: pruned.conditions,
					actions: pruned.actions,
				}),
				...(added.length > 0 && {
					hasWarning: true,
					warningMessage: joinWarnings(rule.warningMessage, added),
				}),
				updatedAt: new Date(),
			})
			.where(eq(transactionRule.id, rule.id))
			.run();
	}
}

/**
 * Flags the Budget's rules that name a deleted Category, Tag, Payee or account
 * so Needs Attention lists them until fixed references are saved.
 */
export function flagRulesNamingDeletedRows(
	db: DbExecutor,
	budgetId: string,
	kind: RuleRowReferenceKind,
	deleted: readonly { id: string; name: string }[],
): void {
	if (deleted.length === 0) return;
	appendRuleWarnings(db, budgetId, (rule) =>
		deletedRowWarningsFor(rule, kind, deleted),
	);
}

/**
 * Flags the Budget's rules that name a member who just left it, as Reviewer
 * or Member Attribution, so Needs Attention lists them until they are fixed.
 */
export function flagRulesNamingRemovedMember(
	db: DbExecutor,
	budgetId: string,
	member: { userId: string; name: string },
): void {
	const warning = removedMemberRuleWarning(member.name);
	appendRuleWarnings(db, budgetId, (rule) =>
		listRuleReferences(rule).some(
			(ref) => !isRowReference(ref) && ref.id === member.userId,
		)
			? [warning]
			: [],
	);
}
