import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { mockConfig } from "../test-config";
import { createTestDb } from "../test-utils";

type Handler = (context: {
	request: Request;
	params: Record<string, string>;
}) => Promise<Response> | Response;

const PNG = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4,
]);

/** Avatar settings and the authenticated image route, over real local storage. */
describe("avatar routes", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let dataDir: string;
	let activeUserId: string;

	beforeEach(() => {
		vi.resetModules();
		dataDir = mkdtempSync(join(tmpdir(), "openbudget-avatar-"));
		db = createTestDb();
		db.insert(schema.user)
			.values(
				["ana", "bo", "stranger"].map((id) => ({
					id,
					name: id,
					email: `${id}@example.com`,
				})),
			)
			.run();
		db.insert(schema.budget)
			.values({ id: "b", name: "B", createdBy: "ana" })
			.run();
		db.insert(schema.budgetMember)
			.values([
				{ id: "m1", budgetId: "b", userId: "ana", role: "owner" },
				{ id: "m2", budgetId: "b", userId: "bo", role: "viewer" },
			])
			.run();
		activeUserId = "ana";
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
		vi.doUnmock("@/server/config");
		rmSync(dataDir, { recursive: true, force: true });
	});

	async function call(
		module: string,
		method: string,
		params: Record<string, string>,
		init: { body?: BodyInit; headers?: Record<string, string> } = {},
		as = activeUserId,
	): Promise<Response> {
		activeUserId = as;
		mockConfig({ dataDir });
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: {
				api: {
					getSession: vi.fn(async () => ({ user: { id: activeUserId } })),
				},
			},
		}));
		const route = await import(/* @vite-ignore */ module);
		const handler = route.Route.options.server?.handlers?.[method] as
			| Handler
			| undefined;
		if (!handler) throw new Error(`Missing ${method} for ${module}`);
		try {
			return await handler({
				request: new Request("http://localhost/api", { method, ...init }),
				params,
			});
		} catch (thrown) {
			if (thrown instanceof Response) return thrown;
			throw thrown;
		}
	}

	const settings = (method: string, body?: unknown, as?: string) =>
		call(
			"@/routes/api/settings/avatar/index",
			method,
			{},
			{
				body: body === undefined ? undefined : JSON.stringify(body),
				headers: { "Content-Type": "application/json" },
			},
			as,
		);
	const upload = (bytes: Uint8Array, type = "image/png", as?: string) =>
		call(
			"@/routes/api/settings/avatar/image",
			"PUT",
			{},
			{
				body: bytes as BodyInit,
				headers: { "Content-Type": type },
			},
			as,
		);
	const image = (userId: string, as?: string) =>
		call("@/routes/api/users/$userId/avatar", "GET", { userId }, {}, as);

	it("reads and updates the signed-in member's appearance", async () => {
		expect(await (await settings("GET")).json()).toMatchObject({
			userId: "ana",
			avatarMode: "initials_color",
			hasAvatarImage: false,
		});
		expect((await settings("PUT", { mode: "emoji", emoji: "🦊" })).status).toBe(
			200,
		);
		expect(await (await settings("GET")).json()).toMatchObject({
			avatarMode: "emoji",
			avatarEmoji: "🦊",
		});
		expect((await settings("PUT", { mode: "emoji", emoji: "🇺🇸" })).status).toBe(
			200,
		);
		expect(await (await settings("GET")).json()).toMatchObject({
			avatarMode: "emoji",
			avatarEmoji: "🇺🇸",
		});
		expect((await settings("PUT", { mode: "emoji", emoji: "🇦" })).status).toBe(
			400,
		);
		expect(
			(await settings("PUT", { mode: "emoji", emoji: "🇺🇸🇯🇵" })).status,
		).toBe(400);
		expect((await settings("PUT", { mode: "emoji", emoji: "hi" })).status).toBe(
			400,
		);
		expect((await settings("PUT", { mode: "bogus" })).status).toBe(400);
		expect((await settings("PUT", { mode: "emoji", emoji: 123 })).status).toBe(
			400,
		);
	});

	it("uploads an image and serves it to members who share a Budget", async () => {
		expect((await upload(PNG)).status).toBe(200);
		const served = await image("ana", "bo");
		expect(served.status).toBe(200);
		expect(served.headers.get("content-type")).toBe("image/png");
		expect(served.headers.get("cache-control")).toBe("private, no-cache");
		expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG);
	});

	it("keeps the image from someone who shares no Budget", async () => {
		await upload(PNG);
		expect((await image("ana", "stranger")).status).toBe(404);
	});

	it("rejects a non-image upload and an oversized one (including chunked streams without Content-Length)", async () => {
		expect((await upload(new TextEncoder().encode("%PDF-1.7 x"))).status).toBe(
			415,
		);
		expect((await upload(new Uint8Array(600 * 1024).fill(1))).status).toBe(413);

		let chunksPulled = 0;
		const chunk = new Uint8Array(256 * 1024).fill(7);
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				chunksPulled += 1;
				if (chunksPulled <= 10) controller.enqueue(chunk);
				else controller.close();
			},
		});
		const streamed = await call(
			"@/routes/api/settings/avatar/image",
			"PUT",
			{},
			{
				body: stream,
				headers: { "Content-Type": "image/png" },
				// @ts-expect-error Bun/Fetch duplex stream init
				duplex: "half",
			},
		);
		expect(streamed.status).toBe(413);
		// Capped at 512 KiB: aborts on the 3rd 256 KiB chunk instead of buffering all 10.
		expect(chunksPulled).toBeLessThanOrEqual(4);
	});
});
