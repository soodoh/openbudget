import { inArray, lt, sql } from "drizzle-orm";
import { budget, syncTombstone } from "../../db/schema";
import type { LedgerDb } from "./payee-service";

/** How long Delta Sync can still report a delete (ADR-0008). */
export const SYNC_TOMBSTONE_RETENTION_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

/** How often the in-process job prunes. */
export const SYNC_TOMBSTONE_PRUNE_INTERVAL_MS = DAY_MS;

/**
 * Deletes `sync_tombstone` rows older than 90 days. Each Budget that lost one
 * raises `minRetainedRevision` to the newest revision removed, so a Delta Sync
 * cursor that could have missed a pruned delete is expired. Running it again
 * changes nothing.
 */
export function pruneSyncTombstones(
	db: LedgerDb,
	now: Date = new Date(),
): { pruned: number } {
	const cutoff = new Date(
		now.getTime() - SYNC_TOMBSTONE_RETENTION_DAYS * DAY_MS,
	);
	const expired = lt(syncTombstone.deletedAt, cutoff);
	return db.transaction((tx) => {
		const prunedBudgets = tx
			.selectDistinct({ id: syncTombstone.budgetId })
			.from(syncTombstone)
			.where(expired);
		tx.update(budget)
			.set({
				minRetainedRevision: sql`max(${budget.minRetainedRevision}, (
					select max(${syncTombstone.deletedRevision}) from ${syncTombstone}
					where ${syncTombstone.budgetId} = ${budget.id} and ${expired}
				))`,
				// Pruning changes no Budget data.
				updatedAt: sql`${budget.updatedAt}`,
			})
			.where(inArray(budget.id, prunedBudgets))
			.run();
		const pruned = tx
			.delete(syncTombstone)
			.where(expired)
			.returning({ id: syncTombstone.id })
			.all();
		return { pruned: pruned.length };
	});
}

/**
 * Prunes now and then every `intervalMs` until the returned stop function
 * runs. A failed run is logged and retried on the next interval.
 */
export function startSyncTombstonePruning(
	db: LedgerDb,
	intervalMs: number = SYNC_TOMBSTONE_PRUNE_INTERVAL_MS,
): () => void {
	const prune = () => {
		try {
			pruneSyncTombstones(db);
		} catch (error) {
			console.error("Sync tombstone pruning failed", error);
		}
	};
	prune();
	const timer = setInterval(prune, intervalMs);
	timer.unref();
	return () => clearInterval(timer);
}
