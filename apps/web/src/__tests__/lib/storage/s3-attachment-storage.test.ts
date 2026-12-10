import { describe, expect, it } from "vitest";
import {
	attachmentStorageKey,
	createAttachmentStorage,
} from "@/lib/storage/attachment-storage";
import { LocalAttachmentStorage } from "@/lib/storage/local-attachment-storage";
import {
	S3AttachmentStorage,
	type S3ListPage,
	type S3ObjectClient,
} from "@/lib/storage/s3-attachment-storage";
import { testConfig } from "../../test-config";
import { describeAttachmentStorageContract } from "./attachment-storage-contract";

interface Stored {
	bytes: Uint8Array;
	contentType: string;
	lastModified: Date;
}

/** An in-memory bucket that lists a few keys per page, as S3 does at 1000. */
class FakeS3 implements S3ObjectClient {
	readonly objects = new Map<string, Stored>();
	readonly listCalls: { prefix: string; token: string | undefined }[] = [];

	constructor(private readonly pageSize = 2) {}

	async put(key: string, body: Uint8Array, contentType: string) {
		this.objects.set(key, {
			bytes: body.slice(),
			contentType,
			lastModified: new Date(),
		});
	}

	async get(key: string) {
		const stored = this.objects.get(key);
		if (!stored) return null;
		const { bytes } = stored;
		return {
			sizeBytes: bytes.length,
			body: new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(bytes);
					controller.close();
				},
			}),
		};
	}

	async delete(key: string) {
		this.objects.delete(key);
	}

	async list(prefix: string, token?: string): Promise<S3ListPage> {
		this.listCalls.push({ prefix, token });
		const keys = [...this.objects.keys()]
			.filter((key) => key.startsWith(prefix))
			.sort();
		const start = token ? Number(token) : 0;
		const page = keys.slice(start, start + this.pageSize);
		const next = start + this.pageSize;
		return {
			objects: page.map((key) => ({
				key,
				lastModified: this.objects.get(key)?.lastModified ?? new Date(),
			})),
			nextContinuationToken: next < keys.length ? String(next) : undefined,
		};
	}
}

describeAttachmentStorageContract("s3", async () => ({
	storage: new S3AttachmentStorage(new FakeS3()),
	cleanup: async () => {},
}));

describe("S3AttachmentStorage", () => {
	it("lists every page of a bucket holding more keys than one page", async () => {
		const client = new FakeS3(2);
		const storage = new S3AttachmentStorage(client);
		const expected: string[] = [];
		for (let index = 0; index < 5; index += 1) {
			const key = attachmentStorageKey("budget-a", `att-${index}`);
			expected.push(key);
			await storage.put(key, new Uint8Array([index]), "image/png");
		}

		const listed = await storage.listKeys("budget-a/");

		expect(listed.map((entry) => entry.key)).toEqual(expected);
		expect(client.listCalls.map((call) => call.token)).toEqual([
			undefined,
			"2",
			"4",
		]);
	});

	it("hands the content type to the bucket", async () => {
		const client = new FakeS3();
		const storage = new S3AttachmentStorage(client);

		await storage.put("budget-a/att-1", new Uint8Array([1]), "application/pdf");

		expect(client.objects.get("budget-a/att-1")?.contentType).toBe(
			"application/pdf",
		);
	});

	it("skips bucket keys that are not Attachment keys", async () => {
		const client = new FakeS3();
		await client.put("budget-a/att-1", new Uint8Array([1]), "image/png");
		await client.put("notes.txt", new Uint8Array([1]), "text/plain");
		await client.put("budget-a/folder/", new Uint8Array([1]), "text/plain");

		const keys = await new S3AttachmentStorage(client).listKeys("");

		expect(keys.map((entry) => entry.key)).toEqual(["budget-a/att-1"]);
	});

	it("never calls the bucket for an unsafe key", async () => {
		const client = new FakeS3();
		const storage = new S3AttachmentStorage(client);

		await expect(
			storage.put("../escape", new Uint8Array([1]), "image/png"),
		).rejects.toThrow("Invalid storage key");
		expect(client.objects.size).toBe(0);
	});
});

describe("createAttachmentStorage", () => {
	it("uses the local driver by default", () => {
		expect(createAttachmentStorage(testConfig())).toBeInstanceOf(
			LocalAttachmentStorage,
		);
	});

	it("uses the S3 driver when the configuration selects it", () => {
		const storage = createAttachmentStorage(
			testConfig({
				attachments: {
					storageDriver: "s3",
					s3: {
						endpoint: "http://127.0.0.1:9",
						region: "us-east-1",
						bucket: "receipts",
						accessKeyId: "key-id",
						forcePathStyle: true,
					},
				},
				s3SecretAccessKey: "secret",
			}),
		);

		expect(storage).toBeInstanceOf(S3AttachmentStorage);
	});
});
