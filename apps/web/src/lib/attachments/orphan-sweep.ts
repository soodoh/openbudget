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
 * every later sweep, with no limit.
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

/**
 * Sweeps every `attachments.orphanSweepIntervalMs` (waiting one interval after
 * startup before the first run) until the returned stop function runs; an
 * interval of 0 never sweeps. A run that throws is logged and retried on the
 * next interval, and a run still going when the next is due makes that one
 * skip.
 */
export function startAttachmentOrphanSweep(
	db: LedgerDb,
	storage?: AttachmentStorage,
): () => void {
	const config = getConfig();
	const { orphanSweepIntervalMs, orphanSweepGraceMs } = config.attachments;
	if (orphanSweepIntervalMs === 0) return () => {};
	let running = false;
	const sweep = async () => {
		if (running) return;
		running = true;
		try {
			const { failed } = await sweepAttachmentStorage(
				db,
				storage ?? createAttachmentStorage(config),
				{ graceMs: orphanSweepGraceMs },
			);
			for (const { key, error } of failed) {
				console.error(
					`Could not delete Attachment file ${key}; the next sweep retries it`,
					error,
				);
			}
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
