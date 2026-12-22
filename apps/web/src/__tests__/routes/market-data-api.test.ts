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
		expect(await response.json()).toMatchObject({
			frankfurter: {
				customBaseUrl: null,
				instanceBaseUrl: "https://fx.instance.example",
				effectiveBaseUrl: "https://fx.instance.example",
			},
			vault: { enabled: false, reason: "missing_key" },
			permissions: { canConfigure: false, canRefresh: false },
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

	describe("providers and Refresh Prices", () => {
		const API_KEY = "tiingo-secret-key";

		async function loadPriceRoutes(role: BudgetRole) {
			const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
				Response.json([{ date: "2026-06-12T00:00:00.000Z", close: 200 }]),
			);
			vi.stubGlobal("fetch", fetch);
			vi.doMock("node:dns/promises", () => ({
				lookup: async () => [{ address: "93.184.215.14", family: 4 }],
			}));
			vi.doMock("@/db", () => ({ db }));
			vi.doMock("@/lib/auth-middleware", () => ({
				requireBudgetAccess: vi.fn(async () => ({
					user: { id: "u1" },
					budgetRole: role,
				})),
			}));
			mockConfig({ encryptionKey: Buffer.alloc(32, 1).toString("base64") });
			const providerRoute = await import(
				"@/routes/api/budgets/$budgetId/market-data.providers.$provider"
			);
			const refreshRoute = await import(
				"@/routes/api/budgets/$budgetId/market-data.refresh"
			);
			type Handlers = Record<
				string,
				(ctx: {
					request: Request;
					params: Record<string, string>;
				}) => Promise<Response>
			>;
			const providers = providerRoute.Route.options.server
				?.handlers as unknown as Handlers;
			const refresh = refreshRoute.Route.options.server
				?.handlers as unknown as Handlers;
			const request = (method: string, body?: unknown) =>
				new Request("http://localhost/api/budgets/b1/market-data", {
					method,
					body: body === undefined ? undefined : JSON.stringify(body),
				});
			const params = { budgetId: "b1", provider: "tiingo" };
			return {
				fetch,
				save: (body: unknown) =>
					providers.PUT({ request: request("PUT", body), params }),
				remove: () => providers.DELETE({ request: request("DELETE"), params }),
				refresh: () => refresh.POST({ request: request("POST"), params }),
			};
		}

		afterEach(() => {
			vi.unstubAllGlobals();
			vi.doUnmock("node:dns/promises");
		});

		it("saves a key, refreshes with it, then answers 429 with Retry-After", async () => {
			db.insert(schema.financialAccount)
				.values({
					id: "a1",
					budgetId: "b1",
					name: "Brokerage",
					type: "inv_brokerage",
					onBudget: false,
				})
				.run();
			db.insert(schema.investmentHolding)
				.values({
					id: "h1",
					accountId: "a1",
					symbol: "AAPL",
					name: "Apple",
					assetClass: "us_equity",
					quantity: "2",
					pricingSource: "market",
				})
				.run();
			const api = await loadPriceRoutes("owner");

			const saved = await api.save({ apiKey: API_KEY });
			expect(saved.status).toBe(200);
			expect(await saved.text()).not.toContain(API_KEY);

			const refreshed = await api.refresh();
			expect(refreshed.status).toBe(200);
			expect(await refreshed.json()).toEqual({
				started: true,
				fetchedCount: 1,
				unpricedSymbols: [],
				providerErrors: [],
			});
			expect(api.fetch).toHaveBeenCalledTimes(1);
			expect(
				db
					.select({ balance: schema.accountBalanceSnapshot.balance })
					.from(schema.accountBalanceSnapshot)
					.all(),
			).toEqual([{ balance: 40_000 }]);

			const again = await api.refresh();
			expect(again.status).toBe(429);
			const wait = Number(again.headers.get("Retry-After"));
			expect(wait).toBeGreaterThan(0);
			expect((await again.json()).retryAfterSeconds).toBe(wait);

			expect((await api.remove()).status).toBe(200);
		});

		it("lets an Editor refresh but not touch keys", async () => {
			const api = await loadPriceRoutes("editor");
			expect((await api.save({ apiKey: API_KEY })).status).toBe(403);
			expect((await api.remove()).status).toBe(403);
			expect((await api.refresh()).status).toBe(200);
		});

		it("answers 403 to every write of a Viewer", async () => {
			const api = await loadPriceRoutes("viewer");
			expect((await api.save({ apiKey: API_KEY })).status).toBe(403);
			expect((await api.remove()).status).toBe(403);
			expect((await api.refresh()).status).toBe(403);
		});
	});
});
