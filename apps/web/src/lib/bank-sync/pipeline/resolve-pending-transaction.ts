import { and, asc, eq, inArray, isNotNull, notExists, sql } from "drizzle-orm";
import { pendingTransaction, transaction } from "@/db/schema";
import {
	applyMatch,
	findMatchCandidate,
	TRANSACTION_MATCH_WINDOW_DAYS,
} from "@/lib/bank-sync/transaction-match";
import type { ProviderTransaction } from "@/lib/bank-sync/types";
import { addDays } from "@/lib/contracts/common";
import { CONTINUE, type PostedRowContext, type PostedRowStage } from "./types";

/** A posted row resolves a pending row dated at most this many days away. */
export const PENDING_MATCH_WINDOW_DAYS = 7;

/**
 * The Pending Transaction `row` settles: the one with its external id, else
 * the closest same-amount (so same-sign) one within ±7 days.
 */
function findResolvedPending(ctx: PostedRowContext, row: ProviderTransaction) {
	const inAccount = eq(pendingTransaction.accountId, ctx.account.id);
	const candidateIds = [
		row.externalTransactionId,
		row.pendingExternalTransactionId,
	].filter((id): id is string => Boolean(id));
	const byId = ctx.tx
		.select({ id: pendingTransaction.id })
		.from(pendingTransaction)
		.where(
			and(
				inAccount,
				inArray(pendingTransaction.externalTransactionId, candidateIds),
			),
		)
		.get();
	if (byId) return byId;
	return ctx.tx
		.select({ id: pendingTransaction.id })
		.from(pendingTransaction)
		.where(
			and(
				inAccount,
				eq(pendingTransaction.amount, row.amount),
				sql`${pendingTransaction.date} between ${addDays(row.date, -PENDING_MATCH_WINDOW_DAYS)} and ${addDays(row.date, PENDING_MATCH_WINDOW_DAYS)}`,
			),
		)
		.orderBy(
			asc(
				sql`abs(julianday(${pendingTransaction.date}) - julianday(${row.date}))`,
			),
			asc(pendingTransaction.firstSeenAt),
			asc(pendingTransaction.id),
		)
		.get();
}

/**
 * When a transaction posts, its Pending Transaction disappears. If the user
 * entered that pending row with Enter Now, the posting matches the promoted
 * row before any other Transaction Match candidate; otherwise the posted row
 * continues through the rest of the pipeline.
 *
 * A posting that resolves no pending row (its pending row expired first)
 * still prefers an Entered-Now row whose pending row is gone. One whose
 * pending row is still waiting belongs to that row's own posting.
 */
export const resolvePendingTransaction: PostedRowStage = (ctx, row) => {
	const resolved = findResolvedPending(ctx, row);
	if (resolved) {
		ctx.tx
			.delete(pendingTransaction)
			.where(eq(pendingTransaction.id, resolved.id))
			.run();
	}
	const promoted = findMatchCandidate(ctx.tx, {
		accountId: ctx.account.id,
		amount: row.amount,
		date: row.date,
		windowDays: TRANSACTION_MATCH_WINDOW_DAYS,
		where: resolved
			? eq(transaction.matchedFromPendingId, resolved.id)
			: and(
					isNotNull(transaction.matchedFromPendingId),
					notExists(
						ctx.tx
							.select({ id: pendingTransaction.id })
							.from(pendingTransaction)
							.where(
								eq(pendingTransaction.id, transaction.matchedFromPendingId),
							),
					),
				),
	});
	if (!promoted) return CONTINUE;
	applyMatch(ctx.tx, promoted.id, row, ctx.connection.id);
	return {
		done: true,
		outcome: "matched_entered_now",
		transactionId: promoted.id,
	};
};
