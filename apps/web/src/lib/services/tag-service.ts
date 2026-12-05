import { and, asc, eq, max, sql } from "drizzle-orm";
import { z } from "zod";
import { tag } from "@/db/schema";
import {
	type BudgetRole,
	isValidTagColor,
	TAG_COLORS,
	type TagColor,
} from "@/lib/contracts/common";
import type {
	CreateTagInput,
	TagSummary,
	TagUsageCounts,
	UpdateTagInput,
} from "@/lib/contracts/ledger";
import { generateId } from "@/lib/id";
import {
	type DbExecutor,
	ledgerInput,
	requireBudget,
	ServiceError,
} from "@/lib/services/payee-service";

export const EMPTY_TAG_USAGE: TagUsageCounts = {
	transactions: 0,
	splits: 0,
	scheduledTransactions: 0,
	total: 0,
};

/**
 * Extension seam for downstream tag attachment tables (#70: transaction_tag,
 * transaction_split_tag, scheduled_transaction_tag) to provide live usage counts
 * without coupling TagService's catalog contract to attachment tables yet.
 */
export interface TagUsageCountProvider {
	getUsageCounts(
		db: DbExecutor,
		budgetId: string,
		tagIds: readonly string[],
	): Map<string, TagUsageCounts>;
}

const defaultTagUsageCountProvider: TagUsageCountProvider = {
	getUsageCounts: () => new Map(),
};

export interface TagServiceOptions {
	usageCountProvider?: TagUsageCountProvider;
}

const tagColorSchema = z.enum(TAG_COLORS);
const tagNameSchema = z.string().trim().min(1).max(50);

const createTagSchema = z.object({
	name: tagNameSchema,
	color: tagColorSchema.optional(),
});

const updateTagSchema = z.object({
	name: tagNameSchema.optional(),
	color: tagColorSchema.optional(),
	isArchived: z.boolean().optional(),
	sortOrder: z.number().int().min(0).optional(),
});

const reorderTagsSchema = z.object({
	orderedIds: z.array(z.string().min(1)),
});

function foldTagName(name: string): string {
	return name.trim().toLocaleLowerCase();
}

function normalizeTagColor(color: string): TagColor {
	return isValidTagColor(color) ? color : "slate";
}

function requireTagWriteRole(actorRole: BudgetRole): void {
	if (actorRole === "viewer") {
		throw new ServiceError(403, "Forbidden");
	}
}

function applyRequestedOrder(
	orderedIds: string[],
	existingIds: string[],
): string[] {
	const remaining = new Set(existingIds);
	for (const id of orderedIds) {
		if (!remaining.delete(id)) {
			throw new ServiceError(
				400,
				"Reorder contains an unknown or duplicate tag ID",
			);
		}
	}
	return [...orderedIds, ...remaining];
}

export class TagService {
	private readonly usageCountProvider: TagUsageCountProvider;

	constructor(
		private readonly db: DbExecutor,
		options?: TagServiceOptions,
	) {
		this.usageCountProvider =
			options?.usageCountProvider ?? defaultTagUsageCountProvider;
	}

	list(
		budgetId: string,
		options?: { includeArchived?: boolean },
	): TagSummary[] {
		requireBudget(this.db, budgetId);
		const includeArchived = options?.includeArchived ?? true;
		const rows = this.db
			.select()
			.from(tag)
			.where(
				includeArchived
					? eq(tag.budgetId, budgetId)
					: and(eq(tag.budgetId, budgetId), eq(tag.isArchived, false)),
			)
			.orderBy(asc(tag.sortOrder), asc(sql`lower(${tag.name})`), asc(tag.id))
			.all();
		return this.hydrateUsage(this.db, budgetId, rows);
	}

	getById(budgetId: string, tagId: string): TagSummary {
		const row = this.db
			.select()
			.from(tag)
			.where(this.scope(budgetId, tagId))
			.get();
		if (!row) {
			throw new ServiceError(404, "Tag not found");
		}
		return this.hydrateUsage(this.db, budgetId, [row])[0];
	}

	create(
		budgetId: string,
		draft: CreateTagInput,
		actorRole: BudgetRole = "editor",
	): TagSummary {
		requireTagWriteRole(actorRole);
		const input = ledgerInput(createTagSchema, draft);
		return this.db.transaction(
			(tx) => {
				requireBudget(tx, budgetId);
				this.assertUniqueName(tx, budgetId, input.name);
				const maxOrder = tx
					.select({ value: max(tag.sortOrder) })
					.from(tag)
					.where(eq(tag.budgetId, budgetId))
					.get();
				const row = tx
					.insert(tag)
					.values({
						id: generateId(),
						budgetId,
						name: input.name,
						color: input.color ?? "slate",
						isArchived: false,
						sortOrder: (maxOrder?.value ?? -1) + 1,
					})
					.returning()
					.get();
				return this.hydrateUsage(tx, budgetId, [row])[0];
			},
			{ behavior: "immediate" },
		);
	}

	update(
		budgetId: string,
		tagId: string,
		draft: UpdateTagInput,
		actorRole: BudgetRole = "editor",
	): TagSummary {
		requireTagWriteRole(actorRole);
		const input = ledgerInput(updateTagSchema, draft);
		return this.db.transaction(
			(tx) => {
				const existing = tx
					.select()
					.from(tag)
					.where(this.scope(budgetId, tagId))
					.get();
				if (!existing) {
					throw new ServiceError(404, "Tag not found");
				}
				if (input.name !== undefined) {
					this.assertUniqueName(tx, budgetId, input.name, tagId);
				}
				const changes: Partial<typeof tag.$inferInsert> = {};
				if (input.name !== undefined) changes.name = input.name;
				if (input.color !== undefined) changes.color = input.color;
				if (input.isArchived !== undefined)
					changes.isArchived = input.isArchived;
				if (input.sortOrder !== undefined) changes.sortOrder = input.sortOrder;

				const row =
					Object.keys(changes).length === 0
						? existing
						: tx
								.update(tag)
								.set({ ...changes, updatedAt: new Date() })
								.where(this.scope(budgetId, tagId))
								.returning()
								.get();
				if (!row) {
					throw new ServiceError(404, "Tag not found");
				}
				return this.hydrateUsage(tx, budgetId, [row])[0];
			},
			{ behavior: "immediate" },
		);
	}

	reorder(
		budgetId: string,
		orderedIds: string[],
		actorRole: BudgetRole = "editor",
	): TagSummary[] {
		requireTagWriteRole(actorRole);
		const input = ledgerInput(reorderTagsSchema, { orderedIds });
		return this.db.transaction(
			(tx) => {
				requireBudget(tx, budgetId);
				const existing = tx
					.select()
					.from(tag)
					.where(eq(tag.budgetId, budgetId))
					.orderBy(asc(tag.sortOrder), asc(tag.id))
					.all();
				const nextOrder = applyRequestedOrder(
					input.orderedIds,
					existing.map((row) => row.id),
				);
				const now = new Date();
				nextOrder.forEach((id, sortOrder) => {
					tx.update(tag)
						.set({ sortOrder, updatedAt: now })
						.where(this.scope(budgetId, id))
						.run();
				});
				const updated = tx
					.select()
					.from(tag)
					.where(eq(tag.budgetId, budgetId))
					.orderBy(
						asc(tag.sortOrder),
						asc(sql`lower(${tag.name})`),
						asc(tag.id),
					)
					.all();
				return this.hydrateUsage(tx, budgetId, updated);
			},
			{ behavior: "immediate" },
		);
	}

	delete(
		budgetId: string,
		tagId: string,
		actorRole: BudgetRole = "editor",
	): { deletedTagId: string; removedUsageCount: number } {
		requireTagWriteRole(actorRole);
		return this.db.transaction(
			(tx) => {
				const existing = tx
					.select({ id: tag.id })
					.from(tag)
					.where(this.scope(budgetId, tagId))
					.get();
				if (!existing) {
					throw new ServiceError(404, "Tag not found");
				}
				const usage =
					this.usageCountProvider
						.getUsageCounts(tx, budgetId, [tagId])
						.get(tagId) ?? EMPTY_TAG_USAGE;
				tx.delete(tag).where(this.scope(budgetId, tagId)).run();
				return {
					deletedTagId: tagId,
					removedUsageCount: usage.total,
				};
			},
			{ behavior: "immediate" },
		);
	}

	private assertUniqueName(
		tx: DbExecutor,
		budgetId: string,
		name: string,
		excludeTagId?: string,
	): void {
		const folded = foldTagName(name);
		const conflict = tx
			.select({ id: tag.id, name: tag.name })
			.from(tag)
			.where(eq(tag.budgetId, budgetId))
			.all()
			.find(
				(row) => row.id !== excludeTagId && foldTagName(row.name) === folded,
			);
		if (conflict) {
			throw new ServiceError(409, "A tag with this name already exists");
		}
	}

	private hydrateUsage(
		db: DbExecutor,
		budgetId: string,
		rows: Array<typeof tag.$inferSelect>,
	): TagSummary[] {
		if (rows.length === 0) return [];
		const usageMap = this.usageCountProvider.getUsageCounts(
			db,
			budgetId,
			rows.map((row) => row.id),
		);
		return rows.map((row) => {
			const usage = usageMap.get(row.id) ?? EMPTY_TAG_USAGE;
			return {
				id: row.id,
				budgetId: row.budgetId,
				name: row.name,
				color: normalizeTagColor(row.color),
				isArchived: row.isArchived,
				sortOrder: row.sortOrder,
				usageCount: usage.total,
				usage: { ...usage },
			};
		});
	}

	private scope(budgetId: string, tagId: string) {
		return and(eq(tag.budgetId, budgetId), eq(tag.id, tagId));
	}
}
