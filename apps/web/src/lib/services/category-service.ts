import { and, asc, eq, gt, inArray, max, sql } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "../../db/schema";
import {
	budget,
	category,
	categoryGroup,
	financialAccount,
	scheduledTransaction,
	scheduledTransactionSplit,
	transaction,
	transactionRule,
	transactionSplit,
} from "../../db/schema";
import {
	type BudgetMode,
	type CategoryGroupKind,
	categoryGroupKindRefusal,
	type FlexBucket,
	isValidCategoryGroupKind,
	linkedAccountModeRefusal,
} from "../contracts/common";
import { generateId } from "../id";
import { currentBudgetMonth } from "../planning/budget-month";
import { mapRuleReferences } from "../transaction-rule-references";
import { assignFlexBucket } from "./forecast-settings-service";
import { ServiceError } from "./payee-service";
import { transitionRulesNamingDeletedRows } from "./transaction-rule-warnings";

type Db = BunSQLiteDatabase<typeof schema>;
type Reader = Pick<Db, "select">;

type CategoryWithGroupKind = typeof category.$inferSelect & {
	groupKind: CategoryGroupKind;
};

export class CategoryServiceError extends ServiceError {
	declare readonly status: 400 | 404 | 422;

	constructor(message: string, status: 400 | 404 | 422) {
		super(status, message);
	}
}

function requireBudget(db: Reader, budgetId: string) {
	const row = db
		.select({ id: budget.id, mode: budget.mode, timezone: budget.timezone })
		.from(budget)
		.where(eq(budget.id, budgetId))
		.get();
	if (!row) {
		throw new CategoryServiceError("Budget not found", 404);
	}
	return row;
}

function assertGroupKindAllowedForMode(
	mode: BudgetMode,
	kind: CategoryGroupKind,
): void {
	const refusal = categoryGroupKindRefusal(mode, kind);
	if (refusal !== null) throw new CategoryServiceError(refusal, 422);
}

function assertLinkedAccountAllowed(
	db: Reader,
	budgetId: string,
	mode: BudgetMode,
	groupKind: CategoryGroupKind,
	linkedAccountId: string | null | undefined,
): void {
	if (linkedAccountId === undefined || linkedAccountId === null) return;
	const refusal = linkedAccountModeRefusal(mode);
	if (refusal !== null) throw new CategoryServiceError(refusal, 422);
	if (groupKind !== "cc_payment") {
		throw new CategoryServiceError(
			"Account-linked categories must belong to a Credit Card Payment category group",
			422,
		);
	}
	const account = db
		.select({ id: financialAccount.id })
		.from(financialAccount)
		.where(
			and(
				eq(financialAccount.id, linkedAccountId),
				eq(financialAccount.budgetId, budgetId),
			),
		)
		.get();
	if (!account) {
		throw new CategoryServiceError("Account not found", 404);
	}
}

function requireGroup(db: Reader, budgetId: string, groupId: string) {
	const group = db
		.select()
		.from(categoryGroup)
		.where(
			and(eq(categoryGroup.id, groupId), eq(categoryGroup.budgetId, budgetId)),
		)
		.get();
	if (!group) throw new CategoryServiceError("Category group not found", 404);
	return group;
}

export function requireCategoryInBudget(
	db: Reader,
	budgetId: string,
	categoryId: string,
) {
	const row = db
		.select({ category })
		.from(category)
		.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
		.where(
			and(eq(category.id, categoryId), eq(categoryGroup.budgetId, budgetId)),
		)
		.get();
	if (!row) throw new CategoryServiceError("Category not found", 404);
	return row.category;
}

function groupsInBudget(db: Reader, budgetId: string) {
	return db
		.select()
		.from(categoryGroup)
		.where(eq(categoryGroup.budgetId, budgetId))
		.orderBy(asc(categoryGroup.sortOrder), asc(categoryGroup.id))
		.all();
}

function categoriesInGroup(db: Reader, groupId: string) {
	return db
		.select()
		.from(category)
		.where(eq(category.groupId, groupId))
		.orderBy(asc(category.sortOrder), asc(category.id))
		.all();
}

function repointRulesToCategory(
	db: Pick<Db, "select" | "update">,
	budgetId: string,
	fromCategoryId: string,
	toCategoryId: string,
): void {
	for (const rule of db
		.select()
		.from(transactionRule)
		.where(eq(transactionRule.budgetId, budgetId))
		.all()) {
		let changed = false;
		const { conditions, actions } = mapRuleReferences(rule, ({ kind, id }) => {
			if (kind === "category" && id === fromCategoryId) {
				changed = true;
				return toCategoryId;
			}
			return id;
		});
		if (!changed) continue;
		db.update(transactionRule)
			.set({ conditions, actions, updatedAt: new Date() })
			.where(eq(transactionRule.id, rule.id))
			.run();
	}
}

function applyRequestedOrder(
	orderedIds: string[],
	existingIds: string[],
): string[] {
	const remaining = new Set(existingIds);
	for (const id of orderedIds) {
		if (!remaining.delete(id)) {
			throw new CategoryServiceError(
				"Reorder contains an unknown or duplicate ID",
				400,
			);
		}
	}
	return [...orderedIds, ...remaining];
}

export class CategoryService {
	constructor(private db: Db) {}

	listGroupsWithCategories(budgetId: string) {
		return groupsInBudget(this.db, budgetId).map((group) => ({
			...group,
			categories: categoriesInGroup(this.db, group.id),
		}));
	}

	/**
	 * The budget's groups without their Categories; with `changedAfterRevision`,
	 * only those changed after that Budget Revision.
	 */
	listGroups(
		budgetId: string,
		changedAfterRevision?: number,
	): (typeof categoryGroup.$inferSelect)[] {
		return this.db
			.select()
			.from(categoryGroup)
			.where(
				and(
					eq(categoryGroup.budgetId, budgetId),
					changedAfterRevision === undefined
						? undefined
						: gt(categoryGroup.updatedRevision, changedAfterRevision),
				),
			)
			.orderBy(asc(categoryGroup.sortOrder), asc(categoryGroup.id))
			.all();
	}

	/**
	 * The budget's Categories in grid order, each with its group's kind; with
	 * `changedAfterRevision`, only those changed after that Budget Revision.
	 */
	listCategories(
		budgetId: string,
		changedAfterRevision?: number,
	): CategoryWithGroupKind[] {
		return this.db
			.select({ category, groupKind: categoryGroup.kind })
			.from(category)
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.where(
				and(
					eq(categoryGroup.budgetId, budgetId),
					changedAfterRevision === undefined
						? undefined
						: gt(category.updatedRevision, changedAfterRevision),
				),
			)
			.orderBy(
				asc(categoryGroup.sortOrder),
				asc(categoryGroup.id),
				asc(category.sortOrder),
				asc(category.id),
			)
			.all()
			.map((row) => ({ ...row.category, groupKind: row.groupKind }));
	}

	getGroup(
		budgetId: string,
		groupId: string,
	): typeof categoryGroup.$inferSelect {
		return requireGroup(this.db, budgetId, groupId);
	}

	getCategory(budgetId: string, categoryId: string): CategoryWithGroupKind {
		const row = requireCategoryInBudget(this.db, budgetId, categoryId);
		const { kind } = requireGroup(this.db, budgetId, row.groupId);
		return { ...row, groupKind: kind };
	}

	createGroup(
		budgetId: string,
		input: { name: string; kind?: CategoryGroupKind },
	): typeof categoryGroup.$inferSelect {
		const kind = input.kind ?? "expense";
		if (!isValidCategoryGroupKind(kind)) {
			throw new CategoryServiceError("Invalid category group kind", 400);
		}
		return this.db.transaction((tx) => {
			const { mode } = requireBudget(tx, budgetId);
			assertGroupKindAllowedForMode(mode, kind);
			const maxOrder = tx
				.select({ value: max(categoryGroup.sortOrder) })
				.from(categoryGroup)
				.where(eq(categoryGroup.budgetId, budgetId))
				.get();
			return tx
				.insert(categoryGroup)
				.values({
					id: generateId(),
					budgetId,
					name: input.name,
					kind,
					sortOrder: (maxOrder?.value ?? -1) + 1,
				})
				.returning()
				.get();
		});
	}

	/**
	 * Creates a Category at the end of its group. In Forecast Mode an expense
	 * Category takes `flexBucket` (default Flex) through `assignFlexBucket`,
	 * which also applies the bucket's Rollover default.
	 */
	createCategory(
		budgetId: string,
		groupId: string,
		input: {
			name: string;
			linkedAccountId?: string | null;
			flexBucket?: FlexBucket;
		},
		now = new Date(),
	): typeof category.$inferSelect {
		return this.db.transaction((tx) => {
			const { mode, timezone } = requireBudget(tx, budgetId);
			const group = requireGroup(tx, budgetId, groupId);
			assertGroupKindAllowedForMode(mode, group.kind);
			const hasFlexBucket = mode === "forecast" && group.kind === "expense";
			if (input.flexBucket !== undefined && !hasFlexBucket) {
				throw new CategoryServiceError(
					"Only Forecast Mode expense Categories have a Flex Bucket",
					422,
				);
			}
			assertLinkedAccountAllowed(
				tx,
				budgetId,
				mode,
				group.kind,
				input.linkedAccountId,
			);
			const maxOrder = tx
				.select({ value: max(category.sortOrder) })
				.from(category)
				.where(eq(category.groupId, groupId))
				.get();
			const id = generateId();
			tx.insert(category)
				.values({
					id,
					groupId,
					name: input.name,
					linkedAccountId: input.linkedAccountId ?? null,
					sortOrder: (maxOrder?.value ?? -1) + 1,
				})
				.run();
			if (hasFlexBucket) {
				assignFlexBucket(
					tx,
					budgetId,
					{ kind: "category", categoryId: id },
					input.flexBucket ?? "flex",
					currentBudgetMonth(timezone, now),
				);
			}
			const created = tx
				.select()
				.from(category)
				.where(eq(category.id, id))
				.get();
			if (!created) throw new Error("Created Category is missing");
			return created;
		});
	}

	updateGroup(
		budgetId: string,
		groupId: string,
		input: { name?: string; isHidden?: boolean },
	): void {
		this.db.transaction((tx) => {
			requireGroup(tx, budgetId, groupId);
			tx.update(categoryGroup)
				.set({ name: input.name, isHidden: input.isHidden })
				.where(eq(categoryGroup.id, groupId))
				.run();
		});
	}

	updateCategory(
		budgetId: string,
		categoryId: string,
		input: {
			name?: string;
			notes?: string | null;
			isHidden?: boolean;
			linkedAccountId?: string | null;
		},
	): void {
		this.db.transaction((tx) => {
			const { mode } = requireBudget(tx, budgetId);
			const current = requireCategoryInBudget(tx, budgetId, categoryId);
			if (
				input.linkedAccountId !== undefined &&
				input.linkedAccountId !== null
			) {
				const group = requireGroup(tx, budgetId, current.groupId);
				assertLinkedAccountAllowed(
					tx,
					budgetId,
					mode,
					group.kind,
					input.linkedAccountId,
				);
			}
			tx.update(category)
				.set({
					name: input.name,
					notes: input.notes,
					isHidden: input.isHidden,
					linkedAccountId: input.linkedAccountId,
				})
				.where(eq(category.id, categoryId))
				.run();
		});
	}

	renameGroup(budgetId: string, groupId: string, name: string): void {
		this.updateGroup(budgetId, groupId, { name });
	}

	renameCategory(budgetId: string, categoryId: string, name: string): void {
		this.updateCategory(budgetId, categoryId, { name });
	}

	updateCategoryNotes(
		budgetId: string,
		categoryId: string,
		notes: string | null,
	): void {
		this.updateCategory(budgetId, categoryId, { notes });
	}

	deleteGroup(budgetId: string, groupId: string): void {
		this.db.transaction((tx) => {
			requireGroup(tx, budgetId, groupId);
			transitionRulesNamingDeletedRows(
				tx,
				budgetId,
				"category",
				categoriesInGroup(tx, groupId),
			);
			tx.delete(categoryGroup).where(eq(categoryGroup.id, groupId)).run();
		});
	}

	deleteCategory(
		budgetId: string,
		categoryId: string,
		reassignToCategoryId?: string,
	): void {
		this.db.transaction((tx) => {
			const deleted = requireCategoryInBudget(tx, budgetId, categoryId);
			if (reassignToCategoryId !== undefined) {
				if (reassignToCategoryId === categoryId) {
					throw new CategoryServiceError(
						"Cannot reassign to the category being deleted",
						400,
					);
				}
				requireCategoryInBudget(tx, budgetId, reassignToCategoryId);
				const accountIds = tx
					.select({ id: financialAccount.id })
					.from(financialAccount)
					.where(eq(financialAccount.budgetId, budgetId));
				const transactionIds = tx
					.select({ id: transaction.id })
					.from(transaction)
					.where(inArray(transaction.accountId, accountIds));
				tx.update(transaction)
					.set({ categoryId: reassignToCategoryId })
					.where(
						and(
							eq(transaction.categoryId, categoryId),
							inArray(transaction.accountId, accountIds),
						),
					)
					.run();
				tx.update(transactionSplit)
					.set({ categoryId: reassignToCategoryId })
					.where(
						and(
							eq(transactionSplit.categoryId, categoryId),
							inArray(transactionSplit.transactionId, transactionIds),
						),
					)
					.run();
				tx.update(scheduledTransaction)
					.set({ categoryId: reassignToCategoryId })
					.where(
						and(
							eq(scheduledTransaction.categoryId, categoryId),
							inArray(scheduledTransaction.accountId, accountIds),
						),
					)
					.run();
				const scheduleIds = tx
					.select({ id: scheduledTransaction.id })
					.from(scheduledTransaction)
					.where(inArray(scheduledTransaction.accountId, accountIds));
				tx.update(scheduledTransactionSplit)
					.set({ categoryId: reassignToCategoryId })
					.where(
						and(
							eq(scheduledTransactionSplit.categoryId, categoryId),
							inArray(
								scheduledTransactionSplit.scheduledTransactionId,
								scheduleIds,
							),
						),
					)
					.run();
				repointRulesToCategory(tx, budgetId, categoryId, reassignToCategoryId);
			} else {
				transitionRulesNamingDeletedRows(tx, budgetId, "category", [deleted]);
			}
			tx.delete(category).where(eq(category.id, categoryId)).run();
		});
	}

	reorderGroups(budgetId: string, orderedGroupIds: string[]): void {
		this.db.transaction((tx) => {
			requireBudget(tx, budgetId);
			const ids = applyRequestedOrder(
				orderedGroupIds,
				groupsInBudget(tx, budgetId).map(({ id }) => id),
			);
			ids.forEach((id, sortOrder) => {
				tx.update(categoryGroup)
					.set({ sortOrder })
					.where(eq(categoryGroup.id, id))
					.run();
			});
		});
	}

	reorderCategories(
		budgetId: string,
		groupId: string,
		orderedCategoryIds: string[],
	): void {
		this.db.transaction((tx) => {
			requireGroup(tx, budgetId, groupId);
			const ids = applyRequestedOrder(
				orderedCategoryIds,
				categoriesInGroup(tx, groupId).map(({ id }) => id),
			);
			ids.forEach((id, sortOrder) => {
				tx.update(category).set({ sortOrder }).where(eq(category.id, id)).run();
			});
		});
	}

	moveCategory(
		budgetId: string,
		categoryId: string,
		targetGroupId: string,
		sortOrder: number,
	): void {
		if (!Number.isSafeInteger(sortOrder) || sortOrder < 0) {
			throw new CategoryServiceError(
				"sortOrder must be a nonnegative integer",
				400,
			);
		}
		this.db.transaction((tx) => {
			const current = requireCategoryInBudget(tx, budgetId, categoryId);
			const sourceGroupId = current.groupId;
			const sourceGroup = requireGroup(tx, budgetId, sourceGroupId);
			const targetGroup = requireGroup(tx, budgetId, targetGroupId);
			if (
				sourceGroup.kind !== targetGroup.kind ||
				(current.linkedAccountId !== null && targetGroup.kind !== "cc_payment")
			) {
				throw new CategoryServiceError(
					"Cannot move category across incompatible category group kinds",
					422,
				);
			}
			const idsWithoutMoved = (groupId: string) =>
				categoriesInGroup(tx, groupId)
					.map(({ id }) => id)
					.filter((id) => id !== categoryId);
			const targetIds = idsWithoutMoved(targetGroupId);
			targetIds.splice(sortOrder, 0, categoryId);
			if (sourceGroupId !== targetGroupId) {
				idsWithoutMoved(sourceGroupId).forEach((id, sortOrder) => {
					tx.update(category)
						.set({ sortOrder })
						.where(eq(category.id, id))
						.run();
				});
			}
			targetIds.forEach((id, sortOrder) => {
				tx.update(category)
					.set({ groupId: targetGroupId, sortOrder })
					.where(eq(category.id, id))
					.run();
			});
		});
	}

	toggleGroupHidden(budgetId: string, groupId: string): void {
		this.db.transaction((tx) => {
			requireGroup(tx, budgetId, groupId);
			tx.update(categoryGroup)
				.set({ isHidden: sql`not ${categoryGroup.isHidden}` })
				.where(eq(categoryGroup.id, groupId))
				.run();
		});
	}

	toggleCategoryHidden(budgetId: string, categoryId: string): void {
		this.db.transaction((tx) => {
			requireCategoryInBudget(tx, budgetId, categoryId);
			tx.update(category)
				.set({ isHidden: sql`not ${category.isHidden}` })
				.where(eq(category.id, categoryId))
				.run();
		});
	}
}
