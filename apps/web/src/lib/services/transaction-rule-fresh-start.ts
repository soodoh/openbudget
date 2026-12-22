import { asc, eq, inArray } from "drizzle-orm";
import {
	category,
	categoryGroup,
	financialAccount,
	goal,
	payee,
	tag,
	transactionRule,
	user,
} from "@/db/schema";
import {
	type BudgetRole,
	RULE_ROW_REFERENCE_LABELS,
} from "@/lib/contracts/common";
import type {
	RuleActions,
	RuleCondition,
} from "@/lib/contracts/transaction-rules";
import { generateId } from "@/lib/id";
import {
	mapRuleReferences,
	type RuleReferenceKind,
	reconcileDeadRuleReferences,
	ruleReferenceIds,
} from "@/lib/transaction-rule-references";
import type { DbExecutor } from "./payee-service";
import { joinWarnings } from "./transaction-rule-warnings";

/** The old→new id maps a Fresh Start built while cloning the Budget. */
export interface TransactionRuleCloneContext {
	sourceBudgetId: string;
	targetBudgetId: string;
	/** The acting Owner, the only member carried into the new Budget. */
	ownerId: string;
	/**
	 * Every member Fresh Start carried into the new Budget, by user ID. Without
	 * it only the acting Owner counts as carried over.
	 */
	carriedMembers?: ReadonlyMap<string, BudgetRole>;
	/** False when the Fresh Start reset account attribution to Shared. */
	keepMemberAttribution?: boolean;
	accountIds: ReadonlyMap<string, string>;
	categoryIds: ReadonlyMap<string, string>;
	payeeIds: ReadonlyMap<string, string>;
	tagIds: ReadonlyMap<string, string>;
	/** Empty unless both Budgets are in Forecast Mode. */
	goalIds: ReadonlyMap<string, string>;
}

/** A kind whose lost references the warning names (not Reviewer). */
type LostReferenceKind = Exclude<RuleReferenceKind, "reviewer">;

/**
 * How a lost reference is named in the rule's warning. A lost Reviewer is not
 * listed: the rule assigns Anyone instead, which the new Budget allows.
 */
const LOST_REFERENCE_LABELS: Record<LostReferenceKind, string> = {
	...RULE_ROW_REFERENCE_LABELS,
	memberAttribution: "Member Attribution",
};

/**
 * A lost reference as the warning names it: by its name when the source
 * Budget still has the row, else generically, because a deleted row's id means
 * nothing to the reader.
 */
function lostReferenceLabel(
	kind: LostReferenceKind,
	name: string | undefined,
): string {
	const label = LOST_REFERENCE_LABELS[kind];
	if (name !== undefined) return `${label} "${name}"`;
	return kind === "memberAttribution"
		? `${label} to a deleted user`
		: `a deleted ${label}`;
}

/** The new Budget's ID for a source reference, or undefined when it was not carried over. */
function carriedOverId(
	context: TransactionRuleCloneContext,
	{ kind, id }: { kind: RuleReferenceKind; id: string },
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
		case "goal":
			return context.goalIds.get(id);
		case "reviewer": {
			// Only an Owner or Editor can review, so a carried Viewer is Anyone.
			const role = context.carriedMembers
				? context.carriedMembers.get(id)
				: id === context.ownerId
					? "owner"
					: undefined;
			return role !== undefined && role !== "viewer" ? id : undefined;
		}
		case "memberAttribution":
			if (context.keepMemberAttribution === false) return undefined;
			return (
				context.carriedMembers
					? context.carriedMembers.has(id)
					: id === context.ownerId
			)
				? id
				: undefined;
	}
}

/**
 * Rewrites one rule's references for the new Budget with the same slot
 * semantics as deleting the rows it lacks: lost IDs in lossless slots (an `is`
 * or `has_any` criterion that keeps another ID, Remove Tags, optional
 * Auto-Split line Payee and Tags) are dropped silently, and a lost Reviewer
 * becomes Anyone. A lost Member Attribution on an action or split line resets
 * to Shared and is named so the caller can warn without turning the rule off.
 * Lost IDs in any other slot leave it unresolved (a blank criterion list or
 * Auto-Split line Category, an Unchanged category action, no Set Payee or
 * Link to Goal) and are named so the caller can turn the rule off and warn.
 * No source-Budget ID survives.
 */
function remapRule(
	rule: { conditions: RuleCondition[]; actions: RuleActions },
	context: TransactionRuleCloneContext,
	names: ReadonlyMap<string, string>,
) {
	const reconciled = reconcileDeadRuleReferences(
		rule,
		(reference) =>
			reference.kind !== "reviewer" &&
			carriedOverId(context, reference) === undefined,
	);
	// A Member Attribution on a THEN action or split line resets to Shared and
	// the rule keeps running; only a lost reference that leaves a criterion
	// blank (or any row reference) turns the rule off.
	const isReset = (reference: { kind: string; site: string }) =>
		reference.kind === "memberAttribution" && reference.site !== "condition";
	const labelsOf = (references: typeof reconciled.nonLosslessDead) =>
		new Set(
			references.map((reference) =>
				lostReferenceLabel(
					reference.kind as LostReferenceKind,
					names.get(reference.id),
				),
			),
		);
	const lost = labelsOf(
		reconciled.nonLosslessDead.filter((reference) => !isReset(reference)),
	);
	const reset = labelsOf(reconciled.nonLosslessDead.filter(isReset));
	const remapped = mapRuleReferences(
		reconciled,
		(reference) => carriedOverId(context, reference) ?? null,
	);
	return { ...remapped, lost, reset };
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
		...db
			.select({ id: goal.id, name: goal.name })
			.from(goal)
			.where(eq(goal.budgetId, sourceBudgetId))
			.all(),
	];
	return new Map(rows.map((row) => [row.id, row.name]));
}

/**
 * Copies the source Budget's Transaction Rules into a Fresh Start, keeping
 * their order, enabled and stop flags, unresolved slots and warnings. A rule
 * that loses a reference in a non-lossless slot is turned off and flagged,
 * with a warning naming what was not carried over appended to any earlier
 * one.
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
		const { conditions, actions, lost, reset } = remapRule(
			rule,
			context,
			names,
		);
		const broken = lost.size > 0;
		const added = [
			...(broken
				? [`Not carried over by Fresh Start: ${[...lost].join(", ")}.`]
				: []),
			...(reset.size > 0
				? [`Reset to Shared by Fresh Start: ${[...reset].join(", ")}.`]
				: []),
		];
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
				hasWarning: added.length > 0 || rule.hasWarning,
				warningMessage:
					added.length > 0
						? joinWarnings(rule.warningMessage, added)
						: rule.warningMessage,
			})
			.run();
	}
}
