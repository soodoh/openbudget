import { and, eq, inArray } from "drizzle-orm";
import { transaction } from "@/db/schema";
import type {
	OutcomeCounts,
	PostedRowContext,
} from "@/lib/bank-sync/pipeline/types";
import { isImmutableToSync } from "@/lib/bank-sync/reconciliation";
import { recordSyncWarning } from "@/lib/bank-sync/sync-warnings";

/**
 * Handles rows the provider reports as removed. A reconciled row stays in
 * place and the link records a warning. Sync never deletes ledger rows
 * here; other removed ids are left as they are. Returns the outcome counts.
 */
export function applyRemovedRows(
	ctx: PostedRowContext,
	externalTransactionIds: readonly string[],
): OutcomeCounts {
	if (externalTransactionIds.length === 0) return {};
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
				inArray(transaction.externalTransactionId, [...externalTransactionIds]),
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
