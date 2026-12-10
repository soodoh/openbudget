import type {
	AttachmentStorage,
	StorageBody,
	StoredKey,
	StoredObject,
} from "./attachment-storage";
import { isStorageKey, parseStorageKey } from "./storage-key";

/** One page of a bucket listing. */
export interface S3ListPage {
	readonly objects: readonly StoredKey[];
	/** Set while more pages remain. */
	readonly nextContinuationToken?: string;
}

/**
 * The few S3 operations the driver needs, so the driver's behavior can be
 * tested without a bucket. Objects are private: no operation here builds a
 * public or presigned URL.
 */
export interface S3ObjectClient {
	put(key: string, body: Uint8Array, contentType: string): Promise<void>;
	/** The object, or null when the key holds none. */
	get(key: string): Promise<StoredObject | null>;
	/** A missing key is a no-op (S3 deletes are idempotent). */
	delete(key: string): Promise<void>;
	list(prefix: string, continuationToken?: string): Promise<S3ListPage>;
}

async function readAll(body: StorageBody): Promise<Uint8Array> {
	if (body instanceof Uint8Array) return body;
	const chunks: Uint8Array[] = [];
	let length = 0;
	const reader = body.getReader();
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			chunks.push(value);
			length += value.length;
		}
	} finally {
		reader.releaseLock();
	}
	const bytes = new Uint8Array(length);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.length;
	}
	return bytes;
}

/**
 * The optional driver for S3-compatible stores (AWS S3, Cloudflare R2,
 * MinIO, Backblaze B2). A single PUT stores the whole object or nothing, so a
 * body that fails part-way is never sent and the key keeps what it held.
 * Listing pages through the whole bucket; S3 leaves no partial objects for it
 * to clean up.
 */
export class S3AttachmentStorage implements AttachmentStorage {
	constructor(private readonly client: S3ObjectClient) {}

	async put(key: string, body: StorageBody, contentType: string) {
		parseStorageKey(key);
		await this.client.put(key, await readAll(body), contentType);
	}

	async get(key: string): Promise<StoredObject | null> {
		parseStorageKey(key);
		return this.client.get(key);
	}

	async delete(key: string) {
		parseStorageKey(key);
		await this.client.delete(key);
	}

	async listKeys(prefix: string): Promise<StoredKey[]> {
		const keys: StoredKey[] = [];
		let token: string | undefined;
		do {
			const page = await this.client.list(prefix, token);
			for (const object of page.objects) {
				if (object.key.startsWith(prefix) && isStorageKey(object.key)) {
					keys.push({ key: object.key, lastModified: object.lastModified });
				}
			}
			token = page.nextContinuationToken;
		} while (token);
		return keys.sort((a, b) => a.key.localeCompare(b.key));
	}
}
