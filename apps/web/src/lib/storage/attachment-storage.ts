import { join } from "node:path";
import type { AppConfig } from "@/server/config";
import { createBunS3ObjectClient } from "./bun-s3-object-client";
import { LocalAttachmentStorage } from "./local-attachment-storage";
import { S3AttachmentStorage } from "./s3-attachment-storage";

export {
	AVATAR_STORAGE_PREFIX,
	attachmentStorageKey,
	avatarStorageKey,
	InvalidStorageKeyError,
	isAvatarStorageKey,
} from "./storage-key";

export type StorageBody = Uint8Array | ReadableStream<Uint8Array>;

export interface StoredObject {
	readonly body: ReadableStream<Uint8Array>;
	readonly sizeBytes: number;
}

export interface StoredKey {
	readonly key: string;
	/** Lets the orphan sweep skip objects an upload may still be writing. */
	readonly lastModified: Date;
}

/**
 * Where Attachment files live (ADR-0003). Keys are `/`-separated ID
 * segments; every method refuses any other key with `InvalidStorageKeyError`.
 */
export interface AttachmentStorage {
	/** Stores the whole body or nothing: a failed write leaves the key as it was. */
	put(key: string, body: StorageBody, contentType: string): Promise<void>;
	/** The object, or null when the key holds none. */
	get(key: string): Promise<StoredObject | null>;
	/** Removes the object; a missing key is a no-op. */
	delete(key: string): Promise<void>;
	/**
	 * Every stored key that starts with `prefix` (`""` for all). A driver
	 * whose partial writes outlive a crash removes the stale ones here, so
	 * the orphan sweep needs nothing beyond this interface.
	 */
	listKeys(prefix: string): Promise<StoredKey[]>;
}

/** The driver the instance configuration selects. */
export function createAttachmentStorage(config: AppConfig): AttachmentStorage {
	const { attachments } = config;
	if (attachments.storageDriver === "s3") {
		const secretAccessKey = config.secrets.getS3SecretAccessKey();
		if (!secretAccessKey) {
			throw new Error(
				"The s3 storage driver is missing its secret access key.",
			);
		}
		return new S3AttachmentStorage(
			createBunS3ObjectClient(attachments.s3, secretAccessKey),
		);
	}
	return new LocalAttachmentStorage(join(config.dataDir, "attachments"));
}
