import { eq } from "drizzle-orm";
import { transactionRule } from "@/db/schema";
import type { DbExecutor } from "@/lib/services/payee-service";
import {
	deletedRowRuleWarning,
	demotedMemberRuleWarning,
	listRuleReferences,
	mapRuleReferences,
	type RuleReferenceKind,
	type RuleRowReferenceKind,
	reconcileDeadRuleReferences,
	removedMemberRuleWarning,
	WIDENED_MEMBER_RULE_WARNING,
} from "@/lib/transaction-rule-references";

/** Appends warning sentences to a rule's existing warning, keeping the earlier reason. */
export function joinWarnings(
	existing: string | null,
	added: readonly string[],
): string {
	return [...(existing ? [existing] : []), ...added].join(" ");
}

/**
 * Removes every reference to `deleted` rows from the Budget's Transaction
 * Rules. Lossless slots are stripped silently. A rule that loses a reference
 * in a non-lossless slot is left with an unresolved blank or stripped slot,
 * turned off, and flagged with the deleted-row sentence appended to its
 * warning so Needs Attention lists it until it is fixed and saved.
 */
export function transitionRulesNamingDeletedRows(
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
		const reconciled = reconcileDeadRuleReferences(rule, isDead);
		if (!reconciled.changed) continue;
		const lostIds = new Set(reconciled.nonLosslessDead.map(({ id }) => id));
		const added = deleted
			.filter((row) => lostIds.has(row.id))
			.map((row) => deletedRowRuleWarning(kind, row.name));

		db.update(transactionRule)
			.set({
				conditions: reconciled.conditions,
				actions: reconciled.actions,
				...(added.length > 0 && {
					enabled: false,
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
