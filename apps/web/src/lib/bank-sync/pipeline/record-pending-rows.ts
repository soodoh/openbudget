import { and, eq, lte } from "drizzle-orm";
import { pendingTransaction } from "@/db/schema";
import { PENDING_TRANSACTION_TTL_DAYS } from "@/lib/bank-sync/pending-transactions";
import type { ProviderTransaction } from "@/lib/bank-sync/types";
import { generateId } from "@/lib/id";
import type {
	OutcomeCounts,
	PostedRowContext,
	StageOutcomeKind,
} from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Records the pending rows the bank reported for one linked account as
 * Pending Transactions: ones not reported for 14 days are removed, new ones
 * are added, and ones seen before are refreshed.
 * Runs before the account's posted rows so a posting in the same sync can
 * resolve them.
 */
export function recordPendingRows(
	ctx: PostedRowContext,
	rows: readonly ProviderTransaction[],
): OutcomeCounts {
	const counts: OutcomeCounts = {};
	const count = (outcome: StageOutcomeKind) => {
		counts[outcome] = (counts[outcome] ?? 0) + 1;
	};
	const expired = ctx.tx
		.delete(pendingTransaction)
		.where(
			and(
				eq(pendingTransaction.accountId, ctx.account.id),
				lte(pendingTransaction.expiresAt, ctx.now),
			),
		)
		.returning({ id: pendingTransaction.id })
		.all();
	if (expired.length > 0) counts.pending_expired = expired.length;
	const expiresAt = new Date(
		ctx.now.getTime() + PENDING_TRANSACTION_TTL_DAYS * DAY_MS,
	);
	for (const row of rows) {
		const fields = {
			bankConnectionId: ctx.connection.id,
			date: row.date,
			amount: row.amount,
			originalStatement: row.originalStatement,
			payeeName: row.payeeName,
			expiresAt,
		};
		const existing = ctx.tx
			.select({ id: pendingTransaction.id })
			.from(pendingTransaction)
			.where(
				and(
					eq(pendingTransaction.accountId, ctx.account.id),
					eq(
						pendingTransaction.externalTransactionId,
						row.externalTransactionId,
					),
				),
			)
			.get();
		if (existing) {
			ctx.tx
				.update(pendingTransaction)
				.set(fields)
				.where(eq(pendingTransaction.id, existing.id))
				.run();
			count("pending_refreshed");
			continue;
		}
		ctx.tx
			.insert(pendingTransaction)
			.values({
				id: generateId(),
				accountId: ctx.account.id,
				externalTransactionId: row.externalTransactionId,
				firstSeenAt: ctx.now,
				...fields,
			})
			.run();
		count("pending_added");
	}
	return counts;
}
