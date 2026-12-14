import { eq } from "drizzle-orm";
import { transactionRule } from "@/db/schema";
import type {
	RuleActions,
	RuleCondition,
} from "@/lib/contracts/transaction-rules";
import type { DbExecutor } from "@/lib/services/payee-service";
import {
	deletedRowRuleWarning,
	demotedMemberRuleWarning,
	listRuleReferences,
	mapRuleReferences,
	pruneLosslessRuleReferences,
	type RuleReferenceKind,
	type RuleRowReferenceKind,
	removedMemberRuleWarning,
	ruleReferenceIds,
	WIDENED_MEMBER_RULE_WARNING,
} from "@/lib/transaction-rule-references";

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
 * Flags the Budget's rules that name a deleted Category or Tag so Needs
 * Attention lists them until fixed references are saved.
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
 * Falls the Budget's rules back off a member and flags them so Needs
 * Attention lists them until they are fixed. A member who left the Budget
 * (`removed`) loses both kinds of reference; a member demoted to Viewer
 * (`demoted`) can still hold Member Attribution, so only Reviewer references
 * go. A Reviewer becomes Anyone and a Member Attribution becomes Shared. A
 * criterion that named only that member is dropped, which would widen the
 * rule, so such a rule is switched off.
 */
export function fallBackRulesNamingMember(
	db: DbExecutor,
	budgetId: string,
	member: { userId: string; name: string },
	change: "removed" | "demoted",
): void {
	const kinds: RuleReferenceKind[] =
		change === "removed" ? ["reviewer", "memberAttribution"] : ["reviewer"];
	const warning =
		change === "removed"
			? removedMemberRuleWarning(member.name)
			: demotedMemberRuleWarning(member.name);
	for (const rule of db
		.select()
		.from(transactionRule)
		.where(eq(transactionRule.budgetId, budgetId))
		.all()) {
		const names = listRuleReferences(rule).some(
			(ref) => kinds.includes(ref.kind) && ref.id === member.userId,
		);
		if (!names) continue;
		const next = mapRuleReferences(rule, (ref) =>
			kinds.includes(ref.kind) && ref.id === member.userId ? null : ref.id,
		);
		const widened = next.conditions.length < rule.conditions.length;
		db.update(transactionRule)
			.set({
				conditions: next.conditions,
				actions: next.actions,
				...(widened && { enabled: false }),
				hasWarning: true,
				warningMessage: [
					rule.warningMessage,
					warning,
					widened && WIDENED_MEMBER_RULE_WARNING,
				]
					.filter(Boolean)
					.join(" "),
				updatedAt: new Date(),
			})
			.where(eq(transactionRule.id, rule.id))
			.run();
	}
}
