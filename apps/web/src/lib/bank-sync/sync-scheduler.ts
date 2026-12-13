/**
 * When Bank Connections sync, and making sure only one run syncs a
 * connection at a time.
 *
 * Every run (the in-process scheduler, the cron trigger and Sync Now) holds
 * the connection's lease (`lockedUntil`) while it runs. Taking the lease is
 * one conditional UPDATE, so two runs that start together, even in different
 * processes sharing the SQLite file, cannot both get it. A run that crashes
 * leaves its lease behind, and it expires after `SYNC_LEASE_MINUTES`.
 */
import { and, asc, eq, inArray, isNull, lte, or } from "drizzle-orm";
import { bankAccountLink, bankConnection } from "@/db/schema";
import { deleteQueuedAttachmentFiles } from "@/lib/attachments/storage-deletion";
import { removeExpiredPendingTransactions } from "@/lib/bank-sync/pending-transactions";
import {
	runConnectionSync,
	type SyncRunnerDeps,
	type SyncRunResult,
	toSyncRunResult,
} from "@/lib/bank-sync/sync-runner";
import {
	addMinutes,
	nextScheduledSyncAt,
	retryBackoffMinutes,
	SYNC_LEASE_MINUTES,
	syncNowRetryAfterSeconds,
} from "@/lib/bank-sync/sync-timing";
import {
	type DbExecutor,
	type LedgerDb,
	ServiceError,
} from "@/lib/services/payee-service";
import type { AttachmentStorage } from "@/lib/storage/attachment-storage";

/**
 * Takes the connection's sync lease unless another run holds an unexpired
 * one. Returns the lease's expiry, which identifies it, or null.
 */
export function acquireSyncLease(
	db: DbExecutor,
	connectionId: string,
	now: Date,
): Date | null {
	const lockedUntil = addMinutes(now, SYNC_LEASE_MINUTES);
	const taken = db
		.update(bankConnection)
		.set({ lockedUntil })
		.where(
			and(
				eq(bankConnection.id, connectionId),
				or(
					isNull(bankConnection.lockedUntil),
					lte(bankConnection.lockedUntil, now),
				),
			),
		)
		.returning({ id: bankConnection.id })
		.get();
	return taken ? lockedUntil : null;
}

export type ConnectionSyncOutcome =
	| { connectionId: string; status: "skipped_locked" }
	| {
			connectionId: string;
			status: "synced" | "failed";
			result: SyncRunResult;
	  };

/**
 * Syncs one connection under its lease, then schedules the next sync and
 * releases the lease. Skips, without error, when another run holds it.
 * Never throws: an unexpected failure is logged and counted as a failed run.
 */
export async function syncConnection(
	db: LedgerDb,
	connectionId: string,
	{
		clock,
		deps,
		linkIds,
		lease,
		attachmentStorage,
	}: {
		/** Read when the lease is taken, when the run writes and when it ends. */
		clock: () => Date;
		deps: SyncRunnerDeps;
		/** Sync only these links; the connection's schedule is left alone. */
		linkIds?: readonly string[];
		/** A lease the caller already took with `acquireSyncLease`. */
		lease?: Date;
		/**
		 * Where Attachment files are deleted after a sync removes their rows.
		 * Defaults to the instance's configured driver.
		 */
		attachmentStorage?: AttachmentStorage;
	},
): Promise<ConnectionSyncOutcome> {
	const held = lease ?? acquireSyncLease(db, connectionId, clock());
	if (!held) return { connectionId, status: "skipped_locked" };
	let result: SyncRunResult;
	try {
		result = await runConnectionSync(db, connectionId, {
			clock,
			deps,
			linkIds,
			lease: held,
		});
	} catch (error) {
		console.error(
			`Bank Sync failed for Bank Connection ${connectionId}`,
			describeError(error),
		);
		result = toSyncRunResult(
			{ ok: false, error: "The sync failed unexpectedly. It will be retried." },
			{},
		);
	}
	finishSync(db, connectionId, {
		lease: held,
		now: clock(),
		ok: result.ok,
		linkIds,
	});
	// A Balance Only sync can delete an adjustment that has Attachments.
	await deleteQueuedAttachmentFiles(db, attachmentStorage);
	return { connectionId, status: result.ok ? "synced" : "failed", result };
}

/**
 * Records the run on the connection, as of `now` (when it ended), and
 * releases the lease, if still ours.
 */
function finishSync(
	db: LedgerDb,
	connectionId: string,
	{
		lease,
		now,
		ok,
		linkIds,
	}: { lease: Date; now: Date; ok: boolean; linkIds?: readonly string[] },
) {
	const row = db
		.select()
		.from(bankConnection)
		.where(eq(bankConnection.id, connectionId))
		.get();
	if (!row) return; // Disconnected meanwhile.
	const failures = row.consecutiveFailures + 1;
	const schedule = linkIds
		? {}
		: ok
			? {
					lastSyncedAt: now,
					nextSyncAt: nextScheduledSyncAt(now, row),
					consecutiveFailures: 0,
				}
			: {
					nextSyncAt: addMinutes(now, retryBackoffMinutes(failures)),
					consecutiveFailures: failures,
				};
	db.update(bankConnection)
		.set({ ...schedule, lockedUntil: null })
		.where(
			and(
				eq(bankConnection.id, connectionId),
				eq(bankConnection.lockedUntil, lease),
			),
		)
		.run();
}

/** A log line that never carries credentials embedded in URLs. */
function describeError(error: unknown): string {
	if (!(error instanceof Error)) return "Unknown error";
	return `${error.name}: ${error.message.replace(/\/\/[^/\s@]+@/g, "//[redacted]@")}`;
}

function syncNowCooldownError(retryAfterSeconds: number) {
	const minutesLeft = Math.ceil(retryAfterSeconds / 60);
	return new ServiceError(
		429,
		`Sync Now is available again in ${minutesLeft} ${minutesLeft === 1 ? "minute" : "minutes"}.`,
		{ retryAfterSeconds },
		{ "Retry-After": String(retryAfterSeconds) },
	);
}

/**
 * Sync Now: starts a sync of the connection (or of some of its links) in the
 * background and returns at once. Throws 429 with `Retry-After` within the
 * cooldown, which every Sync Now of the connection or its accounts shares.
 * When another run already holds the lease, nothing starts and the cooldown
 * is left untouched: that run is already fetching the latest rows.
 */
export function startManualSync(
	db: LedgerDb,
	connectionId: string,
	{
		clock,
		deps,
		linkIds,
	}: { clock: () => Date; deps: SyncRunnerDeps; linkIds?: readonly string[] },
): { started: boolean; completion: Promise<ConnectionSyncOutcome | null> } {
	const now = clock();
	const lease = db.transaction(
		(tx) => {
			const row = tx
				.select({ lastManualSyncAt: bankConnection.lastManualSyncAt })
				.from(bankConnection)
				.where(eq(bankConnection.id, connectionId))
				.get();
			const retryAfter = syncNowRetryAfterSeconds(
				row?.lastManualSyncAt ?? null,
				now,
			);
			if (retryAfter > 0) throw syncNowCooldownError(retryAfter);
			const taken = acquireSyncLease(tx, connectionId, now);
			if (taken) {
				tx.update(bankConnection)
					.set({ lastManualSyncAt: now })
					.where(eq(bankConnection.id, connectionId))
					.run();
			}
			return taken;
		},
		{ behavior: "immediate" },
	);
	if (!lease) return { started: false, completion: Promise.resolve(null) };
	return {
		started: true,
		completion: syncConnection(db, connectionId, {
			clock,
			deps,
			linkIds,
			lease,
		}).catch((error: unknown) => {
			console.error(
				`Bank Sync could not finish for Bank Connection ${connectionId}`,
				describeError(error),
			);
			return null;
		}),
	};
}

/** Connection statuses the scheduler syncs; others wait for the Owner. */
const SCHEDULABLE_STATUSES = ["active", "error"] as const;

/**
 * Syncs every due connection, one at a time: the scheduler's tick and the
 * cron trigger both call this. Connections without linked accounts, or
 * waiting for Reconnect, are not due. First removes expired Pending
 * Transactions, including those of accounts that no longer sync.
 *
 * `clock` is read again for each connection, so a lease taken late in a long
 * tick still runs its full length from when it was taken.
 */
export async function syncDueConnections(
	db: LedgerDb,
	{ clock, deps }: { clock: () => Date; deps: SyncRunnerDeps },
): Promise<ConnectionSyncOutcome[]> {
	const now = clock();
	removeExpiredPendingTransactions(db, now);
	if (!deps.vault().status.enabled) return [];
	const due = db
		.selectDistinct({
			id: bankConnection.id,
			nextSyncAt: bankConnection.nextSyncAt,
		})
		.from(bankConnection)
		.innerJoin(
			bankAccountLink,
			eq(bankAccountLink.bankConnectionId, bankConnection.id),
		)
		.where(
			and(
				inArray(bankConnection.status, [...SCHEDULABLE_STATUSES]),
				or(
					isNull(bankConnection.nextSyncAt),
					lte(bankConnection.nextSyncAt, now),
				),
			),
		)
		.orderBy(asc(bankConnection.nextSyncAt), asc(bankConnection.id))
		.all();
	const outcomes: ConnectionSyncOutcome[] = [];
	for (const { id } of due) {
		outcomes.push(await syncConnection(db, id, { clock, deps }));
	}
	return outcomes;
}

/** How often the in-process scheduler looks for due connections. */
export const SCHEDULER_TICK_MS = 60_000;

/**
 * The in-process scheduler: every tick syncs the due connections. A tick
 * that finds the previous one still running skips. Returns a stop function.
 */
export function startBankSyncScheduler(
	db: LedgerDb,
	{
		deps,
		intervalMs = SCHEDULER_TICK_MS,
	}: { deps: SyncRunnerDeps; intervalMs?: number },
): () => void {
	let running = false;
	const timer = setInterval(() => {
		if (running) return;
		running = true;
		syncDueConnections(db, { clock: () => new Date(), deps })
			.catch((error: unknown) => {
				console.error("Bank Sync scheduler tick failed", describeError(error));
			})
			.finally(() => {
				running = false;
			});
	}, intervalMs);
	timer.unref();
	return () => clearInterval(timer);
}

/**
 * Starts the in-process scheduler unless the instance turned it off with
 * `OPENBUDGET_SYNC_SCHEDULER_ENABLED=false` (deployments that call the cron
 * trigger instead). It idles while Bank Sync is disabled. Returns the stop
 * function, or null.
 */
export function startBankSyncSchedulerIfEnabled(
	db: LedgerDb,
	enabled: boolean,
	deps: SyncRunnerDeps,
): (() => void) | null {
	return enabled ? startBankSyncScheduler(db, { deps }) : null;
}
