import { eq } from "drizzle-orm";
import {
	attachmentStorageDeletion,
	transactionAttachment,
	user,
} from "@/db/schema";
import type { LedgerDb } from "@/lib/services/payee-service";
import {
	type AttachmentStorage,
	createAttachmentStorage,
	isAvatarStorageKey,
} from "@/lib/storage/attachment-storage";
import { getConfig } from "@/server/config";
import {
	type AttachmentDeletionDrain,
	type AttachmentDeletionFailure,
	drainAttachmentDeletionQueue,
} from "./storage-deletion";

export interface AttachmentOrphanSweepOptions {
	/**
	 * How old a file with no row must be before it is deleted, so an upload
	 * that wrote its file but not yet its row keeps it.
	 */
	readonly graceMs: number;
	readonly now?: Date;
}

/**
 * What one sweep deleted and which keys failed. A failed key is retried by
 * every later sweep, with no limit (see `startAttachmentOrphanSweep` for why
 * the sweep never gives up on one, and how often it logs one).
 */
export type AttachmentOrphanSweepResult = AttachmentDeletionDrain;

/**
 * Brings Attachment storage back in line with `transaction_attachment`
 * (ADR-0003). It drains the whole deletion queue, then deletes every stored
 * file that has no row and was written more than `graceMs` ago. A driver
 * error on one key is recorded and the sweep moves on, so the key is retried
 * next time. Uses only the `AttachmentStorage` interface, so it works with
 * any driver. Idempotent: a second run finds nothing to delete.
 */
export async function sweepAttachmentStorage(
	db: LedgerDb,
	storage: AttachmentStorage,
	{ graceMs, now = new Date() }: AttachmentOrphanSweepOptions,
): Promise<AttachmentOrphanSweepResult> {
	const drain = await drainAttachmentDeletionQueue(db, storage, {
		limit: null,
	});
	const deleted = [...drain.deleted];
	const failed: AttachmentDeletionFailure[] = [...drain.failed];
	const alreadyFailed = new Set(failed.map(({ key }) => key));
	const cutoff = now.getTime() - graceMs;

	for (const { key, lastModified } of await storage.listKeys("")) {
		if (alreadyFailed.has(key) || !(lastModified.getTime() < cutoff)) continue;
		// Checked per key, right before the delete, so a row written since the
		// listing still protects its file.
		if (hasStoredFileOwner(db, key)) continue;
		try {
			await storage.delete(key);
		} catch (error) {
			failed.push({ key, error });
			continue;
		}
		db.delete(attachmentStorageDeletion)
			.where(eq(attachmentStorageDeletion.storageKey, key))
			.run();
		deleted.push(key);
	}
	return { deleted, failed };
}

/** Once a key has failed this many sweeps in a row, it is logged every this many. */
const FAILURE_LOG_MAX_GAP = 32;

/**
 * Whether the sweep logs a key's `failures`th failed sweep in a row: the 1st,
 * 2nd, 4th, 8th, ... then every `FAILURE_LOG_MAX_GAP`th. A key stuck for a
 * month still shows up in the log, without a line per key per run.
 */
export function shouldLogDeletionFailure(failures: number): boolean {
	if (failures >= FAILURE_LOG_MAX_GAP)
		return failures % FAILURE_LOG_MAX_GAP === 0;
	return (failures & (failures - 1)) === 0;
}

/**
 * Sweeps every `attachments.orphanSweepIntervalMs` (waiting one interval after
 * startup before the first run) until the returned stop function runs; an
 * interval of 0 never sweeps. A run that throws is logged and retried on the
 * next interval, and a run still going when the next is due makes that one
 * skip.
 *
 * A key the driver keeps refusing to delete is never given up on: every sweep
 * retries it, and it stays queued. Dequeuing it after N failures would not stop
 * the retries, because the listing pass finds its file again (the file has no
 * row), and for a key whose file is newer than the grace period the queue is
 * the only thing that deletes it. So only the logging backs off: a key is
 * logged on its 1st, 2nd, 4th, 8th, ... consecutive failed sweep, then every
 * 32nd. The count is kept in memory, so a restart logs the key again at once.
 * The sweep still never deletes a file that has a `transaction_attachment` row.
 */
export function startAttachmentOrphanSweep(
	db: LedgerDb,
	storage?: AttachmentStorage,
): () => void {
	const config = getConfig();
	const { orphanSweepIntervalMs, orphanSweepGraceMs } = config.attachments;
	if (orphanSweepIntervalMs === 0) return () => {};
	let running = false;
	// Consecutive failed sweeps per key; a key absent from a sweep's failures
	// drops out, so the count restarts if it fails again later.
	let failureCounts = new Map<string, number>();
	const sweep = async () => {
		if (running) return;
		running = true;
		try {
			const { failed } = await sweepAttachmentStorage(
				db,
				storage ?? createAttachmentStorage(config),
				{ graceMs: orphanSweepGraceMs },
			);
			const nextCounts = new Map<string, number>();
			for (const { key, error } of failed) {
				const failures = (failureCounts.get(key) ?? 0) + 1;
				nextCounts.set(key, failures);
				if (!shouldLogDeletionFailure(failures)) continue;
				const streak =
					failures > 1 ? ` (failed ${failures} sweeps in a row)` : "";
				console.error(
					`Could not delete Attachment file ${key}${streak}; the next sweep retries it`,
					error,
				);
			}
			failureCounts = nextCounts;
		} catch (error) {
			console.error("Attachment orphan sweep failed", error);
		} finally {
			running = false;
		}
	};
	const timer = setInterval(sweep, orphanSweepIntervalMs);
	timer.unref();
	return () => clearInterval(timer);
}

function hasStoredFileOwner(db: LedgerDb, key: string): boolean {
	if (isAvatarStorageKey(key)) {
		return (
			db
				.select({ id: user.id })
				.from(user)
				.where(eq(user.avatarImageKey, key))
				.get() !== undefined
		);
	}
	return (
		db
			.select({ id: transactionAttachment.id })
			.from(transactionAttachment)
			.where(eq(transactionAttachment.storageKey, key))
			.get() !== undefined
	);
}
