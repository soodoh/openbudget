import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import { CategoryService } from "@/lib/services/category-service";
import { createTestDb } from "../test-utils";

describe("/api/budgets routes", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;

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
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	async function loadHandlers() {
		const requireSession = vi.fn(async () => ({ user: { id: userId } }));
		const requireBudgetAccess = vi.fn(async () => ({
			user: { id: userId },
			budgetRole: "owner" as const,
		}));
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireSession,
			requireBudgetAccess,
		}));

		const budgetsRoute = await import("@/routes/api/budgets/index");
		const budgetDetailRoute = await import("@/routes/api/budgets/$budgetId");
		const indexHandlers = budgetsRoute.Route.options.server?.handlers;
		const detailHandlers = budgetDetailRoute.Route.options.server?.handlers;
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
		const detailHandler = detailHandlers.GET;
		if (
			typeof listHandler !== "function" ||
			typeof createHandler !== "function" ||
			typeof detailHandler !== "function"
		) {
			throw new Error("Missing GET/POST budget handlers");
		}
		return {
			listHandler,
			createHandler,
			detailHandler,
			requireSession,
			requireBudgetAccess,
		};
	}

	it("persists mode and timezone on POST and returns them on list and detail GET", async () => {
		const { listHandler, createHandler, detailHandler } = await loadHandlers();

		const defaultRes = await createHandler({
			request: new Request("http://localhost/api/budgets", {
				method: "POST",
				body: JSON.stringify({ name: "Default ZB" }),
			}),
		} as Parameters<typeof createHandler>[0]);
		if (!(defaultRes instanceof Response)) throw new Error("Expected Response");
		expect(defaultRes.status).toBe(201);
		const defaultCreated = await defaultRes.json();
		expect(defaultCreated).toMatchObject({
			name: "Default ZB",
			mode: "zero_based",
			timezone: "UTC",
		});

		const forecastRes = await createHandler({
			request: new Request("http://localhost/api/budgets", {
				method: "POST",
				body: JSON.stringify({
					name: "London Forecast",
					currency: "GBP",
					mode: "forecast",
					timezone: "Europe/London",
					template: "standard",
				}),
			}),
		} as Parameters<typeof createHandler>[0]);
		if (!(forecastRes instanceof Response))
			throw new Error("Expected Response");
		expect(forecastRes.status).toBe(201);
		const forecastCreated = await forecastRes.json();
		expect(forecastCreated).toMatchObject({
			name: "London Forecast",
			currency: "GBP",
			mode: "forecast",
			timezone: "Europe/London",
		});

		const groups = new CategoryService(db).listGroupsWithCategories(
			forecastCreated.id,
		);
		expect(groups.map((g) => ({ name: g.name, kind: g.kind }))).toEqual([
			{ name: "Income", kind: "income" },
			{ name: "Bills & Housing", kind: "expense" },
			{ name: "Everyday Spending", kind: "expense" },
			{ name: "Non-Monthly & Sinking Funds", kind: "expense" },
		]);

		const listRes = await listHandler({
			request: new Request("http://localhost/api/budgets"),
		} as Parameters<typeof listHandler>[0]);
		if (!(listRes instanceof Response)) throw new Error("Expected Response");
		expect(listRes.status).toBe(200);
		expect(await listRes.json()).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					id: defaultCreated.id,
					mode: "zero_based",
					timezone: "UTC",
				}),
				expect.objectContaining({
					id: forecastCreated.id,
					mode: "forecast",
					timezone: "Europe/London",
				}),
			]),
		);

		const detailRes = await detailHandler({
			request: new Request(
				`http://localhost/api/budgets/${forecastCreated.id}`,
			),
			params: { budgetId: forecastCreated.id },
		} as Parameters<typeof detailHandler>[0]);
		if (!(detailRes instanceof Response)) throw new Error("Expected Response");
		expect(detailRes.status).toBe(200);
		expect(await detailRes.json()).toMatchObject({
			id: forecastCreated.id,
			mode: "forecast",
			timezone: "Europe/London",
		});
	});

	it("rejects invalid mode and invalid IANA timezone with 400", async () => {
		const { createHandler } = await loadHandlers();

		for (const payload of [
			{ name: "Bad Mode", mode: "hybrid" },
			{ name: "Bad TZ", timezone: "Mars/Olympus" },
			{ name: "Empty TZ", timezone: "" },
			{ name: "Offset TZ", timezone: "+02:00" },
		]) {
			const res = await createHandler({
				request: new Request("http://localhost/api/budgets", {
					method: "POST",
					body: JSON.stringify(payload),
				}),
			} as Parameters<typeof createHandler>[0]);
			if (!(res instanceof Response)) throw new Error("Expected Response");
			expect(res.status).toBe(400);
		}
	});
});
