import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { createTestDb } from "../test-utils";

describe("/api/budgets/$budgetId/tags routes", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let budgetId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		userId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "API User",
				email: "api@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		budgetId = new BudgetService(db).create(userId, { name: "Household" }).id;
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	async function loadHandlers(
		initialRole: "owner" | "editor" | "viewer" = "owner",
	) {
		let currentRole: "owner" | "editor" | "viewer" = initialRole;
		const requireBudgetAccess = vi.fn(
			async (
				_request: Request,
				_budgetId: string,
				minRole: "owner" | "editor" | "viewer" = "viewer",
			) => {
				const rank = { viewer: 0, editor: 1, owner: 2 };
				if (rank[currentRole] < rank[minRole]) {
					throw Response.json({ error: "Forbidden" }, { status: 403 });
				}
				return {
					user: { id: userId },
					budgetRole: currentRole,
				};
			},
		);
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({ requireBudgetAccess }));

		const [indexRoute, detailRoute, reorderRoute] = await Promise.all([
			import("@/routes/api/budgets/$budgetId/tags/index"),
			import("@/routes/api/budgets/$budgetId/tags/$tagId"),
			import("@/routes/api/budgets/$budgetId/tags/reorder"),
		]);

		const indexHandlers = indexRoute.Route.options.server?.handlers;
		const detailHandlers = detailRoute.Route.options.server?.handlers;
		const reorderHandlers = reorderRoute.Route.options.server?.handlers;
		if (
			!indexHandlers ||
			typeof indexHandlers === "function" ||
			!detailHandlers ||
			typeof detailHandlers === "function" ||
			!reorderHandlers ||
			typeof reorderHandlers === "function"
		) {
			throw new Error("Missing tag route handlers");
		}
		const listHandler = indexHandlers.GET;
		const createHandler = indexHandlers.POST;
		const detailHandler = detailHandlers.GET;
		const updateHandler = detailHandlers.PATCH;
		const deleteHandler = detailHandlers.DELETE;
		const reorderHandler = reorderHandlers.PUT;
		if (
			typeof listHandler !== "function" ||
			typeof createHandler !== "function" ||
			typeof detailHandler !== "function" ||
			typeof updateHandler !== "function" ||
			typeof deleteHandler !== "function" ||
			typeof reorderHandler !== "function"
		) {
			throw new Error("Missing expected tag HTTP handlers");
		}

		return {
			listHandler,
			createHandler,
			detailHandler,
			updateHandler,
			deleteHandler,
			reorderHandler,
			setRole: (role: "owner" | "editor" | "viewer") => {
				currentRole = role;
			},
			requireBudgetAccess,
		};
	}

	it("lists starter tags, filters archived tags when includeArchived=false, and supports CRUD + reorder for owners and editors", async () => {
		const {
			listHandler,
			createHandler,
			detailHandler,
			updateHandler,
			deleteHandler,
			reorderHandler,
			setRole,
		} = await loadHandlers("editor");

		// GET starter tags
		const initialRes = await listHandler({
			request: new Request(`http://localhost/api/budgets/${budgetId}/tags`),
			params: { budgetId },
		} as Parameters<typeof listHandler>[0]);
		if (!(initialRes instanceof Response)) throw new Error("Expected Response");
		expect(initialRes.status).toBe(200);
		const starterTags = await initialRes.json();
		expect(starterTags.map((t: { name: string }) => t.name)).toEqual([
			"Tax",
			"Reimburse",
			"Business",
			"Needs Follow-Up",
		]);
		expect(starterTags[0]).toMatchObject({
			usageCount: 0,
			usage: {
				transactions: 0,
				splits: 0,
				scheduledTransactions: 0,
				total: 0,
			},
		});

		// POST create a new tag as editor
		const createRes = await createHandler({
			request: new Request(`http://localhost/api/budgets/${budgetId}/tags`, {
				method: "POST",
				body: JSON.stringify({ name: "Vacation", color: "green" }),
			}),
			params: { budgetId },
		} as Parameters<typeof createHandler>[0]);
		if (!(createRes instanceof Response)) throw new Error("Expected Response");
		expect(createRes.status).toBe(201);
		const vacation = await createRes.json();
		expect(vacation).toMatchObject({
			name: "Vacation",
			color: "green",
			isArchived: false,
			sortOrder: 4,
			usageCount: 0,
		});

		// Duplicate name returns 409
		const dupRes = await createHandler({
			request: new Request(`http://localhost/api/budgets/${budgetId}/tags`, {
				method: "POST",
				body: JSON.stringify({ name: "vacation" }),
			}),
			params: { budgetId },
		} as Parameters<typeof createHandler>[0]);
		if (!(dupRes instanceof Response)) throw new Error("Expected Response");
		expect(dupRes.status).toBe(409);

		// PATCH rename, recolor, and archive
		const patchRes = await updateHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/tags/${vacation.id}`,
				{
					method: "PATCH",
					body: JSON.stringify({
						name: "Trip 2026",
						color: "pink",
						isArchived: true,
					}),
				},
			),
			params: { budgetId, tagId: vacation.id },
		} as Parameters<typeof updateHandler>[0]);
		if (!(patchRes instanceof Response)) throw new Error("Expected Response");
		expect(patchRes.status).toBe(200);
		expect(await patchRes.json()).toMatchObject({
			id: vacation.id,
			name: "Trip 2026",
			color: "pink",
			isArchived: true,
		});

		// GET with includeArchived=false omits archived tag
		const activeRes = await listHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/tags?includeArchived=false`,
			),
			params: { budgetId },
		} as Parameters<typeof listHandler>[0]);
		if (!(activeRes instanceof Response)) throw new Error("Expected Response");
		const activeTags = await activeRes.json();
		expect(activeTags.map((t: { id: string }) => t.id)).not.toContain(
			vacation.id,
		);

		// GET single tag
		const singleRes = await detailHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/tags/${vacation.id}`,
			),
			params: { budgetId, tagId: vacation.id },
		} as Parameters<typeof detailHandler>[0]);
		if (!(singleRes instanceof Response)) throw new Error("Expected Response");
		expect(singleRes.status).toBe(200);
		expect(await singleRes.json()).toMatchObject({
			id: vacation.id,
			name: "Trip 2026",
		});

		// PUT reorder as owner
		setRole("owner");
		const reorderRes = await reorderHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/tags/reorder`,
				{
					method: "PUT",
					body: JSON.stringify({
						orderedIds: [vacation.id, starterTags[0].id],
					}),
				},
			),
			params: { budgetId },
		} as Parameters<typeof reorderHandler>[0]);
		if (!(reorderRes instanceof Response)) throw new Error("Expected Response");
		expect(reorderRes.status).toBe(200);
		const reordered = await reorderRes.json();
		expect(reordered[0].id).toBe(vacation.id);
		expect(reordered[1].id).toBe(starterTags[0].id);

		// DELETE tag
		const deleteRes = await deleteHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/tags/${vacation.id}`,
				{ method: "DELETE" },
			),
			params: { budgetId, tagId: vacation.id },
		} as Parameters<typeof deleteHandler>[0]);
		if (!(deleteRes instanceof Response)) throw new Error("Expected Response");
		expect(deleteRes.status).toBe(200);
		expect(await deleteRes.json()).toEqual({
			ok: true,
			deletedTagId: vacation.id,
			removedUsageCount: 0,
		});
	});

	it("enforces Viewer read-only access across all tag endpoints", async () => {
		const {
			listHandler,
			createHandler,
			detailHandler,
			updateHandler,
			deleteHandler,
			reorderHandler,
		} = await loadHandlers("viewer");

		const listRes = await listHandler({
			request: new Request(`http://localhost/api/budgets/${budgetId}/tags`),
			params: { budgetId },
		} as Parameters<typeof listHandler>[0]);
		if (!(listRes instanceof Response)) throw new Error("Expected Response");
		expect(listRes.status).toBe(200);
		const tags = await listRes.json();
		const firstId = tags[0].id as string;

		const detailRes = await detailHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/tags/${firstId}`,
			),
			params: { budgetId, tagId: firstId },
		} as Parameters<typeof detailHandler>[0]);
		if (!(detailRes instanceof Response)) throw new Error("Expected Response");
		expect(detailRes.status).toBe(200);

		const createRes = await createHandler({
			request: new Request(`http://localhost/api/budgets/${budgetId}/tags`, {
				method: "POST",
				body: JSON.stringify({ name: "Blocked" }),
			}),
			params: { budgetId },
		} as Parameters<typeof createHandler>[0]);
		if (!(createRes instanceof Response)) throw new Error("Expected Response");
		expect(createRes.status).toBe(403);

		const patchRes = await updateHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/tags/${firstId}`,
				{
					method: "PATCH",
					body: JSON.stringify({ name: "Blocked" }),
				},
			),
			params: { budgetId, tagId: firstId },
		} as Parameters<typeof updateHandler>[0]);
		if (!(patchRes instanceof Response)) throw new Error("Expected Response");
		expect(patchRes.status).toBe(403);

		const reorderRes = await reorderHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/tags/reorder`,
				{
					method: "PUT",
					body: JSON.stringify({ orderedIds: [firstId] }),
				},
			),
			params: { budgetId },
		} as Parameters<typeof reorderHandler>[0]);
		if (!(reorderRes instanceof Response)) throw new Error("Expected Response");
		expect(reorderRes.status).toBe(403);

		const deleteRes = await deleteHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/tags/${firstId}`,
				{ method: "DELETE" },
			),
			params: { budgetId, tagId: firstId },
		} as Parameters<typeof deleteHandler>[0]);
		if (!(deleteRes instanceof Response)) throw new Error("Expected Response");
		expect(deleteRes.status).toBe(403);
	});
});
