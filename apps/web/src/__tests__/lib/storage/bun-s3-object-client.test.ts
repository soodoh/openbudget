import { afterEach, describe, expect, it } from "vitest";
import {
	createBunS3ObjectClient,
	s3Addressing,
} from "@/lib/storage/bun-s3-object-client";
import { S3AttachmentStorage } from "@/lib/storage/s3-attachment-storage";
import { describeAttachmentStorageContract } from "./attachment-storage-contract";

const BUCKET = "receipts";
const PAGE_SIZE = 2;

interface FakeObject {
	bytes: Uint8Array<ArrayBuffer>;
	contentType: string;
	lastModified: Date;
}

function listXml(
	objects: Map<string, FakeObject>,
	params: URLSearchParams,
): string {
	const prefix = params.get("prefix") ?? "";
	const keys = [...objects.keys()]
		.filter((key) => key.startsWith(prefix))
		.sort();
	const start = Number(params.get("continuation-token") ?? 0);
	const page = keys.slice(start, start + PAGE_SIZE);
	const truncated = start + PAGE_SIZE < keys.length;
	const contents = page
		.map((key) => {
			const object = objects.get(key);
			return `<Contents><Key>${key}</Key><LastModified>${object?.lastModified.toISOString()}</LastModified><Size>${object?.bytes.length}</Size></Contents>`;
		})
		.join("");
	return `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${BUCKET}</Name><Prefix>${prefix}</Prefix><KeyCount>${page.length}</KeyCount><MaxKeys>${PAGE_SIZE}</MaxKeys><IsTruncated>${truncated}</IsTruncated>${truncated ? `<NextContinuationToken>${start + PAGE_SIZE}</NextContinuationToken>` : ""}${contents}</ListBucketResult>`;
}

/** Just enough of the S3 REST API, path-style, with no signature checks. */
function startFakeS3() {
	const objects = new Map<string, FakeObject>();
	const requests: { method: string; path: string; authorization: string }[] =
		[];
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const url = new URL(request.url);
			requests.push({
				method: request.method,
				path: url.pathname,
				authorization: request.headers.get("authorization") ?? "",
			});
			const [, bucket, ...rest] = url.pathname.split("/");
			const key = decodeURIComponent(rest.join("/"));
			if (bucket !== BUCKET) return new Response("no bucket", { status: 404 });
			if (request.method === "GET" && key === "") {
				return new Response(listXml(objects, url.searchParams), {
					headers: { "content-type": "application/xml" },
				});
			}
			const object = objects.get(key);
			switch (request.method) {
				case "PUT":
					objects.set(key, {
						bytes: new Uint8Array(await request.arrayBuffer()),
						contentType: request.headers.get("content-type") ?? "",
						lastModified: new Date(),
					});
					return new Response(null, { headers: { etag: '"x"' } });
				case "HEAD":
					return object
						? new Response(null, {
								headers: {
									"content-length": String(object.bytes.length),
									"last-modified": object.lastModified.toUTCString(),
								},
							})
						: new Response(null, { status: 404 });
				case "GET":
					return object
						? new Response(object.bytes)
						: new Response(
								"<Error><Code>NoSuchKey</Code><Message>missing</Message></Error>",
								{ status: 404 },
							);
				case "DELETE":
					objects.delete(key);
					return new Response(null, { status: 204 });
				default:
					return new Response("unsupported", { status: 405 });
			}
		},
	});
	return { server, objects, requests };
}

let running: ReturnType<typeof startFakeS3> | undefined;

afterEach(async () => {
	await running?.server.stop(true);
	running = undefined;
});

describeAttachmentStorageContract("s3 over HTTP", async () => {
	const fake = startFakeS3();
	running = fake;
	const client = createBunS3ObjectClient(
		{
			endpoint: `http://127.0.0.1:${fake.server.port}`,
			region: "us-east-1",
			bucket: BUCKET,
			accessKeyId: "test-key-id",
			forcePathStyle: true,
		},
		"test-secret-key",
	);
	return {
		storage: new S3AttachmentStorage(client),
		cleanup: async () => {},
	};
});

describe("s3Addressing", () => {
	const base = {
		region: "eu-west-1",
		bucket: "bkt",
		accessKeyId: "id",
	};

	it.each([
		[
			"AWS by hostname by default",
			{ endpoint: undefined, forcePathStyle: false },
			{ endpoint: "https://bkt.s3.eu-west-1.amazonaws.com", virtual: true },
		],
		[
			"AWS by path when forced",
			{ endpoint: undefined, forcePathStyle: true },
			{ endpoint: "https://s3.eu-west-1.amazonaws.com", virtual: false },
		],
		[
			"a custom endpoint by hostname",
			{ endpoint: "https://minio.example.com:9000", forcePathStyle: false },
			{ endpoint: "https://bkt.minio.example.com:9000", virtual: true },
		],
		[
			"a custom endpoint by path when forced",
			{ endpoint: "http://minio.local:9000", forcePathStyle: true },
			{ endpoint: "http://minio.local:9000", virtual: false },
		],
		[
			"an IPv4 endpoint by path even by default",
			{ endpoint: "http://127.0.0.1:9000", forcePathStyle: false },
			{ endpoint: "http://127.0.0.1:9000", virtual: false },
		],
		[
			"an IPv6 endpoint by path even by default",
			{ endpoint: "http://[::1]:9000", forcePathStyle: false },
			{ endpoint: "http://[::1]:9000", virtual: false },
		],
		[
			"a service-name endpoint by path even by default",
			{ endpoint: "http://minio:9000", forcePathStyle: false },
			{ endpoint: "http://minio:9000", virtual: false },
		],
		[
			"a dotted bucket on AWS by path even by default",
			{ endpoint: undefined, forcePathStyle: false, bucket: "my.receipts" },
			{ endpoint: "https://s3.eu-west-1.amazonaws.com", virtual: false },
		],
		[
			"an uppercase bucket by path even by default",
			{ endpoint: undefined, forcePathStyle: false, bucket: "Receipts" },
			{ endpoint: "https://s3.eu-west-1.amazonaws.com", virtual: false },
		],
		[
			"a bucket with an underscore by path even by default",
			{ endpoint: undefined, forcePathStyle: false, bucket: "my_receipts" },
			{ endpoint: "https://s3.eu-west-1.amazonaws.com", virtual: false },
		],
	])("addresses %s", (_name, settings, expected) => {
		expect(s3Addressing({ ...base, ...settings })).toEqual({
			endpoint: expected.endpoint,
			virtualHostedStyle: expected.virtual,
		});
	});
});

describe("Bun S3 object client", () => {
	it("signs requests, sends the content type and pages through the listing", async () => {
		const fake = startFakeS3();
		running = fake;
		const storage = new S3AttachmentStorage(
			createBunS3ObjectClient(
				{
					endpoint: `http://127.0.0.1:${fake.server.port}`,
					region: "us-east-1",
					bucket: BUCKET,
					accessKeyId: "test-key-id",
					forcePathStyle: true,
				},
				"test-secret-key",
			),
		);
		for (const id of ["a", "b", "c", "d", "e"]) {
			await storage.put(`budget-1/att-${id}`, new Uint8Array([1]), "image/png");
		}

		const keys = await storage.listKeys("budget-1/");

		expect(keys).toHaveLength(5);
		expect(fake.objects.get("budget-1/att-a")?.contentType).toBe("image/png");
		expect(
			fake.requests.every((r) => r.authorization.startsWith("AWS4-")),
		).toBe(true);
		expect(
			fake.requests.filter(
				(r) => r.method === "GET" && r.path.replace(/\/$/, "") === `/${BUCKET}`,
			),
		).toHaveLength(3);
	});
});
