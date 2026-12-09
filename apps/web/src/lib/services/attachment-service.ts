import { createHash } from "node:crypto";
import { and, asc, count, eq } from "drizzle-orm";
import {
	financialAccount,
	transaction,
	transactionAttachment,
} from "@/db/schema";
import { detectAttachmentType } from "@/lib/attachments/file-type";
import {
	attachmentContentDisposition,
	sanitizeAttachmentFilename,
} from "@/lib/attachments/filename";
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
import {
	type AttachmentStorage,
	attachmentStorageKey,
	createAttachmentStorage,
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

const UNSUPPORTED_TYPE =
	"Unsupported file type: upload a JPEG, PNG, WebP or HEIC image, or a PDF.";

function formatBytes(bytes: number): string {
	const mb = 1024 * 1024;
	if (bytes % mb === 0) return `${bytes / mb} MB`;
	if (bytes % 1024 === 0) return `${bytes / 1024} KB`;
	return `${bytes} bytes`;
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

function requireTransaction(
	db: DbExecutor,
	budgetId: string,
	transactionId: string,
): void {
	const row = db
		.select({ id: transaction.id })
		.from(transaction)
		.innerJoin(financialAccount, eq(financialAccount.id, transaction.accountId))
		.where(
			and(
				eq(transaction.id, transactionId),
				eq(financialAccount.budgetId, budgetId),
			),
		)
		.get();
	if (!row) throw new ServiceError(404, "Transaction not found");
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
		requireTransaction(this.db, budgetId, transactionId);
		return this.db
			.select()
			.from(transactionAttachment)
			.where(
				and(
					eq(transactionAttachment.budgetId, budgetId),
					eq(transactionAttachment.transactionId, transactionId),
				),
			)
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
		requireTransaction(this.db, budgetId, transactionId);
		const { bytes } = upload;
		if (bytes.length === 0) {
			throw new ServiceError(400, "The file is empty.");
		}
		if (bytes.length > this.limits.maxBytes) {
			throw new ServiceError(
				413,
				`Attachments can be at most ${formatBytes(this.limits.maxBytes)}.`,
				{ maxBytes: this.limits.maxBytes },
			);
		}
		const mimeType = detectAttachmentType(bytes);
		if (!mimeType) throw new ServiceError(415, UNSUPPORTED_TYPE);
		this.requireRoom(this.db, budgetId, transactionId);

		const id = generateId();
		const storageKey = attachmentStorageKey(budgetId, id);
		await this.storage.put(storageKey, bytes, mimeType);
		try {
			const row = this.db.transaction(
				(tx) => {
					// Rechecked here: the transaction or room may be gone after the write.
					requireTransaction(tx, budgetId, transactionId);
					this.requireRoom(tx, budgetId, transactionId);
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
							sha256: createHash("sha256").update(bytes).digest("hex"),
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

	/** The Attachment and a download `Response` for its file. */
	async download(budgetId: string, attachmentId: string): Promise<Response> {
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
		const object = await this.storage.get(row.storageKey);
		if (!object) throw new ServiceError(404, "Attachment file not found");
		return new Response(object.body, {
			headers: {
				"Content-Type": row.mimeType,
				"Content-Length": String(object.sizeBytes),
				"Content-Disposition": attachmentContentDisposition(row.filename),
				"X-Content-Type-Options": "nosniff",
				"Cache-Control": "private, no-store",
				"Content-Security-Policy": "default-src 'none'; sandbox",
			},
		});
	}

	private requireRoom(
		db: DbExecutor,
		budgetId: string,
		transactionId: string,
	): void {
		const [{ total }] = db
			.select({ total: count() })
			.from(transactionAttachment)
			.where(
				and(
					eq(transactionAttachment.budgetId, budgetId),
					eq(transactionAttachment.transactionId, transactionId),
				),
			)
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
