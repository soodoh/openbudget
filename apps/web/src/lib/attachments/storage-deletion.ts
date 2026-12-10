import { asc, eq } from "drizzle-orm";
import { attachmentStorageDeletion } from "@/db/schema";
import type { LedgerDb } from "@/lib/services/payee-service";
import {
	type AttachmentStorage,
	createAttachmentStorage,
} from "@/lib/storage/attachment-storage";
import { getConfig } from "@/server/config";

/** A queued key the driver could not delete, with the driver's error. */
export interface AttachmentDeletionFailure {
	readonly key: string;
	readonly error: unknown;
}

export interface AttachmentDeletionDrain {
	/** Keys whose files are gone and that left the queue. */
	readonly deleted: readonly string[];
	/**
	 * Keys the driver could not delete; they stay queued for a later drain,
	 * moved behind every other queued key.
	 */
	readonly failed: readonly AttachmentDeletionFailure[];
}

/**
 * Most keys one drain deletes, so a request that drains never waits on a large
 * Budget delete or a backlog. The rest stay queued for the next drain or the
 * orphan sweep.
 */
export const ATTACHMENT_DELETION_DRAIN_LIMIT = 25;

export interface AttachmentDeletionDrainOptions {
	/**
	 * Most keys this drain deletes; `null` tries every queued key once, as the
	 * orphan sweep does. Default `ATTACHMENT_DELETION_DRAIN_LIMIT`.
	 */
	readonly limit?: number | null;
}

/**
 * Deletes the files of the oldest queued Attachment storage keys, at most
 * `limit` of them (ADR-0003). The `transaction_attachment`
 * delete trigger fills the queue, so run this after the deleting transaction
 * commits. A key leaves the queue only once its file is gone; a driver error
 * leaves it queued but moves it to the back, so keys that keep failing never
 * hold the front of the queue and block newer keys. Idempotent: a key whose file is already gone is simply
 * dequeued, and concurrent drains are harmless.
 */
export async function drainAttachmentDeletionQueue(
	db: LedgerDb,
	storage: AttachmentStorage,
	{
		limit = ATTACHMENT_DELETION_DRAIN_LIMIT,
	}: AttachmentDeletionDrainOptions = {},
): Promise<AttachmentDeletionDrain> {
	const oldestFirst = db
		.select({ storageKey: attachmentStorageDeletion.storageKey })
		.from(attachmentStorageDeletion)
		.orderBy(
			asc(attachmentStorageDeletion.queuedAt),
			asc(attachmentStorageDeletion.storageKey),
		);
	const keys = (limit === null ? oldestFirst : oldestFirst.limit(limit))
		.all()
		.map(({ storageKey }) => storageKey);
	const deleted: string[] = [];
	const failed: AttachmentDeletionFailure[] = [];
	for (const key of keys) {
		try {
			await storage.delete(key);
		} catch (error) {
			db.update(attachmentStorageDeletion)
				.set({ queuedAt: new Date() })
				.where(eq(attachmentStorageDeletion.storageKey, key))
				.run();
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

/**
 * Drains the queue through the instance's configured driver after a request
 * that may have deleted Attachments. Never throws: the delete has already
 * committed, so a storage failure is logged and its key waits for a later
 * drain (the next request that drains the queue). Wraps
 * `drainAttachmentDeletionQueue`, which returns failures instead of logging.
 */
export async function deleteQueuedAttachmentFiles(
	db: LedgerDb,
	storage?: AttachmentStorage,
): Promise<void> {
	try {
		const { failed } = await drainAttachmentDeletionQueue(
			db,
			storage ?? createAttachmentStorage(getConfig()),
		);
		for (const { key, error } of failed) {
			console.error(
				`Could not delete Attachment file ${key}; it stays queued`,
				error,
			);
		}
	} catch (error) {
		console.error("Draining the Attachment deletion queue failed", error);
	}
}

/**
 * Runs a synchronous ledger write that may delete Attachments (directly or by
 * FK cascade), then deletes their queued files. Routes wrap such writes in this
 * so every delete path drains the same way; the write's result is returned
 * unchanged, and a write that throws drains nothing. The write must be
 * synchronous: an async write could still be pending when the drain runs, so
 * the type rejects one that returns a promise.
 */
export async function withAttachmentCleanup<T>(
	db: LedgerDb,
	write: () => T extends PromiseLike<unknown> ? never : T,
): Promise<T> {
	const result = write();
	await deleteQueuedAttachmentFiles(db);
	return result;
}
