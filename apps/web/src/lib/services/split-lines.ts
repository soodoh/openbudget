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
 * Makes `lines`, in display order, the transaction's only split lines. The
 * parent row must already hold its final Member Attribution, and the other
 * sides of split transfers must exist. The caller owns the write transaction
 * and every check on the lines.
 */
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
	// ascend in line order too.
	const newIds = lines.map(() => generateId()).sort();
	const rows = lines.map(({ id, goalLink, tagIds, ...line }, index) => ({
		tagIds,
		values: {
			...goalLinkColumns(goalLink),
			id: id ?? newIds[index],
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
		},
	}));
	db.insert(transactionSplit)
		.values(rows.map(({ values }) => values))
		.run();
	const placements = rows.flatMap(({ tagIds, values }) =>
		[...new Set(tagIds)].map((tagId) => ({ splitId: values.id, tagId })),
	);
	if (placements.length > 0) {
		db.insert(transactionSplitTag).values(placements).run();
	}
}

/**
 * ORDER BY key for split lines: insertion order, which `replaceSplitLines`
 * makes the display order. Accepts an aliased table.
 */
export function splitLineOrder(table: SQLiteTable = transactionSplit): SQL {
	return sql`${table}.rowid`;
}
