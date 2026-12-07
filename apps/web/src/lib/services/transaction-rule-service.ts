import { and, asc, eq, inArray, max } from "drizzle-orm";
import { payee, transactionRule } from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import {
	type CreateTransactionRuleInput,
	createTransactionRuleInput,
	type ReorderTransactionRulesInput,
	type RuleActions,
	type RuleCondition,
	reorderTransactionRulesInput,
	type TransactionRuleDto,
	type UpdateTransactionRuleInput,
	updateTransactionRuleInput,
} from "@/lib/contracts/transaction-rules";
import { generateId } from "@/lib/id";
import { requireAccount } from "@/lib/services/account-service";
import {
	type DbExecutor,
	ledgerInput,
	requireBudget,
	requireCategories,
	requireWriteRole,
	ServiceError,
} from "@/lib/services/payee-service";
import {
	countRuleMatches,
	dryRunTransactionRules,
} from "@/lib/services/rule-dry-run";
import { requireTags } from "@/lib/services/tag-service";
import { requireReviewer } from "@/lib/services/transaction-service";

type RuleRow = typeof transactionRule.$inferSelect;

function toDto(row: RuleRow): TransactionRuleDto {
	return {
		id: row.id,
		budgetId: row.budgetId,
		name: row.name,
		priority: row.priority,
		enabled: row.enabled,
		stopProcessing: row.stopProcessing,
		conditions: row.conditions,
		actions: row.actions,
		hasWarning: row.hasWarning,
		warningMessage: row.warningMessage,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

/**
 * Actions and criteria whose behavior has not shipped yet. Each later ticket
 * removes its entry when the engine learns to apply it.
 */
function rejectUnavailable(conditions: RuleCondition[], actions: RuleActions) {
	const unavailable = [
		actions.classification.type === "autoSplit" && "Auto-Split",
		actions.classification.type === "convertToTransfer" &&
			"Convert to Transfer",
		actions.linkGoalId !== undefined && "Link to Goal",
		(actions.setMemberAttribution !== undefined ||
			conditions.some((c) => c.field === "memberAttribution")) &&
			"Member attribution",
	].find(Boolean);
	if (unavailable) {
		throw new ServiceError(
			422,
			`${unavailable} Transaction Rules are not available yet`,
		);
	}
}

function requirePayees(db: DbExecutor, budgetId: string, ids: string[]) {
	const distinct = [...new Set(ids)];
	if (
		distinct.length &&
		db
			.select({ id: payee.id })
			.from(payee)
			.where(and(eq(payee.budgetId, budgetId), inArray(payee.id, distinct)))
			.all().length !== distinct.length
	) {
		throw new ServiceError(404, "Payee not found");
	}
}

/** Rejects a rule naming a Payee, Category, Tag, Account, or Reviewer outside the Budget. */
function requireRuleReferences(
	db: DbExecutor,
	budgetId: string,
	conditions: RuleCondition[],
	actions: RuleActions,
) {
	const payeeIds: string[] = [];
	const categoryIds: string[] = [];
	const tagIds = [...actions.addTagIds, ...actions.removeTagIds];
	const accountIds: string[] = [];
	for (const condition of conditions) {
		if ("payeeIds" in condition) payeeIds.push(...condition.payeeIds);
		if ("categoryIds" in condition) categoryIds.push(...condition.categoryIds);
		if ("tagIds" in condition) tagIds.push(...condition.tagIds);
		if ("accountIds" in condition) accountIds.push(...condition.accountIds);
	}
	if (actions.setPayeeId) payeeIds.push(actions.setPayeeId);
	if (actions.classification.type === "setCategory") {
		categoryIds.push(actions.classification.categoryId);
	}
	requirePayees(db, budgetId, payeeIds);
	requireCategories(db, budgetId, categoryIds);
	requireTags(db, budgetId, tagIds);
	for (const accountId of new Set(accountIds)) {
		requireAccount(db, budgetId, accountId);
	}
	if (actions.setReviewStatus?.status === "needs_review") {
		requireReviewer(db, budgetId, actions.setReviewStatus.reviewerId);
	}
}

function applyRequestedOrder(orderedIds: string[], existingIds: string[]) {
	const remaining = new Set(existingIds);
	for (const id of orderedIds) {
		if (!remaining.delete(id)) {
			throw new ServiceError(
				400,
				"Reorder contains an unknown or duplicate Transaction Rule ID",
			);
		}
	}
	return [...orderedIds, ...remaining];
}

/** Owner and Editor manage a Budget's Transaction Rules; Viewers read them. */
export class TransactionRuleService {
	constructor(private readonly db: DbExecutor) {}

	private scope(budgetId: string, ruleId: string) {
		return and(
			eq(transactionRule.budgetId, budgetId),
			eq(transactionRule.id, ruleId),
		);
	}

	private listRows(db: DbExecutor, budgetId: string): TransactionRuleDto[] {
		return db
			.select()
			.from(transactionRule)
			.where(eq(transactionRule.budgetId, budgetId))
			.orderBy(asc(transactionRule.priority), asc(transactionRule.id))
			.all()
			.map(toDto);
	}

	/** Rules in cascade order. */
	list(budgetId: string): TransactionRuleDto[] {
		requireBudget(this.db, budgetId);
		return this.listRows(this.db, budgetId);
	}

	/**
	 * How many existing rows each rule matches when the full cascade runs, so a
	 * rule counts rows an earlier rule renamed into its conditions.
	 */
	matchCounts(budgetId: string): Record<string, number> {
		requireBudget(this.db, budgetId);
		return countRuleMatches(
			dryRunTransactionRules(this.db, budgetId),
			this.listRows(this.db, budgetId),
		);
	}

	/** Adds the rule at the bottom of the cascade. */
	create(
		budgetId: string,
		draft: CreateTransactionRuleInput,
		actorRole: BudgetRole,
	): TransactionRuleDto {
		requireWriteRole(actorRole);
		const input = ledgerInput(createTransactionRuleInput, draft);
		rejectUnavailable(input.conditions, input.actions);
		return this.db.transaction(
			(tx) => {
				requireBudget(tx, budgetId);
				requireRuleReferences(tx, budgetId, input.conditions, input.actions);
				const last = tx
					.select({ value: max(transactionRule.priority) })
					.from(transactionRule)
					.where(eq(transactionRule.budgetId, budgetId))
					.get();
				const row = tx
					.insert(transactionRule)
					.values({
						...input,
						id: generateId(),
						budgetId,
						priority: (last?.value ?? -1) + 1,
					})
					.returning()
					.get();
				return toDto(row);
			},
			{ behavior: "immediate" },
		);
	}

	update(
		budgetId: string,
		ruleId: string,
		draft: UpdateTransactionRuleInput,
		actorRole: BudgetRole,
	): TransactionRuleDto {
		requireWriteRole(actorRole);
		const input = ledgerInput(updateTransactionRuleInput, draft);
		return this.db.transaction(
			(tx) => {
				const existing = tx
					.select()
					.from(transactionRule)
					.where(this.scope(budgetId, ruleId))
					.get();
				if (!existing) {
					throw new ServiceError(404, "Transaction Rule not found");
				}
				const conditions = input.conditions ?? existing.conditions;
				const actions = input.actions ?? existing.actions;
				rejectUnavailable(conditions, actions);
				requireRuleReferences(tx, budgetId, conditions, actions);
				const row = tx
					.update(transactionRule)
					.set({ ...input, updatedAt: new Date() })
					.where(this.scope(budgetId, ruleId))
					.returning()
					.get();
				return toDto(row);
			},
			{ behavior: "immediate" },
		);
	}

	delete(
		budgetId: string,
		ruleId: string,
		actorRole: BudgetRole,
	): { deletedRuleId: string } {
		requireWriteRole(actorRole);
		const deleted = this.db
			.delete(transactionRule)
			.where(this.scope(budgetId, ruleId))
			.returning({ id: transactionRule.id })
			.get();
		if (!deleted) throw new ServiceError(404, "Transaction Rule not found");
		return { deletedRuleId: deleted.id };
	}

	/** Sets the cascade order; rules left out keep their order after the listed ones. */
	reorder(
		budgetId: string,
		draft: ReorderTransactionRulesInput,
		actorRole: BudgetRole,
	): TransactionRuleDto[] {
		requireWriteRole(actorRole);
		const input = ledgerInput(reorderTransactionRulesInput, draft);
		return this.db.transaction(
			(tx) => {
				requireBudget(tx, budgetId);
				const nextOrder = applyRequestedOrder(
					input.orderedIds,
					this.listRows(tx, budgetId).map((rule) => rule.id),
				);
				const now = new Date();
				nextOrder.forEach((id, priority) => {
					tx.update(transactionRule)
						.set({ priority, updatedAt: now })
						.where(this.scope(budgetId, id))
						.run();
				});
				return this.listRows(tx, budgetId);
			},
			{ behavior: "immediate" },
		);
	}
}
