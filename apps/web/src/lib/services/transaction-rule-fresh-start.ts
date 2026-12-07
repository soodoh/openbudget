import { asc, eq, inArray } from "drizzle-orm";
import {
	category,
	categoryGroup,
	financialAccount,
	payee,
	tag,
	transactionRule,
	user,
} from "@/db/schema";
import type {
	RuleActions,
	RuleCondition,
} from "@/lib/contracts/transaction-rules";
import { generateId } from "@/lib/id";
import {
	mapRuleReferences,
	type RuleReference,
	type RuleReferenceKind,
	ruleReferenceIds,
} from "@/lib/transaction-rule-references";
import type { DbExecutor } from "./payee-service";

/** The old→new id maps a Fresh Start built while cloning the Budget. */
export interface TransactionRuleCloneContext {
	sourceBudgetId: string;
	targetBudgetId: string;
	/** The acting Owner, the only member carried into the new Budget. */
	ownerId: string;
	accountIds: ReadonlyMap<string, string>;
	categoryIds: ReadonlyMap<string, string>;
	payeeIds: ReadonlyMap<string, string>;
	tagIds: ReadonlyMap<string, string>;
}

/** How a lost reference is named in the rule's warning. */
const LOST_REFERENCE_LABELS: Record<RuleReferenceKind, string> = {
	account: "Account",
	category: "Category",
	payee: "Payee",
	tag: "Tag",
	reviewer: "Reviewer",
	memberAttribution: "Member Attribution",
};

/** The new Budget's ID for a source reference, or undefined when it was not carried over. */
function carriedOverId(
	context: TransactionRuleCloneContext,
	{ kind, id }: RuleReference,
): string | undefined {
	switch (kind) {
		case "account":
			return context.accountIds.get(id);
		case "category":
			return context.categoryIds.get(id);
		case "payee":
			return context.payeeIds.get(id);
		case "tag":
			return context.tagIds.get(id);
		case "reviewer":
		case "memberAttribution":
			return id === context.ownerId ? id : undefined;
	}
}

/** Rewrites one rule's references for the new Budget, naming the ones it lacks. */
function remapRule(
	rule: { conditions: RuleCondition[]; actions: RuleActions },
	context: TransactionRuleCloneContext,
	names: ReadonlyMap<string, string>,
) {
	const lost = new Set<string>();
	const remapped = mapRuleReferences(rule, (reference) => {
		const mapped = carriedOverId(context, reference);
		if (mapped !== undefined) return mapped;
		lost.add(
			`${LOST_REFERENCE_LABELS[reference.kind]} "${names.get(reference.id) ?? reference.id}"`,
		);
		return null;
	});
	return { ...remapped, lost };
}

/** Display names for every id the source Budget's rules could reference. */
function loadReferenceNames(
	db: DbExecutor,
	sourceBudgetId: string,
): Map<string, string> {
	const rows = [
		...db
			.select({ id: financialAccount.id, name: financialAccount.name })
			.from(financialAccount)
			.where(eq(financialAccount.budgetId, sourceBudgetId))
			.all(),
		...db
			.select({ id: category.id, name: category.name })
			.from(category)
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.where(eq(categoryGroup.budgetId, sourceBudgetId))
			.all(),
		...db
			.select({ id: payee.id, name: payee.name })
			.from(payee)
			.where(eq(payee.budgetId, sourceBudgetId))
			.all(),
		...db
			.select({ id: tag.id, name: tag.name })
			.from(tag)
			.where(eq(tag.budgetId, sourceBudgetId))
			.all(),
	];
	return new Map(rows.map((row) => [row.id, row.name]));
}

/**
 * Copies the source Budget's Transaction Rules into a Fresh Start, keeping
 * their order, enabled and stop flags. A rule that referenced something the
 * new Budget lacks is turned off and flagged with a warning naming it.
 */
export function cloneTransactionRules(
	db: DbExecutor,
	context: TransactionRuleCloneContext,
): void {
	const rules = db
		.select()
		.from(transactionRule)
		.where(eq(transactionRule.budgetId, context.sourceBudgetId))
		.orderBy(asc(transactionRule.priority), asc(transactionRule.id))
		.all();
	if (rules.length === 0) return;
	const names = loadReferenceNames(db, context.sourceBudgetId);
	const userIds = [
		...new Set(
			rules.flatMap((rule) => [
				...ruleReferenceIds(rule, "reviewer"),
				...ruleReferenceIds(rule, "memberAttribution"),
			]),
		),
	];
	if (userIds.length > 0) {
		for (const row of db
			.select({ id: user.id, name: user.name })
			.from(user)
			.where(inArray(user.id, userIds))
			.all()) {
			names.set(row.id, row.name);
		}
	}
	for (const [priority, rule] of rules.entries()) {
		const { conditions, actions, lost } = remapRule(rule, context, names);
		const broken = lost.size > 0;
		db.insert(transactionRule)
			.values({
				id: generateId(),
				budgetId: context.targetBudgetId,
				name: rule.name,
				priority,
				enabled: rule.enabled && !broken,
				stopProcessing: rule.stopProcessing,
				conditions,
				actions,
				hasWarning: broken || rule.hasWarning,
				warningMessage: broken
					? `Not carried over by Fresh Start: ${[...lost].join(", ")}.`
					: rule.warningMessage,
			})
			.run();
	}
}
