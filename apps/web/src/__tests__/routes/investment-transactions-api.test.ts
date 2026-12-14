import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import { createTestDb } from "../test-utils";

type Handler = (ctx: never) => unknown;

function requireHandler(route: unknown, method: string): Handler {
	const handlers = (
		route as { Route: { options: { server?: { handlers?: unknown } } } }
	).Route.options.server?.handlers as Record<string, unknown> | undefined;
	const handler = handlers?.[method];
	if (typeof handler !== "function") {
		throw new Error(`Missing ${method} handler`);
	}
	return handler as Handler;
}

describe("/api/budgets/$budgetId/investments/$accountId transactions & holdings import routes", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let budgetId: string;
	let accountId: string;
	let holdingId: string;
	let currentRole: BudgetRole;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		const userId = generateId();
		budgetId = generateId();
		accountId = generateId();
		holdingId = generateId();
		currentRole = "editor";
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Investor",
				email: "investor@example.com",
				emailVerified: false,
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
				name: "Brokerage",
				type: "inv_brokerage",
				onBudget: false,
				cashSettlementBalance: 1_000_000,
			})
			.run();
		db.insert(schema.investmentHolding)
			.values({
				id: holdingId,
				accountId,
				symbol: "ACME",
				name: "Acme",
				assetClass: "us_equity",
				quantity: "0",
				pricingSource: "manual",
				manualPrice: 10_000,
			})
			.run();

		const rank = { viewer: 0, editor: 1, owner: 2 };
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireBudgetAccess: vi.fn(
				async (_r: Request, _b: string, minRole: BudgetRole = "viewer") => {
					if (rank[currentRole] < rank[minRole]) {
						throw Response.json({ error: "Forbidden" }, { status: 403 });
					}
					return { user: { id: userId }, budgetRole: currentRole };
				},
			),
		}));
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	async function call(
		handler: Handler,
		params: Record<string, string>,
		init?: { method: string; body?: unknown },
	): Promise<Response> {
		const request = new Request("http://localhost/test", {
			method: init?.method ?? "GET",
			headers: { "Content-Type": "application/json" },
			body: init?.body === undefined ? undefined : JSON.stringify(init.body),
		});
		const res = await handler({ request, params } as never);
		if (!(res instanceof Response)) throw new Error("Expected Response");
		return res;
	}

	async function loadRoutes() {
		const transactions = await import(
			"@/routes/api/budgets/$budgetId/investments/$accountId.transactions"
		);
		const transactionItem = await import(
			"@/routes/api/budgets/$budgetId/investments/$accountId.transactions.$transactionId"
		);
		const importPreview = await import(
			"@/routes/api/budgets/$budgetId/investments/$accountId.holdings-import.preview"
		);
		const importCommit = await import(
			"@/routes/api/budgets/$budgetId/investments/$accountId.holdings-import"
		);
		return {
			list: requireHandler(transactions, "GET"),
			create: requireHandler(transactions, "POST"),
			remove: requireHandler(transactionItem, "DELETE"),
			preview: requireHandler(importPreview, "POST"),
			commit: requireHandler(importCommit, "POST"),
		};
	}

	it("records, lists and deletes investment transactions, returning 422 on oversell and overflow", async () => {
		const r = await loadRoutes();
		const params = { budgetId, accountId };

		const buy = await call(r.create, params, {
			method: "POST",
			body: {
				date: "2026-03-02",
				kind: "buy",
				holdingId,
				quantity: "10",
				unitPrice: 10_000,
				fees: 500,
			},
		});
		expect(buy.status).toBe(201);
		const created = await buy.json();
		expect(created).toMatchObject({ kind: "buy", totalAmount: 100_000 });

		const oversell = await call(r.create, params, {
			method: "POST",
			body: {
				date: "2026-03-03",
				kind: "sell",
				holdingId,
				quantity: "11",
				unitPrice: 10_000,
			},
		});
		expect(oversell.status).toBe(422);

		const overflow = await call(r.create, params, {
			method: "POST",
			body: {
				date: "2026-03-03",
				kind: "buy",
				holdingId,
				quantity: "1000000000",
				unitPrice: Number.MAX_SAFE_INTEGER,
			},
		});
		expect(overflow.status).toBe(422);

		const invalid = await call(r.create, params, {
			method: "POST",
			body: { date: "2026-03-03", kind: "teleport" },
		});
		expect(invalid.status).toBe(400);

		const listed = await call(r.list, params);
		expect(listed.status).toBe(200);
		expect(await listed.json()).toHaveLength(1);

		const deleted = await call(
			r.remove,
			{ ...params, transactionId: created.id },
			{ method: "DELETE" },
		);
		expect(deleted.status).toBe(200);
		expect(await deleted.json()).toEqual({ ok: true });
	});

	it("previews and commits a Holdings CSV, reporting row errors as 400", async () => {
		const r = await loadRoutes();
		const params = { budgetId, accountId };
		const header =
			"symbol,name,asset_class,quantity,average_cost_basis,quote_currency";

		const preview = await call(r.preview, params, {
			method: "POST",
			body: { contents: `${header}\nACME,Acme Corp,us_equity,5,90,USD` },
		});
		expect(preview.status).toBe(200);
		expect(await preview.json()).toMatchObject({
			updateCount: 1,
			createCount: 0,
		});

		const bad = await call(r.commit, params, {
			method: "POST",
			body: { contents: `${header}\nACME,Acme Corp,us_equity,five,90,USD` },
		});
		expect(bad.status).toBe(400);
		expect((await bad.json()).error).toMatch(/Row 2/);

		const ok = await call(r.commit, params, {
			method: "POST",
			body: { contents: `${header}\nACME,Acme Corp,us_equity,5,90,USD` },
		});
		expect(ok.status).toBe(200);
		expect(await ok.json()).toEqual({
			importedCount: 1,
			createdCount: 0,
			updatedCount: 1,
		});
	});

	it("lets a Viewer list transactions but returns 403 on every transaction and import write", async () => {
		const r = await loadRoutes();
		const params = { budgetId, accountId };
		currentRole = "viewer";

		expect((await call(r.list, params)).status).toBe(200);
		const writes = [
			call(r.create, params, {
				method: "POST",
				body: { date: "2026-03-01", kind: "interest", totalAmount: 1 },
			}),
			call(r.remove, { ...params, transactionId: "x" }, { method: "DELETE" }),
			call(r.preview, params, { method: "POST", body: { contents: "a" } }),
			call(r.commit, params, { method: "POST", body: { contents: "a" } }),
		];
		for (const res of await Promise.all(writes)) {
			expect(res.status).toBe(403);
		}
	});
});
