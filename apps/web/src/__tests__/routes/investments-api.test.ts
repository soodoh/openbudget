import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import { createTestDb } from "../test-utils";

describe("/api/budgets/$budgetId/investments routes & RBAC", () => {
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
				name: "Investment API User",
				email: "investments-api@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: "Wealth",
				currency: "USD",
				createdBy: userId,
			})
			.run();
		db.insert(schema.financialAccount)
			.values({
				id: accountId,
				budgetId,
				name: "Crypto Vault",
				type: "inv_crypto",
				onBudget: false,
				valuationMode: "holdings",
				cashSettlementBalance: 2_500,
				sortOrder: 0,
			})
			.run();
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
		vi.doUnmock("@/lib/market-data/fx-runtime");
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

		const portfolioRoute = await import(
			"@/routes/api/budgets/$budgetId/investments/index"
		);
		const accountRoute = await import(
			"@/routes/api/budgets/$budgetId/investments/$accountId"
		);
		const holdingsRoute = await import(
			"@/routes/api/budgets/$budgetId/investments/$accountId.holdings"
		);
		const holdingItemRoute = await import(
			"@/routes/api/budgets/$budgetId/investments/$accountId.holdings.$holdingId"
		);

		const portfolioHandlers = portfolioRoute.Route.options.server?.handlers;
		const accountHandlers = accountRoute.Route.options.server?.handlers;
		const holdingsHandlers = holdingsRoute.Route.options.server?.handlers;
		const holdingItemHandlers = holdingItemRoute.Route.options.server?.handlers;
		if (
			!portfolioHandlers ||
			typeof portfolioHandlers === "function" ||
			!accountHandlers ||
			typeof accountHandlers === "function" ||
			!holdingsHandlers ||
			typeof holdingsHandlers === "function" ||
			!holdingItemHandlers ||
			typeof holdingItemHandlers === "function"
		) {
			throw new Error("Missing investment route handlers");
		}

		const getPortfolio = portfolioHandlers.GET;
		const getAccount = accountHandlers.GET;
		const patchAccount = accountHandlers.PATCH;
		const listHoldings = holdingsHandlers.GET;
		const createHolding = holdingsHandlers.POST;
		const patchHolding = holdingItemHandlers.PATCH;
		const deleteHolding = holdingItemHandlers.DELETE;
		if (
			typeof getPortfolio !== "function" ||
			typeof getAccount !== "function" ||
			typeof patchAccount !== "function" ||
			typeof listHoldings !== "function" ||
			typeof createHolding !== "function" ||
			typeof patchHolding !== "function" ||
			typeof deleteHolding !== "function"
		) {
			throw new Error("Missing investment HTTP method handlers");
		}

		const invoke = async (
			handler: (ctx: never) => unknown,
			args: { request: Request; params: Record<string, string> },
		): Promise<Response> => {
			const res = await handler(args as never);
			if (!(res instanceof Response)) {
				throw new Error("Expected Response from route handler");
			}
			return res;
		};

		return {
			getPortfolio: (args: {
				request: Request;
				params: Record<string, string>;
			}) => invoke(getPortfolio, args),
			getAccount: (args: {
				request: Request;
				params: Record<string, string>;
			}) => invoke(getAccount, args),
			patchAccount: (args: {
				request: Request;
				params: Record<string, string>;
			}) => invoke(patchAccount, args),
			listHoldings: (args: {
				request: Request;
				params: Record<string, string>;
			}) => invoke(listHoldings, args),
			createHolding: (args: {
				request: Request;
				params: Record<string, string>;
			}) => invoke(createHolding, args),
			patchHolding: (args: {
				request: Request;
				params: Record<string, string>;
			}) => invoke(patchHolding, args),
			deleteHolding: (args: {
				request: Request;
				params: Record<string, string>;
			}) => invoke(deleteHolding, args),
			setRole: (role: BudgetRole) => {
				currentRole = role;
			},
		};
	}

	it("handles portfolio overview, account detail, holding CRUD, valuation mode toggle, and cash settlement updates", async () => {
		const h = await loadHandlers("editor");

		const createRes = await h.createHolding({
			request: new Request("http://localhost/test", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					symbol: "BTC",
					name: "Bitcoin",
					assetClass: "crypto",
					quantity: "0.12345678",
					averageCostBasis: 6_000_000,
					pricingSource: "manual",
					manualPrice: 8_000_000,
				}),
			}),
			params: { budgetId, accountId },
		} as never);
		expect(createRes.status).toBe(201);
		const created = await createRes.json();
		expect(created).toMatchObject({
			symbol: "BTC",
			marketValue: 987_654,
			totalCostBasis: 740_741,
			unrealizedGainLoss: 246_913,
			unrealizedGainLossPercent: "33.33",
		});

		const portfolioRes = await h.getPortfolio({
			request: new Request("http://localhost/test"),
			params: { budgetId },
		} as never);
		expect(portfolioRes.status).toBe(200);
		const portfolio = await portfolioRes.json();
		expect(portfolio.totalValue).toBe(990_154);

		const patchHoldingRes = await h.patchHolding({
			request: new Request("http://localhost/test", {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ manualPrice: 9_000_000 }),
			}),
			params: { budgetId, accountId, holdingId: created.id },
		} as never);
		expect(patchHoldingRes.status).toBe(200);
		expect((await patchHoldingRes.json()).manualPrice).toBe(9_000_000);

		const patchAccountRes = await h.patchAccount({
			request: new Request("http://localhost/test", {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					valuationMode: "balance_only",
					cashSettlementBalance: 5_000,
				}),
			}),
			params: { budgetId, accountId },
		} as never);
		expect(patchAccountRes.status).toBe(200);
		const updatedAccount = await patchAccountRes.json();
		expect(updatedAccount).toMatchObject({
			valuationMode: "balance_only",
			cashSettlementBalance: 5_000,
		});
		expect(updatedAccount.account.workingBalance).toBe(0);

		const deleteRes = await h.deleteHolding({
			request: new Request("http://localhost/test", { method: "DELETE" }),
			params: { budgetId, accountId, holdingId: created.id },
		} as never);
		expect(deleteRes.status).toBe(200);
		expect(await deleteRes.json()).toEqual({ ok: true });
	});

	it("returns 400 on invalid payloads and 403 for Viewer on all write endpoints while allowing reads", async () => {
		const h = await loadHandlers("editor");

		const invalidHolding = await h.createHolding({
			request: new Request("http://localhost/test", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					name: "Bad",
					quantity: "1e-5",
					averageCostBasis: 100,
					pricingSource: "manual",
					manualPrice: 100,
				}),
			}),
			params: { budgetId, accountId },
		} as never);
		expect(invalidHolding.status).toBe(400);

		const createdRes = await h.createHolding({
			request: new Request("http://localhost/test", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					name: "Custom Fund",
					assetClass: "other",
					quantity: "10",
					averageCostBasis: 1000,
					pricingSource: "manual",
					manualPrice: 1100,
				}),
			}),
			params: { budgetId, accountId },
		} as never);
		const created = await createdRes.json();

		h.setRole("viewer");

		// Reads succeed for Viewer
		expect(
			(
				await h.getPortfolio({
					request: new Request("http://localhost/test"),
					params: { budgetId },
				} as never)
			).status,
		).toBe(200);
		expect(
			(
				await h.getAccount({
					request: new Request("http://localhost/test"),
					params: { budgetId, accountId },
				} as never)
			).status,
		).toBe(200);
		expect(
			(
				await h.listHoldings({
					request: new Request("http://localhost/test"),
					params: { budgetId, accountId },
				} as never)
			).status,
		).toBe(200);

		// Every write endpoint returns 403 for Viewer
		expect(
			(
				await h.createHolding({
					request: new Request("http://localhost/test", {
						method: "POST",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify({
							name: "Blocked",
							quantity: "1",
							averageCostBasis: 100,
							pricingSource: "manual",
							manualPrice: 100,
						}),
					}),
					params: { budgetId, accountId },
				} as never)
			).status,
		).toBe(403);
		expect(
			(
				await h.patchHolding({
					request: new Request("http://localhost/test", {
						method: "PATCH",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify({ manualPrice: 1200 }),
					}),
					params: { budgetId, accountId, holdingId: created.id },
				} as never)
			).status,
		).toBe(403);
		expect(
			(
				await h.deleteHolding({
					request: new Request("http://localhost/test", { method: "DELETE" }),
					params: { budgetId, accountId, holdingId: created.id },
				} as never)
			).status,
		).toBe(403);
		expect(
			(
				await h.patchAccount({
					request: new Request("http://localhost/test", {
						method: "PATCH",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify({ valuationMode: "balance_only" }),
					}),
					params: { budgetId, accountId },
				} as never)
			).status,
		).toBe(403);
	});
	it("fetches today's FX rates before valuing foreign-currency Holdings, once per day", async () => {
		const fetch = vi.fn(async (pinnedUrl: string, init: RequestInit) => {
			const url = new URL(pinnedUrl);
			url.host = new Headers(init.headers).get("host") ?? url.host;
			return url.host === "api.frankfurter.dev"
				? Response.json({
						amount: 1,
						base: "EUR",
						date: "2026-12-14",
						rates: { USD: 1.1 },
					})
				: new Response("not found", { status: 404 });
		});
		vi.doMock("@/lib/market-data/fx-runtime", async () => {
			const { FxRateService } = await import(
				"@/lib/market-data/fx-rate-service"
			);
			return {
				createFxRateService: (routeDb: typeof db) =>
					new FxRateService(routeDb, {
						instanceFrankfurterBaseUrl: () => "https://api.frankfurter.dev",
						fetchDeps: {
							fetch,
							lookup: async () => [{ address: "93.184.215.14", family: 4 }],
						},
					}),
			};
		});
		const h = await loadHandlers("editor");
		const created = await h.createHolding({
			request: new Request("http://localhost/test", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					symbol: "SAP",
					name: "SAP SE",
					assetClass: "intl_equity",
					quantity: "2.5",
					averageCostBasis: 8_000,
					quoteCurrency: "EUR",
					pricingSource: "manual",
					manualPrice: 10_000,
				}),
			}),
			params: { budgetId, accountId },
		} as never);
		expect(created.status).toBe(201);

		const detail = await (
			await h.getAccount({
				request: new Request("http://localhost/test"),
				params: { budgetId, accountId },
			} as never)
		).json();
		expect(detail.holdings[0]).toMatchObject({
			fxRate: "1.1",
			marketValue: 27_500,
		});
		// $275.00 of SAP plus $25.00 cash settlement
		expect(detail.account.workingBalance).toBe(30_000);

		const portfolio = await (
			await h.getPortfolio({
				request: new Request("http://localhost/test"),
				params: { budgetId },
			} as never)
		).json();
		expect(portfolio.totalValue).toBe(30_000);
		expect(fetch).toHaveBeenCalledTimes(1);
	});
});
