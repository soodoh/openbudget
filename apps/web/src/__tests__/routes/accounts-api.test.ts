import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import { createTestDb } from "../test-utils";

describe("/api/budgets/$budgetId/accounts routes RBAC & typed Tracking Accounts", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let budgetId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		userId = generateId();
		budgetId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "API User",
				email: "accounts-api@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: "Household",
				createdBy: userId,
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

		const indexRoute = await import(
			"@/routes/api/budgets/$budgetId/accounts/index"
		);
		const detailRoute = await import(
			"@/routes/api/budgets/$budgetId/accounts/$accountId"
		);
		const indexHandlers = indexRoute.Route.options.server?.handlers;
		const detailHandlers = detailRoute.Route.options.server?.handlers;
		if (
			!indexHandlers ||
			typeof indexHandlers === "function" ||
			!detailHandlers ||
			typeof detailHandlers === "function"
		) {
			throw new Error("Missing route handlers");
		}
		const listHandler = indexHandlers.GET;
		const createHandler = indexHandlers.POST;
		const getHandler = detailHandlers.GET;
		const patchHandler = detailHandlers.PATCH;
		const deleteHandler = detailHandlers.DELETE;
		if (
			typeof listHandler !== "function" ||
			typeof createHandler !== "function" ||
			typeof getHandler !== "function" ||
			typeof patchHandler !== "function" ||
			typeof deleteHandler !== "function"
		) {
			throw new Error("Missing GET/POST/PATCH/DELETE account handlers");
		}

		return {
			listHandler,
			createHandler,
			getHandler,
			patchHandler,
			deleteHandler,
			setRole: (role: BudgetRole) => {
				currentRole = role;
			},
		};
	}

	it("allows Owner and Editor to create typed Tracking Accounts, switch subtypes, and edit notes while Viewer is strictly read-only", async () => {
		const {
			listHandler,
			createHandler,
			getHandler,
			patchHandler,
			deleteHandler,
			setRole,
		} = await loadHandlers("owner");

		const createRes = await createHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts`,
				{
					method: "POST",
					body: JSON.stringify({
						name: "Lake House",
						type: "real_estate",
						openingBalance: 32000000,
						notes: "County assessment",
					}),
				},
			),
			params: { budgetId },
		} as Parameters<typeof createHandler>[0]);
		if (!(createRes instanceof Response)) throw new Error("Expected Response");
		expect(createRes.status).toBe(201);
		const created = await createRes.json();
		expect(created).toMatchObject({
			name: "Lake House",
			type: "real_estate",
			onBudget: false,
			notes: "County assessment",
		});

		// Editor can switch subtype and edit notes even with opening transaction
		setRole("editor");
		const editorPatch = await patchHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${created.id}`,
				{
					method: "PATCH",
					body: JSON.stringify({
						type: "valuable",
						notes: "Reclassified by editor",
					}),
				},
			),
			params: { budgetId, accountId: created.id },
		} as Parameters<typeof patchHandler>[0]);
		if (!(editorPatch instanceof Response))
			throw new Error("Expected Response");
		expect(editorPatch.status).toBe(200);
		expect(await editorPatch.json()).toMatchObject({
			type: "valuable",
			onBudget: false,
			notes: "Reclassified by editor",
		});

		// Viewer can GET list and detail, but POST/PATCH/DELETE return 403
		setRole("viewer");
		const viewerList = await listHandler({
			request: new Request(`http://localhost/api/budgets/${budgetId}/accounts`),
			params: { budgetId },
		} as Parameters<typeof listHandler>[0]);
		if (!(viewerList instanceof Response)) throw new Error("Expected Response");
		expect(viewerList.status).toBe(200);

		const viewerDetail = await getHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${created.id}`,
			),
			params: { budgetId, accountId: created.id },
		} as Parameters<typeof getHandler>[0]);
		if (!(viewerDetail instanceof Response))
			throw new Error("Expected Response");
		expect(viewerDetail.status).toBe(200);
		expect(await viewerDetail.json()).toMatchObject({
			type: "valuable",
			notes: "Reclassified by editor",
		});

		const viewerPost = await createHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts`,
				{
					method: "POST",
					body: JSON.stringify({ name: "Sneaky Asset", type: "other_asset" }),
				},
			),
			params: { budgetId },
		} as Parameters<typeof createHandler>[0]);
		if (!(viewerPost instanceof Response)) throw new Error("Expected Response");
		expect(viewerPost.status).toBe(403);

		const viewerPatch = await patchHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${created.id}`,
				{
					method: "PATCH",
					body: JSON.stringify({
						type: "other_liability",
						notes: "Unauthorized note",
					}),
				},
			),
			params: { budgetId, accountId: created.id },
		} as Parameters<typeof patchHandler>[0]);
		if (!(viewerPatch instanceof Response))
			throw new Error("Expected Response");
		expect(viewerPatch.status).toBe(403);

		const viewerDelete = await deleteHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${created.id}`,
				{ method: "DELETE" },
			),
			params: { budgetId, accountId: created.id },
		} as Parameters<typeof deleteHandler>[0]);
		if (!(viewerDelete instanceof Response))
			throw new Error("Expected Response");
		expect(viewerDelete.status).toBe(403);
	});
});
