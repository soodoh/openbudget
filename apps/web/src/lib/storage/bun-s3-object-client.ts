import type { S3StorageConfig } from "@/server/config";
import type { StoredObject } from "./attachment-storage";
import type { S3ListPage, S3ObjectClient } from "./s3-attachment-storage";

function isMissing(error: unknown): boolean {
	const { code, status } = (error ?? {}) as {
		code?: string;
		status?: number;
	};
	return code === "NoSuchKey" || code === "NotFound" || status === 404;
}

/** Where Bun's client sends requests, and whether the bucket is in the hostname. */
export function s3Addressing(config: S3StorageConfig): {
	endpoint: string;
	virtualHostedStyle: boolean;
} {
	// Bun addresses by path when no endpoint is set, so AWS is spelled out.
	const endpoint =
		config.endpoint ?? `https://s3.${config.region}.amazonaws.com`;
	if (config.forcePathStyle) return { endpoint, virtualHostedStyle: false };
	// Bun ignores `bucket` in this mode, so the bucket joins the hostname.
	const url = new URL(endpoint);
	url.hostname = `${config.bucket}.${url.hostname}`;
	return {
		endpoint: url.toString().replace(/\/+$/, ""),
		virtualHostedStyle: true,
	};
}

/**
 * `S3ObjectClient` over Bun's built-in S3 client: SigV4 requests to
 * AWS S3, R2, MinIO or B2, with no SDK dependency.
 */
export function createBunS3ObjectClient(
	config: S3StorageConfig,
	secretAccessKey: string,
): S3ObjectClient {
	const { endpoint, virtualHostedStyle } = s3Addressing(config);
	const client = new Bun.S3Client({
		accessKeyId: config.accessKeyId,
		secretAccessKey,
		region: config.region,
		bucket: config.bucket,
		endpoint,
		virtualHostedStyle,
	});

	return {
		async put(key, body, contentType) {
			await client.write(key, body, { type: contentType });
		},

		async get(key): Promise<StoredObject | null> {
			const file = client.file(key);
			try {
				const { size } = await file.stat();
				return { body: file.stream(), sizeBytes: size };
			} catch (error) {
				if (isMissing(error)) return null;
				throw error;
			}
		},

		async delete(key) {
			try {
				await client.delete(key);
			} catch (error) {
				if (!isMissing(error)) throw error;
			}
		},

		async list(prefix, continuationToken): Promise<S3ListPage> {
			const page = await client.list({
				prefix,
				...(continuationToken ? { continuationToken } : {}),
			});
			return {
				objects: (page.contents ?? []).map((object) => ({
					key: object.key,
					// Unknown means recent: the orphan sweep spares recent objects.
					lastModified: object.lastModified
						? new Date(object.lastModified)
						: new Date(),
				})),
				nextContinuationToken: page.isTruncated
					? page.nextContinuationToken
					: undefined,
			};
		},
	};
}
