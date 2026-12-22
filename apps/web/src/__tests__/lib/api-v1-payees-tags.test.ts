import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { handleApiV1Request } from "@/lib/api-v1/dispatch";
import { API_V1_ENDPOINTS } from "@/lib/api-v1/registry";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { MemberService } from "@/lib/services/member-service";
import { PayeeMergeService } from "@/lib/services/payee-merge";
import { PayeeService } from "@/lib/services/payee-service";
import { PersonalAccessTokenService } from "@/lib/services/personal-access-token-service";
import { pruneSyncTombstones } from "@/lib/services/sync-tombstone-pruning";
import { TagService } from "@/lib/services/tag-service";
import { createTestDb } from "../test-utils";

describe("/api/v1 payees and tags", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let ownerId: string;
	let budgetId: string;
	let payees: PayeeService;
	let tags: TagService;
	let secret: string;

	function addUser(email: string): string {
		const id = generateId();
		db.insert(schema.user)
			.values({
				id,
				name: email,
				email,
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		return id;
	}

	function token(userId: string, capability: "read" | "read_write"): string {
		return new PersonalAccessTokenService(db).create(userId, {
			name: "Script",
			capability,
			scopeMode: "all_budgets",
			expiry: "never",
		}).secret;
	}

	beforeEach(() => {
		db = createTestDb();
		ownerId = addUser("owner@example.com");
		budgetId = new BudgetService(db).create(ownerId, { name: "Home" }).id;
		payees = new PayeeService(db);
		tags = new TagService(db);
		secret = token(ownerId, "read_write");
	});

	function call(
		method: string,
		path: string,
		body?: unknown,
		bearer = secret,
	): Promise<Response> {
		return handleApiV1Request(
			db,
			API_V1_ENDPOINTS,
			new Request(`http://localhost/api/v1/budgets/${budgetId}${path}`, {
				method,
				headers: { authorization: `Bearer ${bearer}` },
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
		);
	}

	async function read(path: string) {
		const response = await call("GET", path);
		expect(response.status).toBe(200);
		return response.json();
	}

	const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

	async function expectCursorExpired(path: string, cursor: number) {
		pruneSyncTombstones(db, new Date(Date.now() + 91 * 24 * 60 * 60 * 1000));
		const response = await call("GET", `${path}?since_revision=${cursor}`);
		expect(response.status).toBe(410);
		expect(await response.json()).toMatchObject({
			error: { code: "cursor_expired" },
		});
	}

	describe("payees", () => {
		it("lists payees by name", async () => {
			const zoo = payees.findOrCreateByName(budgetId, "Zoo");
			const bakery = payees.findOrCreateByName(budgetId, "bakery");
			const system = payees.findOrCreateByName(budgetId, "Starting Balance");

			const list = await read("/payees");

			expect(ids(list.data)).toEqual([bakery.id, system.id, zoo.id]);
			expect(list.data[0]).toEqual({
				id: bakery.id,
				name: "bakery",
				auto_category_id: null,
				auto_category_mode: "auto_learn",
				hidden: false,
				system: false,
			});
			expect(list.data[1].system).toBe(true);
			expect(list.deleted_ids).toEqual([]);
		});

		it("shows a merge as the merged-away payee in deleted_ids", async () => {
			const survivor = payees.findOrCreateByName(budgetId, "Amazon");
			const merged = payees.findOrCreateByName(budgetId, "AMZN Mktp");
			const untouched = payees.findOrCreateByName(budgetId, "Bakery");
			const { revision } = await read("/payees");

			new PayeeMergeService(db).merge(
				budgetId,
				{ survivorId: survivor.id, sourceIds: [merged.id] },
				"owner",
			);

			const delta = await read(`/payees?since_revision=${revision}`);
			expect(delta.deleted_ids).toEqual([merged.id]);
			expect(ids(delta.data)).not.toContain(merged.id);
			expect(ids(delta.data)).not.toContain(untouched.id);
		});

		it("returns only payees changed after the cursor, then expires it once deletes are pruned", async () => {
			const rename = payees.findOrCreateByName(budgetId, "Cafe");
			const doomed = payees.findOrCreateByName(budgetId, "Kiosk");
			const { revision } = await read("/payees");

			payees.update(budgetId, rename.id, { name: "Coffee" }, "owner");
			payees.delete(budgetId, doomed.id, "owner");

			const delta = await read(`/payees?since_revision=${revision}`);
			expect(ids(delta.data)).toEqual([rename.id]);
			expect(delta.deleted_ids).toEqual([doomed.id]);
			await expectCursorExpired("/payees", revision);
		});

		it("lists a payee whose auto category was deleted as changed", async () => {
			const categories = new CategoryService(db);
			const group = categories.createGroup(budgetId, { name: "Everyday" });
			const coffee = categories.createCategory(budgetId, group.id, {
				name: "Coffee",
			});
			const cafe = payees.create(
				budgetId,
				{ name: "Cafe", autoCategoryId: coffee.id },
				"owner",
			);
			const { revision } = await read("/payees");

			categories.deleteGroup(budgetId, group.id);

			const delta = await read(`/payees?since_revision=${revision}`);
			expect(delta.data).toEqual([
				expect.objectContaining({ id: cafe.id, auto_category_id: null }),
			]);
		});

		it("creates and updates a payee, returning the existing one for a name already taken", async () => {
			const categories = new CategoryService(db);
			const group = categories.createGroup(budgetId, { name: "Everyday" });
			const coffee = categories.createCategory(budgetId, group.id, {
				name: "Coffee",
			});

			const created = await call("POST", "/payees", {
				name: " Cafe ",
				auto_category_id: coffee.id,
			});
			expect(created.status).toBe(201);
			const payee = (await created.json()).data;
			expect(payee).toMatchObject({
				name: "Cafe",
				auto_category_id: coffee.id,
			});

			const again = await call("POST", "/payees", { name: "CAFE" });
			expect((await again.json()).data).toEqual(payee);

			const patched = await call("PATCH", `/payees/${payee.id}`, {
				name: "Corner Cafe",
				auto_category_mode: "always",
				hidden: true,
			});
			expect(patched.status).toBe(200);
			const updated = (await patched.json()).data;
			expect(updated).toMatchObject({
				name: "Corner Cafe",
				auto_category_id: coffee.id,
				auto_category_mode: "always",
				hidden: true,
			});
			expect((await read("/payees")).data).toEqual([updated]);
		});

		it("answers 409 naming the other payee, 422 for a system payee, and 404 for unknown ids", async () => {
			const cafe = payees.findOrCreateByName(budgetId, "Cafe");
			const kiosk = payees.findOrCreateByName(budgetId, "Kiosk");
			const system = payees.findOrCreateByName(budgetId, "Starting Balance");

			const clash = await call("PATCH", `/payees/${kiosk.id}`, {
				name: "cafe",
			});
			expect(clash.status).toBe(409);
			expect(await clash.json()).toEqual({
				error: {
					code: "conflict",
					message: 'A payee named "cafe" already exists',
					existing_payee_id: cafe.id,
				},
			});
			expect(
				(await call("PATCH", `/payees/${system.id}`, { name: "Other" })).status,
			).toBe(422);
			expect(
				(await call("PATCH", "/payees/nope", { name: "Other" })).status,
			).toBe(404);
			expect(
				(
					await call("POST", "/payees", {
						name: "New",
						auto_category_id: "nope",
					})
				).status,
			).toBe(404);
		});
	});

	describe("tags", () => {
		it("lists tags in their order, and only the changed or deleted ones after a cursor", async () => {
			const trip = tags.create(budgetId, { name: "Trip", color: "blue" });
			const tax = tags.create(budgetId, { name: "Warranty" });
			const gift = tags.create(budgetId, { name: "Gift" });

			const list = await read("/tags");
			// A new Budget starts with its own Tags, ahead of these.
			expect(ids(list.data).slice(-3)).toEqual([trip.id, tax.id, gift.id]);
			expect(list.data.at(-3)).toEqual({
				id: trip.id,
				name: "Trip",
				color: "blue",
				archived: false,
				sort_order: trip.sortOrder,
			});

			tags.update(budgetId, tax.id, { isArchived: true });
			tags.delete(budgetId, gift.id);

			const delta = await read(`/tags?since_revision=${list.revision}`);
			expect(ids(delta.data)).toEqual([tax.id]);
			expect(delta.data[0].archived).toBe(true);
			expect(delta.deleted_ids).toEqual([gift.id]);
			await expectCursorExpired("/tags", list.revision);
		});

		it("creates and updates a tag, refusing a taken name with 409", async () => {
			const created = await call("POST", "/tags", { name: "Trip" });
			expect(created.status).toBe(201);
			const tag = (await created.json()).data;
			expect(tag).toMatchObject({ name: "Trip", color: "slate" });

			expect((await call("POST", "/tags", { name: "trip" })).status).toBe(409);
			expect(
				(await call("POST", "/tags", { name: "x".repeat(51) })).status,
			).toBe(400);

			const patched = await call("PATCH", `/tags/${tag.id}`, {
				name: "Holiday",
				color: "green",
				archived: true,
				sort_order: 5,
			});
			expect(patched.status).toBe(200);
			const updated = (await patched.json()).data;
			expect(updated).toEqual({
				id: tag.id,
				name: "Holiday",
				color: "green",
				archived: true,
				sort_order: 5,
			});
			expect((await read("/tags")).data).toContainEqual(updated);
			expect(
				(await call("PATCH", "/tags/nope", { name: "Other" })).status,
			).toBe(404);
		});
	});

	it("refuses POST and PATCH to a Viewer and to a read token", async () => {
		const viewerId = addUser("viewer@example.com");
		new MemberService(db).addByEmail(budgetId, {
			email: "viewer@example.com",
			role: "viewer",
		});
		const payee = payees.findOrCreateByName(budgetId, "Cafe");
		const tag = tags.create(budgetId, { name: "Trip" });
		const before = (await read("/tags")).revision;

		for (const bearer of [
			token(viewerId, "read_write"),
			token(ownerId, "read"),
		]) {
			for (const [method, path] of [
				["POST", "/payees"],
				["PATCH", `/payees/${payee.id}`],
				["POST", "/tags"],
				["PATCH", `/tags/${tag.id}`],
			] as const) {
				const response = await call(method, path, { name: "New" }, bearer);
				expect(response.status, `${method} ${path}`).toBe(403);
			}
			for (const path of ["/payees", "/tags"]) {
				expect((await call("GET", path, undefined, bearer)).status).toBe(200);
			}
		}
		expect((await read("/tags")).revision).toBe(before);
	});
});
