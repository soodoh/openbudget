import { and, desc, eq } from "drizzle-orm";
import { focusedView, focusedViewCategory } from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import type {
	SavedFocusedView,
	SaveFocusedViewInput,
} from "@/lib/contracts/focused-views";
import { generateId } from "@/lib/id";
import {
	type DbExecutor,
	type LedgerDb,
	requireBudget,
	requireCategories,
	requireWriteRole,
	ServiceError,
} from "./payee-service";

function listViews(db: DbExecutor, budgetId: string): SavedFocusedView[] {
	const rows = db
		.select({
			id: focusedView.id,
			name: focusedView.name,
			categoryId: focusedViewCategory.categoryId,
		})
		.from(focusedView)
		.leftJoin(
			focusedViewCategory,
			eq(focusedViewCategory.viewId, focusedView.id),
		)
		.where(eq(focusedView.budgetId, budgetId))
		.orderBy(
			focusedView.sortOrder,
			focusedView.id,
			focusedViewCategory.categoryId,
		)
		.all();
	const views = new Map<string, SavedFocusedView>();
	for (const { id, name, categoryId } of rows) {
		let view = views.get(id);
		if (!view) {
			view = { id, name, categoryIds: [] };
			views.set(id, view);
		}
		if (categoryId !== null) view.categoryIds.push(categoryId);
	}
	return [...views.values()];
}

function addCategories(db: DbExecutor, viewId: string, categoryIds: string[]) {
	if (categoryIds.length > 0) {
		db.insert(focusedViewCategory)
			.values(categoryIds.map((categoryId) => ({ viewId, categoryId })))
			.run();
	}
}

function insertView(
	db: DbExecutor,
	budgetId: string,
	sortOrder: number,
	input: SaveFocusedViewInput,
) {
	const { name, categoryIds } = input;
	const id = generateId();
	db.insert(focusedView).values({ id, budgetId, name, sortOrder }).run();
	addCategories(db, id, categoryIds);
	return { id, name, categoryIds };
}

function viewInBudget(budgetId: string, viewId: string) {
	return and(eq(focusedView.budgetId, budgetId), eq(focusedView.id, viewId));
}

export function cloneFocusedViews(
	tx: DbExecutor,
	sourceBudgetId: string,
	targetBudgetId: string,
	categoryIds: ReadonlyMap<string, string>,
): void {
	for (const [sortOrder, view] of listViews(tx, sourceBudgetId).entries()) {
		insertView(tx, targetBudgetId, sortOrder, {
			name: view.name,
			categoryIds: view.categoryIds.flatMap((id) => {
				const mapped = categoryIds.get(id);
				return mapped === undefined ? [] : [mapped];
			}),
		});
	}
}

export class FocusedViewService {
	constructor(private readonly db: LedgerDb) {}

	list(budgetId: string): SavedFocusedView[] {
		return listViews(this.db, budgetId);
	}

	create(
		budgetId: string,
		input: SaveFocusedViewInput,
		role: BudgetRole,
	): SavedFocusedView {
		requireWriteRole(role);
		return this.db.transaction((tx) => {
			requireBudget(tx, budgetId);
			const categoryIds = [...new Set(input.categoryIds)];
			requireCategories(tx, budgetId, categoryIds);
			const last = tx
				.select({ sortOrder: focusedView.sortOrder })
				.from(focusedView)
				.where(eq(focusedView.budgetId, budgetId))
				.orderBy(desc(focusedView.sortOrder))
				.get();
			return insertView(tx, budgetId, (last?.sortOrder ?? -1) + 1, {
				...input,
				categoryIds,
			});
		});
	}

	update(
		budgetId: string,
		viewId: string,
		input: SaveFocusedViewInput,
		role: BudgetRole,
	): void {
		requireWriteRole(role);
		this.db.transaction((tx) => {
			const categoryIds = [...new Set(input.categoryIds)];
			requireCategories(tx, budgetId, categoryIds);
			const result = tx
				.update(focusedView)
				.set({ name: input.name })
				.where(viewInBudget(budgetId, viewId))
				.returning({ id: focusedView.id })
				.get();
			if (!result) throw new ServiceError(404, "Focused View not found");
			tx.delete(focusedViewCategory)
				.where(eq(focusedViewCategory.viewId, viewId))
				.run();
			addCategories(tx, viewId, categoryIds);
		});
	}

	reorder(budgetId: string, viewIds: string[], role: BudgetRole): void {
		requireWriteRole(role);
		this.db.transaction((tx) => {
			const existing = tx
				.select({ id: focusedView.id })
				.from(focusedView)
				.where(eq(focusedView.budgetId, budgetId))
				.all();
			const requested = new Set(viewIds);
			if (
				requested.size !== viewIds.length ||
				existing.length !== requested.size ||
				existing.some(({ id }) => !requested.has(id))
			) {
				throw new ServiceError(
					409,
					"Reorder must include each Focused View in this Budget exactly once",
				);
			}
			for (const [sortOrder, id] of viewIds.entries()) {
				tx.update(focusedView)
					.set({ sortOrder })
					.where(viewInBudget(budgetId, id))
					.run();
			}
		});
	}

	delete(budgetId: string, viewId: string, role: BudgetRole): void {
		requireWriteRole(role);
		const result = this.db
			.delete(focusedView)
			.where(viewInBudget(budgetId, viewId))
			.returning({ id: focusedView.id })
			.get();
		if (!result) throw new ServiceError(404, "Focused View not found");
	}
}
