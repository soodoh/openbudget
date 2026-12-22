import { and, asc, eq, gt, inArray, max, sql } from "drizzle-orm";
import { z } from "zod";
import {
	scheduledTransactionSplitTag,
	scheduledTransactionTag,
	tag,
	transactionSplitTag,
	transactionTag,
} from "@/db/schema";
import {
	type BudgetRole,
	isValidTagColor,
	TAG_COLORS,
	type TagColor,
} from "@/lib/contracts/common";
import type {
	CreateTagInput,
	TagReference,
	TagSummary,
	TagUsageCounts,
	UpdateTagInput,
} from "@/lib/contracts/ledger";
import { generateId } from "@/lib/id";
import {
	type DbExecutor,
	ledgerInput,
	requireBudget,
	requireWriteRole,
	ServiceError,
} from "@/lib/services/payee-service";
import { transitionRulesNamingDeletedRows } from "@/lib/services/transaction-rule-warnings";

export const EMPTY_TAG_USAGE: TagUsageCounts = {
	transactions: 0,
	splits: 0,
	scheduledTransactions: 0,
	total: 0,
};

const TAG_ORDER_BY = [
	asc(tag.sortOrder),
	asc(sql`lower(${tag.name})`),
	asc(tag.id),
] as const;

function getTagUsageCounts(
	db: DbExecutor,
	budgetId: string,
	tagIds: readonly string[],
): Map<string, TagUsageCounts> {
	const distinct = [...new Set(tagIds)];
	const counts = new Map<string, TagUsageCounts>();
	if (distinct.length === 0) return counts;

	const getEntry = (tagId: string): TagUsageCounts => {
		let entry = counts.get(tagId);
		if (!entry) {
			entry = {
				transactions: 0,
				splits: 0,
				scheduledTransactions: 0,
				total: 0,
			};
			counts.set(tagId, entry);
		}
		return entry;
	};

	const txRows = db
		.select({
			tagId: transactionTag.tagId,
			count: sql<number>`count(*)`,
		})
		.from(transactionTag)
		.innerJoin(tag, eq(tag.id, transactionTag.tagId))
		.where(
			and(eq(tag.budgetId, budgetId), inArray(transactionTag.tagId, distinct)),
		)
		.groupBy(transactionTag.tagId)
		.all();
	for (const row of txRows) {
		const entry = getEntry(row.tagId);
		entry.transactions = Number(row.count);
	}

	const splitRows = db
		.select({
			tagId: transactionSplitTag.tagId,
			count: sql<number>`count(*)`,
		})
		.from(transactionSplitTag)
		.innerJoin(tag, eq(tag.id, transactionSplitTag.tagId))
		.where(
			and(
				eq(tag.budgetId, budgetId),
				inArray(transactionSplitTag.tagId, distinct),
			),
		)
		.groupBy(transactionSplitTag.tagId)
		.all();
	for (const row of splitRows) {
		const entry = getEntry(row.tagId);
		entry.splits = Number(row.count);
	}

	const scheduleRows = db
		.select({
			tagId: scheduledTransactionTag.tagId,
			count: sql<number>`count(*)`,
		})
		.from(scheduledTransactionTag)
		.innerJoin(tag, eq(tag.id, scheduledTransactionTag.tagId))
		.where(
			and(
				eq(tag.budgetId, budgetId),
				inArray(scheduledTransactionTag.tagId, distinct),
			),
		)
		.groupBy(scheduledTransactionTag.tagId)
		.all();
	for (const row of scheduleRows) {
		const entry = getEntry(row.tagId);
		entry.scheduledTransactions = Number(row.count);
	}

	const scheduleSplitRows = db
		.select({
			tagId: scheduledTransactionSplitTag.tagId,
			count: sql<number>`count(*)`,
		})
		.from(scheduledTransactionSplitTag)
		.innerJoin(tag, eq(tag.id, scheduledTransactionSplitTag.tagId))
		.where(
			and(
				eq(tag.budgetId, budgetId),
				inArray(scheduledTransactionSplitTag.tagId, distinct),
			),
		)
		.groupBy(scheduledTransactionSplitTag.tagId)
		.all();
	for (const row of scheduleSplitRows) {
		getEntry(row.tagId).scheduledTransactions += Number(row.count);
	}

	for (const entry of counts.values()) {
		entry.total =
			entry.transactions + entry.splits + entry.scheduledTransactions;
	}
	return counts;
}

export function normalizeTagColor(color: string): TagColor {
	return isValidTagColor(color) ? color : "slate";
}

export function toTagReference(row: {
	id: string;
	name: string;
	color: string;
	isArchived: boolean;
}): TagReference {
	return {
		id: row.id,
		name: row.name,
		color: normalizeTagColor(row.color),
		isArchived: row.isArchived,
	};
}

const TAG_ATTACHMENT_TABLES = {
	transaction: {
		table: transactionTag,
		ownerId: transactionTag.transactionId,
		tagId: transactionTag.tagId,
	},
	split: {
		table: transactionSplitTag,
		ownerId: transactionSplitTag.splitId,
		tagId: transactionSplitTag.tagId,
	},
	scheduledTransaction: {
		table: scheduledTransactionTag,
		ownerId: scheduledTransactionTag.scheduledTransactionId,
		tagId: scheduledTransactionTag.tagId,
	},
	scheduledTransactionSplit: {
		table: scheduledTransactionSplitTag,
		ownerId: scheduledTransactionSplitTag.splitId,
		tagId: scheduledTransactionSplitTag.tagId,
	},
} as const;

export type TagAttachmentTarget = keyof typeof TAG_ATTACHMENT_TABLES;

export function loadTagsByOwnerId(
	db: DbExecutor,
	target: TagAttachmentTarget,
	ownerIds: readonly string[],
): Map<string, TagReference[]> {
	const map = new Map<string, TagReference[]>();
	if (ownerIds.length === 0) return map;
	const { table, ownerId, tagId } = TAG_ATTACHMENT_TABLES[target];
	const rows = db
		.select({
			ownerId: sql<string>`${ownerId}`,
			id: tag.id,
			name: tag.name,
			color: tag.color,
			isArchived: tag.isArchived,
		})
		.from(table)
		.innerJoin(tag, eq(tag.id, tagId))
		.where(inArray(ownerId, [...ownerIds]))
		.orderBy(...TAG_ORDER_BY)
		.all();
	for (const row of rows) {
		const ref = toTagReference(row);
		const existing = map.get(row.ownerId);
		if (existing) existing.push(ref);
		else map.set(row.ownerId, [ref]);
	}
	return map;
}

export function requireTags(
	db: DbExecutor,
	budgetId: string,
	ids: readonly string[],
): string[] {
	const distinct = [...new Set(ids)];
	if (distinct.length === 0) return [];
	const found = db
		.select({ id: tag.id })
		.from(tag)
		.where(and(eq(tag.budgetId, budgetId), inArray(tag.id, distinct)))
		.all();
	if (found.length !== distinct.length) {
		throw new ServiceError(404, "Tag not found");
	}
	return distinct;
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
	constructor(private readonly db: DbExecutor) {}

	/** With `changedAfterRevision`, only Tags changed after that Budget Revision. */
	list(
		budgetId: string,
		options?: { includeArchived?: boolean; changedAfterRevision?: number },
	): TagSummary[] {
		requireBudget(this.db, budgetId);
		const includeArchived = options?.includeArchived ?? true;
		const changedAfter = options?.changedAfterRevision;
		const rows = this.db
			.select()
			.from(tag)
			.where(
				and(
					eq(tag.budgetId, budgetId),
					includeArchived ? undefined : eq(tag.isArchived, false),
					changedAfter === undefined
						? undefined
						: gt(tag.updatedRevision, changedAfter),
				),
			)
			.orderBy(...TAG_ORDER_BY)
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
		requireWriteRole(actorRole);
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
		requireWriteRole(actorRole);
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
		requireWriteRole(actorRole);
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
					.orderBy(...TAG_ORDER_BY)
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
		requireWriteRole(actorRole);
		return this.db.transaction(
			(tx) => {
				const existing = tx
					.select({ id: tag.id, name: tag.name })
					.from(tag)
					.where(this.scope(budgetId, tagId))
					.get();
				if (!existing) {
					throw new ServiceError(404, "Tag not found");
				}
				const usage =
					getTagUsageCounts(tx, budgetId, [tagId]).get(tagId) ??
					EMPTY_TAG_USAGE;
				transitionRulesNamingDeletedRows(tx, budgetId, "tag", [existing]);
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
		const usageMap = getTagUsageCounts(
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
