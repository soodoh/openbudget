import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { mockConfig } from "../test-config";
import { createTestDb } from "../test-utils";

describe("/api/budgets/$budgetId/market-data", () => {
	let db: BunSQLiteDatabase<typeof schema>;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "u1", name: "User", email: "user@example.com" })
			.run();
		db.insert(schema.budget)
			.values({ id: "b1", name: "Budget", currency: "USD", createdBy: "u1" })
			.run();
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
		vi.doUnmock("@/server/config");
	});

	async function loadRoute(role: BudgetRole) {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireBudgetAccess: vi.fn(async () => ({
				user: { id: "u1" },
				budgetRole: role,
			})),
		}));
		mockConfig({ frankfurterBaseUrl: "https://fx.instance.example" });
		const { Route } = await import(
			"@/routes/api/budgets/$budgetId/market-data"
		);
		const handlers = Route.options.server?.handlers as Record<
			"GET" | "PUT",
			(ctx: {
				request: Request;
				params: { budgetId: string };
			}) => Promise<Response>
		>;
		const call = (method: "GET" | "PUT", body?: unknown) =>
			handlers[method]({
				request: new Request("http://localhost/api/budgets/b1/market-data", {
					method,
					body: body === undefined ? undefined : JSON.stringify(body),
					headers: { "content-type": "application/json" },
				}),
				params: { budgetId: "b1" },
			});
		return { call };
	}

	it("shows a Viewer the instance Frankfurter server, read-only", async () => {
		const { call } = await loadRoute("viewer");
		const response = await call("GET");
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			frankfurter: {
				customBaseUrl: null,
				instanceBaseUrl: "https://fx.instance.example",
				effectiveBaseUrl: "https://fx.instance.example",
			},
			permissions: { canConfigure: false },
		});
	});

	it.each<BudgetRole>(["editor", "viewer"])(
		"answers 403 when a %s changes the Frankfurter server",
		async (role) => {
			const { call } = await loadRoute(role);
			const response = await call("PUT", { baseUrl: "https://93.184.215.14" });
			expect(response.status).toBe(403);
		},
	);

	it("lets the Owner set a public HTTPS server and refuses a loopback one with 422", async () => {
		const { call } = await loadRoute("owner");

		const saved = await call("PUT", { baseUrl: "https://93.184.215.14/fx" });
		expect(saved.status).toBe(200);
		expect((await saved.json()).frankfurter.effectiveBaseUrl).toBe(
			"https://93.184.215.14/fx",
		);

		const refused = await call("PUT", { baseUrl: "https://127.0.0.1" });
		expect(refused.status).toBe(422);
		const after = await (await call("GET")).json();
		expect(after.frankfurter.customBaseUrl).toBe("https://93.184.215.14/fx");
	});
});
