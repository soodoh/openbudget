import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import { createTestDb } from "../test-utils";

describe("/api/budgets/$budgetId/accounts/$accountId/snapshots routes & RBAC", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let budgetId: string;
	let accountId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		userId = generateId();
		budgetId = generateId();
		accountId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Snapshot API User",
				email: "snapshots-api@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: "Household",
				currency: "USD",
				createdBy: userId,
			})
			.run();
		db.insert(schema.financialAccount)
			.values({
				id: accountId,
				budgetId,
				name: "Primary Home",
				type: "real_estate",
				onBudget: false,
				sortOrder: 0,
			})
			.run();
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	async function loadHandlers(initialRole: BudgetRole = "owner") {
		let currentRole: BudgetRole = initialRole;
		const requireBudgetAccess = vi.fn(
			async (
				_request: Request,
				_budgetId: string,
				minRole: BudgetRole = "viewer",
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

		const collectionRoute = await import(
			"@/routes/api/budgets/$budgetId/accounts/$accountId.snapshots"
		);
		const itemRoute = await import(
			"@/routes/api/budgets/$budgetId/accounts/$accountId.snapshots.$snapshotId"
		);
		const importRoute = await import(
			"@/routes/api/budgets/$budgetId/accounts/$accountId.snapshots.import"
		);

		const collectionHandlers = collectionRoute.Route.options.server?.handlers;
		const itemHandlers = itemRoute.Route.options.server?.handlers;
		const importHandlers = importRoute.Route.options.server?.handlers;
		if (
			!collectionHandlers ||
			typeof collectionHandlers === "function" ||
			!itemHandlers ||
			typeof itemHandlers === "function" ||
			!importHandlers ||
			typeof importHandlers === "function"
		) {
			throw new Error("Missing snapshot route handlers");
		}
		const listHandler = collectionHandlers.GET;
		const upsertHandler = collectionHandlers.PUT;
		const deleteHandler = itemHandlers.DELETE;
		const importHandler = importHandlers.POST;
		if (
			typeof listHandler !== "function" ||
			typeof upsertHandler !== "function" ||
			typeof deleteHandler !== "function" ||
			typeof importHandler !== "function"
		) {
			throw new Error("Missing GET/PUT/DELETE/POST snapshot handlers");
		}

		return {
			listHandler,
			upsertHandler,
			deleteHandler,
			importHandler,
			setRole: (role: BudgetRole) => {
				currentRole = role;
			},
		};
	}

	it("supports Owner/Editor list, upsert, CSV import, and delete while keeping Viewer strictly read-only", async () => {
		const {
			listHandler,
			upsertHandler,
			deleteHandler,
			importHandler,
			setRole,
		} = await loadHandlers("owner");

		// Owner upserts a manual snapshot
		const putRes = await upsertHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${accountId}/snapshots`,
				{
					method: "PUT",
					body: JSON.stringify({
						date: "2026-01-31",
						balance: 45000000,
					}),
				},
			),
			params: { budgetId, accountId },
		} as Parameters<typeof upsertHandler>[0]);
		if (!(putRes instanceof Response)) throw new Error("Expected Response");
		expect(putRes.status).toBe(200);
		const created = await putRes.json();
		expect(created).toMatchObject({
			accountId,
			date: "2026-01-31",
			balance: 45000000,
			source: "manual",
		});

		// Editor updates the same date (upsert) and imports CSV
		setRole("editor");
		const editorPut = await upsertHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${accountId}/snapshots`,
				{
					method: "PUT",
					body: JSON.stringify({
						date: "2026-01-31",
						balance: 45250000,
					}),
				},
			),
			params: { budgetId, accountId },
		} as Parameters<typeof upsertHandler>[0]);
		if (!(editorPut instanceof Response)) throw new Error("Expected Response");
		expect(editorPut.status).toBe(200);
		const updated = await editorPut.json();
		expect(updated.id).toBe(created.id);
		expect(updated.balance).toBe(45250000);

		const importRes = await importHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${accountId}/snapshots/import`,
				{
					method: "POST",
					body: JSON.stringify({
						contents:
							"date,balance\n2026-01-31,455000.00\n2026-02-28,460000.00\n",
					}),
				},
			),
			params: { budgetId, accountId },
		} as Parameters<typeof importHandler>[0]);
		if (!(importRes instanceof Response)) throw new Error("Expected Response");
		expect(importRes.status).toBe(200);
		expect(await importRes.json()).toMatchObject({
			importedCount: 2,
			createdCount: 1,
			updatedCount: 1,
		});

		// Viewer can GET list, but PUT / POST import / DELETE all return 403
		setRole("viewer");
		const viewerList = await listHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${accountId}/snapshots`,
			),
			params: { budgetId, accountId },
		} as Parameters<typeof listHandler>[0]);
		if (!(viewerList instanceof Response)) throw new Error("Expected Response");
		expect(viewerList.status).toBe(200);
		const listed = await viewerList.json();
		expect(listed).toHaveLength(2);
		expect(listed[0]).toMatchObject({
			date: "2026-02-28",
			balance: 46000000,
			source: "csv",
		});

		const viewerPut = await upsertHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${accountId}/snapshots`,
				{
					method: "PUT",
					body: JSON.stringify({ date: "2026-03-31", balance: 47000000 }),
				},
			),
			params: { budgetId, accountId },
		} as Parameters<typeof upsertHandler>[0]);
		if (!(viewerPut instanceof Response)) throw new Error("Expected Response");
		expect(viewerPut.status).toBe(403);

		const viewerImport = await importHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${accountId}/snapshots/import`,
				{
					method: "POST",
					body: JSON.stringify({
						contents: "date,balance\n2026-03-31,470000.00\n",
					}),
				},
			),
			params: { budgetId, accountId },
		} as Parameters<typeof importHandler>[0]);
		if (!(viewerImport instanceof Response))
			throw new Error("Expected Response");
		expect(viewerImport.status).toBe(403);

		const viewerDelete = await deleteHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${accountId}/snapshots/${created.id}`,
				{ method: "DELETE" },
			),
			params: { budgetId, accountId, snapshotId: created.id },
		} as Parameters<typeof deleteHandler>[0]);
		if (!(viewerDelete instanceof Response))
			throw new Error("Expected Response");
		expect(viewerDelete.status).toBe(403);

		// Editor can delete
		setRole("editor");
		const editorDelete = await deleteHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${accountId}/snapshots/${created.id}`,
				{ method: "DELETE" },
			),
			params: { budgetId, accountId, snapshotId: created.id },
		} as Parameters<typeof deleteHandler>[0]);
		if (!(editorDelete instanceof Response))
			throw new Error("Expected Response");
		expect(editorDelete.status).toBe(200);
		expect(await editorDelete.json()).toEqual({ ok: true });
	});

	it("returns 400 on invalid payloads and 404 on unknown account or snapshot", async () => {
		const { upsertHandler, importHandler, deleteHandler } =
			await loadHandlers("owner");

		const badJson = await upsertHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${accountId}/snapshots`,
				{
					method: "PUT",
					body: "{bad-json",
				},
			),
			params: { budgetId, accountId },
		} as Parameters<typeof upsertHandler>[0]);
		if (!(badJson instanceof Response)) throw new Error("Expected Response");
		expect(badJson.status).toBe(400);

		const badCsv = await importHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${accountId}/snapshots/import`,
				{
					method: "POST",
					body: JSON.stringify({
						contents: "date,balance\n2026-02-30,100.00\n",
					}),
				},
			),
			params: { budgetId, accountId },
		} as Parameters<typeof importHandler>[0]);
		if (!(badCsv instanceof Response)) throw new Error("Expected Response");
		expect(badCsv.status).toBe(400);

		const missingDelete = await deleteHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${accountId}/snapshots/does-not-exist`,
				{ method: "DELETE" },
			),
			params: { budgetId, accountId, snapshotId: "does-not-exist" },
		} as Parameters<typeof deleteHandler>[0]);
		if (!(missingDelete instanceof Response))
			throw new Error("Expected Response");
		expect(missingDelete.status).toBe(404);
	});
});
