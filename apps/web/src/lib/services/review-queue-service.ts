import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "@/db/schema";
import { financialAccount, transaction, transactionSplit } from "@/db/schema";

type Db = BunSQLiteDatabase<typeof schema>;

/** What the Review Queue header, tabs and navigation badge show. */
export interface ReviewQueueSummary {
	/** Every row that needs review. */
	total: number;
	/** Assigned to the asking member. */
	assignedToMe: number;
	/** Anyone: no Reviewer assigned. */
	anyone: number;
	/** Rows assigned to each other member, most first. */
	byReviewer: { userId: string; count: number }[];
	/** The YNAB-style batch groupings; a row can sit in more than one. */
	groups: {
		uncategorized: number;
		matchedImports: number;
		transfers: number;
	};
}

/**
 * The Review Queue is the Budget's `Needs Review` rows (ADR-0007). Opening and
 * Adjustment entries and Pending Transactions never enter it.
 */
export class ReviewQueueService {
	constructor(private db: Db) {}

	summary(budgetId: string, userId: string): ReviewQueueSummary {
		const queued = and(
			eq(financialAccount.budgetId, budgetId),
			eq(transaction.reviewStatus, "needs_review"),
			eq(transaction.entryKind, "normal"),
		);
		const count = (where?: ReturnType<typeof and>) =>
			this.db
				.select({ count: sql<number>`count(*)` })
				.from(transaction)
				.innerJoin(
					financialAccount,
					eq(financialAccount.id, transaction.accountId),
				)
				.where(and(queued, where))
				.get()?.count ?? 0;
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
			total: count(),
			assignedToMe: count(eq(transaction.reviewerId, userId)),
			anyone: count(isNull(transaction.reviewerId)),
			byReviewer,
			groups: {
				uncategorized: count(
					and(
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
