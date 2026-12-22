/**
 * The one writer of a transaction's split lines: their order, their IDs, the
 * Member Attribution they inherit, and their Tags. Runs inside the caller's
 * write transaction, after the caller has checked access and the lines
 * themselves, and written the parent row and any transfer legs.
 */
import { eq, type SQL, sql } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import {
	transaction,
	transactionSplit,
	transactionSplitTag,
} from "@/db/schema";
import type { Minor } from "@/lib/contracts/common";
import type { GoalLink } from "@/lib/contracts/goals";
import { generateId } from "@/lib/id";
import { goalLinkColumns } from "./goal-links";
import { type DbExecutor, ServiceError } from "./payee-service";

export interface SplitLine {
	/** Set to keep a retained or restored line's identity; omitted for a new line. */
	id?: string;
	categoryId: string | null;
	payeeId?: string | null;
	transferTransactionId?: string | null;
	amount: Minor;
	memo?: string | null;
	/** `null` is Shared; omitted inherits the parent transaction's. */
	attributedUserId?: string | null;
	/** Required, so every writer decides it. */
	goalLink: GoalLink | null;
	tagIds: readonly string[];
}

/**
 * ORDER BY key for split lines: the order they were written in, which
 * `replaceSplitLines` makes their display order. Accepts an aliased table.
 */
export function splitLineOrder(table: SQLiteTable = transactionSplit): SQL {
	return sql`${table}.rowid`;
}

/** Makes `lines`, in display order, the transaction's only split lines. */
export function replaceSplitLines(
	db: DbExecutor,
	transactionId: string,
	lines: readonly SplitLine[],
): void {
	const parent = db
		.select({ attributedUserId: transaction.attributedUserId })
		.from(transaction)
		.where(eq(transaction.id, transactionId))
		.get();
	if (!parent) throw new ServiceError(404, "Transaction not found");
	db.delete(transactionSplit)
		.where(eq(transactionSplit.transactionId, transactionId))
		.run();
	if (lines.length === 0) return;

	// The budget grid still reads lines by creation time then ID, so new IDs
	// are allocated in line order.
	const newIds = lines.map(() => generateId()).sort();
	const rows = lines.map(({ goalLink, tagIds, ...line }, index) => ({
		line: {
			id: line.id ?? newIds[index],
			transactionId,
			categoryId: line.categoryId,
			payeeId: line.payeeId,
			transferTransactionId: line.transferTransactionId,
			amount: line.amount,
			memo: line.memo,
			attributedUserId:
				line.attributedUserId === undefined
					? parent.attributedUserId
					: line.attributedUserId,
			...goalLinkColumns(goalLink),
		},
		tagIds,
	}));
	db.insert(transactionSplit)
		.values(rows.map(({ line }) => line))
		.run();
	const placements = rows.flatMap(({ line, tagIds }) =>
		[...new Set(tagIds)].map((tagId) => ({ splitId: line.id, tagId })),
	);
	if (placements.length > 0) {
		db.insert(transactionSplitTag).values(placements).run();
	}
}
