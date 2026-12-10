import { eq } from "drizzle-orm";
import { attachmentStorageDeletion } from "@/db/schema";
import type { LedgerDb } from "@/lib/services/payee-service";
import {
	type AttachmentStorage,
	createAttachmentStorage,
} from "@/lib/storage/attachment-storage";
import { getConfig } from "@/server/config";

export interface AttachmentDeletionDrain {
	/** Keys whose files are gone and that left the queue. */
	readonly deleted: readonly string[];
	/** Keys the driver could not delete; they stay queued for a later drain. */
	readonly failed: readonly { key: string; error: unknown }[];
}

/**
 * Deletes the files of every queued Attachment storage key (ADR-0003). The
 * `transaction_attachment` delete trigger fills the queue, so run this after
 * the deleting transaction commits. A key leaves the queue only once its file
 * is gone; a driver error leaves it queued. Idempotent: a key whose file is
 * already gone is simply dequeued, and concurrent drains are harmless.
 */
export async function drainAttachmentDeletionQueue(
	db: LedgerDb,
	storage: AttachmentStorage,
): Promise<AttachmentDeletionDrain> {
	const keys = db
		.select({ storageKey: attachmentStorageDeletion.storageKey })
		.from(attachmentStorageDeletion)
		.all()
		.map(({ storageKey }) => storageKey);
	const deleted: string[] = [];
	const failed: { key: string; error: unknown }[] = [];
	for (const key of keys) {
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

/**
 * Drains the queue through the instance's configured driver after a request
 * that may have deleted Attachments. Never throws: the delete has already
 * committed, so a storage failure is logged and its key waits for a later
 * drain (the next request that drains the queue).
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
 * unchanged, and a write that throws drains nothing.
 */
export async function withAttachmentCleanup<T>(
	db: LedgerDb,
	write: () => T,
): Promise<T> {
	const result = write();
	await deleteQueuedAttachmentFiles(db);
	return result;
}
