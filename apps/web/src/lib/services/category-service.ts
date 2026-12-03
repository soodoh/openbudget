import { and, asc, eq, inArray, max, sql } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "../../db/schema";
import {
	budget,
	category,
	categoryGroup,
	financialAccount,
	scheduledTransaction,
	transaction,
	transactionSplit,
} from "../../db/schema";
import { generateId } from "../id";

type Db = BunSQLiteDatabase<typeof schema>;
type Reader = Pick<Db, "select">;

export class CategoryServiceError extends Error {
	constructor(
		message: string,
		readonly status: 400 | 404,
	) {
		super(message);
	}
}

function requireBudget(db: Reader, budgetId: string) {
	if (
		!db
			.select({ id: budget.id })
			.from(budget)
			.where(eq(budget.id, budgetId))
			.get()
	) {
		throw new CategoryServiceError("Budget not found", 404);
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

	createGroup(
		budgetId: string,
		input: { name: string },
	): typeof categoryGroup.$inferSelect {
		return this.db.transaction((tx) => {
			requireBudget(tx, budgetId);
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
					sortOrder: (maxOrder?.value ?? -1) + 1,
				})
				.returning()
				.get();
		});
	}

	createCategory(
		budgetId: string,
		groupId: string,
		input: { name: string },
	): typeof category.$inferSelect {
		return this.db.transaction((tx) => {
			requireGroup(tx, budgetId, groupId);
			const maxOrder = tx
				.select({ value: max(category.sortOrder) })
				.from(category)
				.where(eq(category.groupId, groupId))
				.get();
			return tx
				.insert(category)
				.values({
					id: generateId(),
					groupId,
					name: input.name,
					sortOrder: (maxOrder?.value ?? -1) + 1,
				})
				.returning()
				.get();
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
		input: { name?: string; notes?: string | null; isHidden?: boolean },
	): void {
		this.db.transaction((tx) => {
			requireCategoryInBudget(tx, budgetId, categoryId);
			tx.update(category)
				.set({ name: input.name, notes: input.notes, isHidden: input.isHidden })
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
			tx.delete(categoryGroup).where(eq(categoryGroup.id, groupId)).run();
		});
	}

	deleteCategory(
		budgetId: string,
		categoryId: string,
		reassignToCategoryId?: string,
	): void {
		this.db.transaction((tx) => {
			requireCategoryInBudget(tx, budgetId, categoryId);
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
			const { groupId: sourceGroupId } = requireCategoryInBudget(
				tx,
				budgetId,
				categoryId,
			);
			requireGroup(tx, budgetId, targetGroupId);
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
