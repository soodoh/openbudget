import { and, eq } from "drizzle-orm";
import { transaction, transactionSplit } from "@/db/schema";
import { isImmutableToSync } from "@/lib/bank-sync/reconciliation";
import { CONTINUE, type PostedRowStage } from "./types";

/**
 * A row this account already holds (same `externalTransactionId`) is never
 * imported again, so overlapping sync windows stay idempotent. When a cursor
 * provider explicitly flags a `modified` update on an unreconciled, unsplit,
 * non-transfer, non-matched synced row, its date, amount, and Original
 * Statement update in place.
 */
export const skipAlreadySynced: PostedRowStage = (ctx, row) => {
	const existing = ctx.tx
		.select({
			id: transaction.id,
			date: transaction.date,
			amount: transaction.amount,
			originalStatement: transaction.originalStatement,
			reconciled: transaction.reconciled,
			entryKind: transaction.entryKind,
			bankConnectionId: transaction.bankConnectionId,
			externalTransactionId: transaction.externalTransactionId,
			matchState: transaction.matchState,
			transferTransactionId: transaction.transferTransactionId,
		})
		.from(transaction)
		.where(
			and(
				eq(transaction.accountId, ctx.account.id),
				eq(transaction.externalTransactionId, row.externalTransactionId),
			),
		)
		.get();
	if (!existing) return CONTINUE;

	if (
		row.modified &&
		!isImmutableToSync(existing) &&
		existing.matchState === "none" &&
		existing.transferTransactionId === null
	) {
		const hasSplits =
			ctx.tx
				.select({ id: transactionSplit.id })
				.from(transactionSplit)
				.where(eq(transactionSplit.transactionId, existing.id))
				.get() !== undefined;
		if (!hasSplits) {
			const nextStatement =
				row.originalStatement ?? existing.originalStatement ?? null;
			const ledgerChanged =
				existing.date !== row.date || existing.amount !== row.amount;
			if (ledgerChanged || existing.originalStatement !== nextStatement) {
				ctx.tx
					.update(transaction)
					.set({
						date: row.date,
						amount: row.amount,
						originalStatement: nextStatement,
						...(ledgerChanged ? { reviewStatus: "needs_review" as const } : {}),
						updatedAt: new Date(),
					})
					.where(eq(transaction.id, existing.id))
					.run();
			}
		}
	}

	return { done: true, outcome: "already_synced", transactionId: existing.id };
};
