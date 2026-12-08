import { and, eq } from "drizzle-orm";
import { transaction } from "@/db/schema";
import { CONTINUE, type PostedRowStage } from "./types";

/**
 * A row this account already holds (same `externalTransactionId`) is never
 * imported again, so overlapping sync windows stay idempotent. Keyed by
 * account, not connection, so a Reconnect still recognizes earlier rows.
 */
export const skipAlreadySynced: PostedRowStage = (ctx, row) => {
	const existing = ctx.tx
		.select({ id: transaction.id })
		.from(transaction)
		.where(
			and(
				eq(transaction.accountId, ctx.account.id),
				eq(transaction.externalTransactionId, row.externalTransactionId),
			),
		)
		.get();
	return existing
		? { done: true, outcome: "already_synced", transactionId: existing.id }
		: CONTINUE;
};
