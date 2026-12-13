import { createHash } from "node:crypto";
import { and, asc, count, eq } from "drizzle-orm";
import { transactionAttachment } from "@/db/schema";
import { detectAttachmentType } from "@/lib/attachments/file-type";
import { sanitizeAttachmentFilename } from "@/lib/attachments/filename";
import {
	attachmentTooLarge,
	unsupportedAttachmentType,
} from "@/lib/attachments/limits";
import { deleteQueuedAttachmentFiles } from "@/lib/attachments/storage-deletion";
import type { AttachmentUpload } from "@/lib/attachments/upload-request";
import type { BudgetRole } from "@/lib/contracts/common";
import type { AttachmentSummary } from "@/lib/contracts/ledger";
import { generateId } from "@/lib/id";
import {
	type DbExecutor,
	type LedgerDb,
	requireWriteRole,
	ServiceError,
} from "@/lib/services/payee-service";
import { requireEntry } from "@/lib/services/transaction-service";
import {
	type AttachmentStorage,
	attachmentStorageKey,
	createAttachmentStorage,
	type StoredObject,
} from "@/lib/storage/attachment-storage";
import type { AppConfig, AttachmentConfig } from "@/server/config";

export type AttachmentLimits = Pick<
	AttachmentConfig,
	"maxBytes" | "maxPerTransaction"
>;

export interface AttachmentActor {
	readonly userId: string;
	readonly role: BudgetRole;
}

type AttachmentRow = typeof transactionAttachment.$inferSelect;

function byTransaction(budgetId: string, transactionId: string) {
	return and(
		eq(transactionAttachment.budgetId, budgetId),
		eq(transactionAttachment.transactionId, transactionId),
	);
}

function toSummary(row: AttachmentRow): AttachmentSummary {
	return {
		id: row.id,
		budgetId: row.budgetId,
		transactionId: row.transactionId,
		filename: row.filename,
		mimeType: row.mimeType,
		sizeBytes: row.sizeBytes,
		sha256: row.sha256,
		uploadedByUserId: row.uploadedByUserId,
		createdAt: row.createdAt.toISOString(),
	};
}

/**
 * Transaction Attachments (ADR-0003): metadata in `transaction_attachment`,
 * files in `AttachmentStorage`. Every lookup is scoped to the Budget, so an
 * ID from another Budget answers 404.
 */
export class AttachmentService {
	constructor(
		private readonly db: LedgerDb,
		private readonly storage: AttachmentStorage,
		private readonly limits: AttachmentLimits,
	) {}

	list(budgetId: string, transactionId: string): AttachmentSummary[] {
		requireEntry(this.db, budgetId, transactionId);
		return this.db
			.select()
			.from(transactionAttachment)
			.where(byTransaction(budgetId, transactionId))
			.orderBy(
				asc(transactionAttachment.createdAt),
				asc(transactionAttachment.id),
			)
			.all()
			.map(toSummary);
	}

	/**
	 * Stores the file, then its row. If the row cannot be written, the file is
	 * deleted on a best-effort basis; the orphan sweep removes any leftover.
	 */
	async upload(
		budgetId: string,
		transactionId: string,
		upload: AttachmentUpload,
		actor: AttachmentActor,
	): Promise<AttachmentSummary> {
		requireWriteRole(actor.role);
		requireEntry(this.db, budgetId, transactionId);
		const { bytes } = upload;
		if (bytes.length === 0) {
			throw new ServiceError(400, "The file is empty.");
		}
		if (bytes.length > this.limits.maxBytes) {
			throw attachmentTooLarge(this.limits.maxBytes);
		}
		const mimeType = detectAttachmentType(bytes);
		if (!mimeType) throw unsupportedAttachmentType();
		this.requireBelowAttachmentLimit(this.db, budgetId, transactionId);

		const sha256 = createHash("sha256").update(bytes).digest("hex");
		const id = generateId();
		const storageKey = attachmentStorageKey(budgetId, id);
		await this.storage.put(storageKey, bytes, mimeType);
		try {
			const row = this.db.transaction(
				(tx) => {
					// Rechecked here: the transaction or room may be gone after the write.
					requireEntry(tx, budgetId, transactionId);
					this.requireBelowAttachmentLimit(tx, budgetId, transactionId);
					return tx
						.insert(transactionAttachment)
						.values({
							id,
							budgetId,
							transactionId,
							filename: sanitizeAttachmentFilename(upload.filename),
							mimeType,
							sizeBytes: bytes.length,
							storageKey,
							sha256,
							uploadedByUserId: actor.userId,
						})
						.returning()
						.get();
				},
				{ behavior: "immediate" },
			);
			return toSummary(row);
		} catch (error) {
			await this.storage.delete(storageKey).catch(() => undefined);
			throw error;
		}
	}

	/** The Attachment and its stored file, for a download. */
	async open(
		budgetId: string,
		attachmentId: string,
	): Promise<{ attachment: AttachmentSummary; file: StoredObject }> {
		const row = this.db
			.select()
			.from(transactionAttachment)
			.where(
				and(
					eq(transactionAttachment.id, attachmentId),
					eq(transactionAttachment.budgetId, budgetId),
				),
			)
			.get();
		if (!row) throw new ServiceError(404, "Attachment not found");
		const file = await this.storage.get(row.storageKey);
		if (!file) throw new ServiceError(404, "Attachment file not found");
		return { attachment: toSummary(row), file };
	}

	/**
	 * Deletes the Attachment's row, which queues its file's key, then drains the
	 * queue (at most 25 oldest keys, so the file may wait for a later drain). A
	 * storage failure leaves the key queued instead of undoing the delete.
	 */
	async delete(
		budgetId: string,
		attachmentId: string,
		role: BudgetRole,
	): Promise<void> {
		requireWriteRole(role);
		const removed = this.db
			.delete(transactionAttachment)
			.where(
				and(
					eq(transactionAttachment.id, attachmentId),
					eq(transactionAttachment.budgetId, budgetId),
				),
			)
			.returning({ id: transactionAttachment.id })
			.get();
		if (!removed) throw new ServiceError(404, "Attachment not found");
		await deleteQueuedAttachmentFiles(this.db, this.storage);
	}

	private requireBelowAttachmentLimit(
		db: DbExecutor,
		budgetId: string,
		transactionId: string,
	): void {
		const [{ total }] = db
			.select({ total: count() })
			.from(transactionAttachment)
			.where(byTransaction(budgetId, transactionId))
			.all();
		const max = this.limits.maxPerTransaction;
		if (total >= max) {
			throw new ServiceError(
				409,
				`A transaction can have at most ${max} Attachment${max === 1 ? "" : "s"}.`,
				{ maxPerTransaction: max },
			);
		}
	}
}

/** The service on this instance's configured storage driver and limits. */
export function createAttachmentService(
	db: LedgerDb,
	config: AppConfig,
): AttachmentService {
	return new AttachmentService(
		db,
		createAttachmentStorage(config),
		config.attachments,
	);
}
