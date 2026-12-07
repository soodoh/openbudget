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
	RuleClassification,
	RuleCondition,
} from "@/lib/contracts/transaction-rules";
import { generateId } from "@/lib/id";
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

type ReferenceKind = "Account" | "Category" | "Payee" | "Tag" | "Reviewer";

/** Rewrites one rule's references, recording the ones the new Budget lacks. */
class RuleRemapper {
	readonly lost = new Set<string>();

	constructor(
		private readonly context: TransactionRuleCloneContext,
		private readonly names: ReadonlyMap<string, string>,
	) {}

	private map(kind: ReferenceKind, id: string): string | undefined {
		const mapped = this.lookup(kind, id);
		if (mapped === undefined) {
			this.lost.add(`${kind} "${this.names.get(id) ?? id}"`);
		}
		return mapped;
	}

	private lookup(kind: ReferenceKind, id: string): string | undefined {
		switch (kind) {
			case "Account":
				return this.context.accountIds.get(id);
			case "Category":
				return this.context.categoryIds.get(id);
			case "Payee":
				return this.context.payeeIds.get(id);
			case "Tag":
				return this.context.tagIds.get(id);
			case "Reviewer":
				return id === this.context.ownerId ? id : undefined;
		}
	}

	private mapAll(kind: ReferenceKind, ids: readonly string[]): string[] {
		return ids.flatMap((id) => {
			const mapped = this.map(kind, id);
			return mapped === undefined ? [] : [mapped];
		});
	}

	/** A condition whose every id was lost is dropped; the rule is disabled anyway. */
	conditions(conditions: readonly RuleCondition[]): RuleCondition[] {
		return conditions.flatMap((condition): RuleCondition[] => {
			if (condition.field === "payee" && "payeeIds" in condition) {
				const payeeIds = this.mapAll("Payee", condition.payeeIds);
				return payeeIds.length > 0 ? [{ ...condition, payeeIds }] : [];
			}
			if (condition.field === "account") {
				const accountIds = this.mapAll("Account", condition.accountIds);
				return accountIds.length > 0 ? [{ ...condition, accountIds }] : [];
			}
			if (condition.field === "category" && "categoryIds" in condition) {
				const categoryIds = this.mapAll("Category", condition.categoryIds);
				return categoryIds.length > 0 ? [{ ...condition, categoryIds }] : [];
			}
			if (condition.field === "tags") {
				const tagIds = this.mapAll("Tag", condition.tagIds);
				return tagIds.length > 0 ? [{ ...condition, tagIds }] : [];
			}
			if (condition.field === "memberAttribution") {
				const userIds = this.mapAll("Reviewer", condition.userIds);
				return userIds.length > 0 ? [{ ...condition, userIds }] : [];
			}
			return [condition];
		});
	}

	actions(actions: RuleActions): RuleActions {
		const next: RuleActions = {
			...actions,
			classification: this.classification(actions.classification),
			addTagIds: this.mapAll("Tag", actions.addTagIds),
			removeTagIds: this.mapAll("Tag", actions.removeTagIds),
		};
		if (actions.setPayeeId !== undefined) {
			const setPayeeId = this.map("Payee", actions.setPayeeId);
			if (setPayeeId === undefined) delete next.setPayeeId;
			else next.setPayeeId = setPayeeId;
		}
		const review = actions.setReviewStatus;
		if (review?.status === "needs_review" && review.reviewerId !== null) {
			next.setReviewStatus = {
				status: "needs_review",
				reviewerId: this.map("Reviewer", review.reviewerId) ?? null,
			};
		}
		const attribution = actions.setMemberAttribution;
		if (attribution && attribution.userId !== null) {
			next.setMemberAttribution = {
				userId: this.map("Reviewer", attribution.userId) ?? null,
			};
		}
		return next;
	}

	/**
	 * A lost Set Category or transfer target falls back to "unchanged" so the
	 * stored rule stays valid. A lost Auto-Split line Category keeps its old id:
	 * dropping the line would break the split's totals, and the rule cannot be
	 * re-enabled until a Category is picked.
	 */
	private classification(
		classification: RuleClassification,
	): RuleClassification {
		switch (classification.type) {
			case "unchanged":
				return classification;
			case "setCategory": {
				const categoryId = this.map("Category", classification.categoryId);
				return categoryId === undefined
					? { type: "unchanged" }
					: { type: "setCategory", categoryId };
			}
			case "convertToTransfer": {
				const targetAccountId = this.map(
					"Account",
					classification.targetAccountId,
				);
				return targetAccountId === undefined
					? { type: "unchanged" }
					: { type: "convertToTransfer", targetAccountId };
			}
			case "autoSplit":
				return {
					...classification,
					lines: classification.lines.map((line) => ({
						...line,
						categoryId:
							this.map("Category", line.categoryId) ?? line.categoryId,
						payeeId:
							line.payeeId === null
								? null
								: (this.map("Payee", line.payeeId) ?? null),
						tagIds: this.mapAll("Tag", line.tagIds),
					})),
				};
		}
	}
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

function referencedUserIds(
	rules: ReadonlyArray<{ conditions: RuleCondition[]; actions: RuleActions }>,
): string[] {
	const ids = new Set<string>();
	for (const { conditions, actions } of rules) {
		for (const condition of conditions) {
			if (condition.field === "memberAttribution") {
				for (const id of condition.userIds) ids.add(id);
			}
		}
		if (actions.setReviewStatus?.status === "needs_review") {
			const { reviewerId } = actions.setReviewStatus;
			if (reviewerId !== null) ids.add(reviewerId);
		}
		const attributed = actions.setMemberAttribution?.userId;
		if (attributed) ids.add(attributed);
	}
	return [...ids];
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
	const userIds = referencedUserIds(rules);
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
		const remapper = new RuleRemapper(context, names);
		const conditions = remapper.conditions(rule.conditions);
		const actions = remapper.actions(rule.actions);
		const broken = remapper.lost.size > 0;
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
					? `Not carried over by Fresh Start: ${[...remapper.lost].join(", ")}.`
					: rule.warningMessage,
			})
			.run();
	}
}
