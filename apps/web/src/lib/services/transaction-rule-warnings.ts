import { eq } from "drizzle-orm";
import { transactionRule } from "@/db/schema";
import type { DbExecutor } from "@/lib/services/payee-service";
import {
	deletedRowRuleWarning,
	isRowReference,
	listRuleReferences,
	type RuleReferenceKind,
	type RuleRowReferenceKind,
	reconcileDeadRuleReferences,
	removedMemberRuleWarning,
} from "@/lib/transaction-rule-references";

/** Appends warning sentences to a rule's existing warning, keeping the earlier reason. */
export function joinWarnings(
	existing: string | null,
	added: readonly string[],
): string {
	return [...(existing ? [existing] : []), ...added].join(" ");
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
