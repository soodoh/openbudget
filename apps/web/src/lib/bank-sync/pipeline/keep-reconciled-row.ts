import { and, eq } from "drizzle-orm";
import { transaction } from "@/db/schema";
import { isImmutableToSync } from "@/lib/bank-sync/reconciliation";
import { recordSyncWarning } from "@/lib/bank-sync/sync-warnings";
import { CONTINUE, type PostedRowStage } from "./types";

/**
 * A provider update to a reconciled row (same `externalTransactionId`, new
 * date or amount) never changes it: the row stays as reconciled and the link
 * records a warning for the health card. Unchanged rows pass on.
 */
export const keepReconciledRow: PostedRowStage = (ctx, row) => {
	const existing = ctx.tx
		.select({
			id: transaction.id,
			date: transaction.date,
			amount: transaction.amount,
			reconciled: transaction.reconciled,
			entryKind: transaction.entryKind,
			bankConnectionId: transaction.bankConnectionId,
			externalTransactionId: transaction.externalTransactionId,
			matched: transaction.matchedPreviousSnapshot,
		})
		.from(transaction)
		.where(
			and(
				eq(transaction.accountId, ctx.account.id),
				eq(transaction.externalTransactionId, row.externalTransactionId),
			),
		)
		.get();
	if (!existing || !isImmutableToSync(existing)) return CONTINUE;
	// A matched row keeps the user's date; compare with what the bank posted.
	const imported = existing.matched?.imported ?? existing;
	if (imported.date === row.date && imported.amount === row.amount) {
		return CONTINUE;
	}
	recordSyncWarning(
		ctx.tx,
		ctx.link.id,
		{
			kind: "reconciled_changed",
			transactionId: existing.id,
			externalTransactionId: row.externalTransactionId,
			date: existing.date,
			amount: existing.amount,
			providerDate: row.date,
			providerAmount: row.amount,
		},
		ctx.now,
	);
	return {
		done: true,
		outcome: "reconciled_kept",
		transactionId: existing.id,
	};
};
