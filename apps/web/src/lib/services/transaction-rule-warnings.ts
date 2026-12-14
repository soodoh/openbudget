import { eq } from "drizzle-orm";
import { transactionRule } from "@/db/schema";
import type { DbExecutor } from "@/lib/services/payee-service";
import {
	deletedRowRuleWarning,
	isRowReference,
	listRuleReferences,
	type RuleRowReferenceKind,
	removedMemberRuleWarning,
	ruleReferenceIds,
} from "@/lib/transaction-rule-references";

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
		const warningMessage = [
			...(rule.warningMessage ? [rule.warningMessage] : []),
			...added,
		].join(" ");
		db.update(transactionRule)
			.set({
				hasWarning: true,
				warningMessage,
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
	appendRuleWarnings(db, budgetId, (rule) => {
		const referencedIds = new Set(ruleReferenceIds(rule, kind));
		if (referencedIds.size === 0) return [];
		return deleted
			.filter((row) => referencedIds.delete(row.id))
			.map((row) => deletedRowRuleWarning(kind, row.name));
	});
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
