import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "@/db/schema";
import { financialAccount, transaction, transactionSplit } from "@/db/schema";

import type { ReviewQueueSummary } from "@/lib/contracts/budget";

type Db = BunSQLiteDatabase<typeof schema>;

function queuedRows(budgetId: string) {
	return and(
		eq(financialAccount.budgetId, budgetId),
		eq(transaction.reviewStatus, "needs_review"),
		eq(transaction.entryKind, "normal"),
		eq(transaction.isHidden, false),
	);
}

/**
 * The Review Queue is the Budget's `Needs Review` rows (ADR-0007). Opening and
 * Adjustment entries and Pending Transactions never enter it.
 */
export class ReviewQueueService {
	constructor(private db: Db) {}

	/** How many rows the Budget's Review Queue holds. */
	total(budgetId: string): number {
		return this.count(queuedRows(budgetId));
	}

	private count(where: ReturnType<typeof and>): number {
		return (
			this.db
				.select({ count: sql<number>`count(*)` })
				.from(transaction)
				.innerJoin(
					financialAccount,
					eq(financialAccount.id, transaction.accountId),
				)
				.where(where)
				.get()?.count ?? 0
		);
	}

	summary(budgetId: string, userId: string): ReviewQueueSummary {
		const queued = queuedRows(budgetId);
		const count = (where: ReturnType<typeof and>) =>
			this.count(and(queued, where));
		const byReviewer = this.db
			.select({
				userId: transaction.reviewerId,
				count: sql<number>`count(*)`,
			})
			.from(transaction)
			.innerJoin(
				financialAccount,
				eq(financialAccount.id, transaction.accountId),
			)
			.where(and(queued, isNotNull(transaction.reviewerId)))
			.groupBy(transaction.reviewerId)
			.all()
			.flatMap((row) =>
				row.userId === null || row.userId === userId
					? []
					: [{ userId: row.userId, count: row.count }],
			)
			.sort((a, b) => b.count - a.count || a.userId.localeCompare(b.userId));
		const hasSplits = sql`exists (select 1 from ${transactionSplit} where ${transactionSplit.transactionId} = ${transaction.id})`;
		return {
			total: this.total(budgetId),
			assignedToMe: count(eq(transaction.reviewerId, userId)),
			anyone: count(isNull(transaction.reviewerId)),
			byReviewer,
			groups: {
				uncategorized: count(
					and(
						eq(financialAccount.onBudget, true),
						isNull(transaction.categoryId),
						isNull(transaction.transferTransactionId),
						sql`not ${hasSplits}`,
					),
				),
				matchedImports: count(eq(transaction.matchState, "matched")),
				transfers: count(isNotNull(transaction.transferTransactionId)),
			},
		};
	}
}
