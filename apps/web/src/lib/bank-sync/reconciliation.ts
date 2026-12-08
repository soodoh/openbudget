/**
 * Bank Sync respects reconciliation: rows the user reconciled are immutable
 * to sync, and routine imports dated well before the latest reconciliation
 * are not let in.
 */
import { and, eq, max } from "drizzle-orm";
import { transaction } from "@/db/schema";
import type { Day } from "@/lib/contracts/common";
import type { DbExecutor } from "@/lib/services/payee-service";

/**
 * Unmatched posted rows dated more than this many days before the account's
 * latest reconciliation date are skipped.
 */
export const RECONCILIATION_CUTOFF_DAYS = 3;

/**
 * The account's latest reconciliation date: the date of its latest
 * reconciled row (no reconciliation date is stored), or null if none.
 */
export function latestReconciledDate(
	tx: DbExecutor,
	accountId: string,
): Day | null {
	const row = tx
		.select({ latest: max(transaction.date) })
		.from(transaction)
		.where(
			and(
				eq(transaction.accountId, accountId),
				eq(transaction.reconciled, true),
			),
		)
		.get();
	return row?.latest ?? null;
}

/**
 * `externalTransactionId` prefix of a Balance Sync Adjustment; the full id
 * adds its day (`balance-sync:2025-12-07`), one per account per day.
 */
export const BALANCE_SYNC_ADJUSTMENT_ID_PREFIX = "balance-sync:";

/** The fields the guard reads from a ledger row. */
export interface SyncGuardedRow {
	reconciled: boolean;
	entryKind: (typeof transaction.$inferSelect)["entryKind"];
	bankConnectionId: string | null;
	externalTransactionId: string | null;
}

/**
 * Reconciled rows sync itself owns and may keep upserting. Each entry names
 * one kind explicitly; everything else reconciled stays immutable to sync.
 */
const SYNC_OWNED_RECONCILED_ROWS: readonly ((
	row: SyncGuardedRow,
) => boolean)[] = [
	// Balance Sync Adjustment (#163): Balance Only sync posts it and keeps
	// updating that day's row. Provider rows are never `adjustment` entries,
	// and only sync sets `externalTransactionId`.
	(row) =>
		row.entryKind === "adjustment" &&
		row.externalTransactionId?.startsWith(BALANCE_SYNC_ADJUSTMENT_ID_PREFIX) ===
			true,
];

/**
 * True when sync must not change or delete `row`: it is reconciled and not
 * one of sync's own reconciled entries. Every sync write to an existing row
 * checks this first; a provider update or removal that targets such a row
 * records a warning on the link instead.
 */
export function isImmutableToSync(row: SyncGuardedRow): boolean {
	return (
		row.reconciled && !SYNC_OWNED_RECONCILED_ROWS.some((owns) => owns(row))
	);
}
