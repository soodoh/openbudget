/**
 * `Balance Only` Sync Mode: a Tracking Account follows the bank's balance
 * without importing transactions. Each sync keeps one reconciled Balance
 * Sync Adjustment per day for the difference and records that day's Account
 * Balance Snapshot.
 */
import { and, eq, sql } from "drizzle-orm";
import { transaction } from "@/db/schema";
import type {
	OutcomeCounts,
	PostedRowContext,
} from "@/lib/bank-sync/pipeline/types";
import {
	BALANCE_SYNC_ADJUSTMENT_ID_PREFIX,
	isImmutableToSync,
} from "@/lib/bank-sync/reconciliation";
import type { Day, Minor } from "@/lib/contracts/common";
import { writeAccountBalanceSnapshot } from "@/lib/services/account-balance-snapshot-service";
import { postSystemBalanceEntry } from "@/lib/services/account-service";

/**
 * Makes the account's working balance equal the bank's `balance` with that
 * day's Balance Sync Adjustment (created, resized, or removed when the
 * balances agree) and writes the day's snapshot with source `sync`. Runs
 * inside the sync's write transaction. Returns the outcome counts.
 */
export function applyBalanceOnly(
	ctx: PostedRowContext,
	{ balance, today }: { balance: Minor; today: Day },
): OutcomeCounts {
	const { tx, account } = ctx;
	const externalTransactionId = `${BALANCE_SYNC_ADJUSTMENT_ID_PREFIX}${today}`;
	const existing = tx
		.select({
			id: transaction.id,
			amount: transaction.amount,
			reconciled: transaction.reconciled,
			entryKind: transaction.entryKind,
			bankConnectionId: transaction.bankConnectionId,
			externalTransactionId: transaction.externalTransactionId,
		})
		.from(transaction)
		.where(
			and(
				eq(transaction.accountId, account.id),
				eq(transaction.externalTransactionId, externalTransactionId),
			),
		)
		.get();
	const outcome =
		existing && isImmutableToSync(existing)
			? "balance_kept"
			: adjust(ctx, {
					existing,
					amount: balance - workingBalance(ctx) + (existing?.amount ?? 0),
					date: today,
					externalTransactionId,
				});
	writeAccountBalanceSnapshot(tx, account.id, {
		date: today,
		balance,
		source: "sync",
	});
	return { [outcome]: 1 };
}

function workingBalance({ tx, account }: PostedRowContext): Minor {
	const row = tx
		.select({ total: sql<number>`coalesce(sum(${transaction.amount}), 0)` })
		.from(transaction)
		.where(eq(transaction.accountId, account.id))
		.get();
	return row?.total ?? 0;
}

function adjust(
	{ tx, budgetId, account, connection }: PostedRowContext,
	{
		existing,
		amount,
		date,
		externalTransactionId,
	}: {
		existing: { id: string; amount: Minor } | undefined;
		amount: Minor;
		date: Day;
		externalTransactionId: string;
	},
): string {
	if (!existing) {
		if (amount === 0) return "balance_unchanged";
		postSystemBalanceEntry(tx, budgetId, {
			accountId: account.id,
			date,
			amount,
			entryKind: "adjustment",
			sync: { bankConnectionId: connection.id, externalTransactionId },
		});
		return "balance_adjusted";
	}
	if (amount === existing.amount) return "balance_unchanged";
	if (amount === 0) {
		tx.delete(transaction).where(eq(transaction.id, existing.id)).run();
	} else {
		tx.update(transaction)
			.set({ amount, bankConnectionId: connection.id })
			.where(eq(transaction.id, existing.id))
			.run();
	}
	return "balance_adjusted";
}
