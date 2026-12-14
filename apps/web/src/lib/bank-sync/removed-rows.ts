import { and, eq, inArray } from "drizzle-orm";
import { pendingTransaction, transaction } from "@/db/schema";
import type {
	OutcomeCounts,
	PostedRowContext,
} from "@/lib/bank-sync/pipeline/types";
import { isImmutableToSync } from "@/lib/bank-sync/reconciliation";
import { recordSyncWarning } from "@/lib/bank-sync/sync-warnings";

/**
 * Handles rows the provider reports as removed. Open Pending Transactions are
 * cleared immediately; reconciled ledger rows stay in place and record a
 * warning on the link. Sync never deletes posted ledger rows here.
 */
export function applyRemovedRows(
	ctx: PostedRowContext,
	externalTransactionIds: readonly string[],
): OutcomeCounts {
	if (externalTransactionIds.length === 0) return {};
	const ids = [...externalTransactionIds];
	ctx.tx
		.delete(pendingTransaction)
		.where(
			and(
				eq(pendingTransaction.accountId, ctx.account.id),
				inArray(pendingTransaction.externalTransactionId, ids),
			),
		)
		.run();
	const removed = ctx.tx
		.select({
			id: transaction.id,
			date: transaction.date,
			amount: transaction.amount,
			reconciled: transaction.reconciled,
			entryKind: transaction.entryKind,
			bankConnectionId: transaction.bankConnectionId,
			externalTransactionId: transaction.externalTransactionId,
		})
		.from(transaction)
		.where(
			and(
				eq(transaction.accountId, ctx.account.id),
				inArray(transaction.externalTransactionId, ids),
			),
		)
		.all();
	let kept = 0;
	for (const row of removed) {
		if (!isImmutableToSync(row) || !row.externalTransactionId) continue;
		recordSyncWarning(
			ctx.tx,
			ctx.link.id,
			{
				kind: "reconciled_removed",
				transactionId: row.id,
				externalTransactionId: row.externalTransactionId,
				date: row.date,
				amount: row.amount,
			},
			ctx.now,
		);
		kept += 1;
	}
	return kept > 0 ? { reconciled_removal_kept: kept } : {};
}
