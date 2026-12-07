import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode, BudgetRole } from "@/lib/contracts/common";
import type { ForecastMonthSummary } from "@/lib/contracts/forecast";
import { generateId } from "@/lib/id";
import { createTestDb } from "../test-utils";

type RouteHandler = (args: {
	request: Request;
	params: Record<string, string>;
}) => Promise<unknown>;

function getHandler(
	routeModule: { Route: { options: { server?: { handlers?: unknown } } } },
	method: "GET" | "PUT",
): RouteHandler {
	const handlers = routeModule.Route.options.server?.handlers as
		| Record<string, unknown>
		| undefined;
	const handler = handlers?.[method];
	if (typeof handler !== "function") {
		throw new Error(`Missing ${method} route handler`);
	}
	return handler as RouteHandler;
}

async function call(
	handler: RouteHandler,
	url: string,
	method: "GET" | "PUT",
	budgetId: string,
	body?: unknown,
): Promise<Response> {
	const res = await handler({
		request: new Request(url, {
			method,
			body: body === undefined ? undefined : JSON.stringify(body),
		}),
		params: { budgetId },
	});
	if (!(res instanceof Response)) throw new Error("Expected Response");
	return res;
}

describe("Forecast planning API (month query and Planned writes)", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let actorRole: BudgetRole;

	beforeEach(() => {
		vi.resetModules();
		actorRole = "owner";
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

	function seedBudget(mode: BudgetMode): {
		budgetId: string;
		rentId: string;
	} {
		const budgetId = generateId();
		const groupId = generateId();
		const rentId = generateId();
		db.insert(schema.budget)
			.values({ id: budgetId, name: "Budget", mode, createdBy: userId })
			.run();
		db.insert(schema.categoryGroup)
			.values({ id: groupId, budgetId, name: "Living", kind: "expense" })
			.run();
		db.insert(schema.category)
			.values({ id: rentId, groupId, name: "Rent" })
			.run();
		return { budgetId, rentId };
	}

	async function loadRoutes() {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireSession: vi.fn(async () => ({ user: { id: userId } })),
			requireBudgetAccess: vi.fn(async () => ({
				user: { id: userId },
				budgetRole: actorRole,
			})),
		}));
		const [monthRoute, plansRoute] = await Promise.all([
			import("@/routes/api/budgets/$budgetId/forecast/month"),
			import("@/routes/api/budgets/$budgetId/forecast/plans"),
		]);
		const getMonth = getHandler(monthRoute, "GET");
		const putPlan = getHandler(plansRoute, "PUT");
		return {
			getMonth: (budgetId: string, month: string) =>
				call(
					getMonth,
					`http://localhost/api/budgets/${budgetId}/forecast/month?month=${month}`,
					"GET",
					budgetId,
				),
			setPlanned: (budgetId: string, body: unknown) =>
				call(
					putPlan,
					`http://localhost/api/budgets/${budgetId}/forecast/plans`,
					"PUT",
					budgetId,
					body,
				),
		};
	}

	it("lets an Editor set Planned and read it back in the month query", async () => {
		const { budgetId, rentId } = seedBudget("forecast");
		actorRole = "editor";
		const api = await loadRoutes();

		const put = await api.setPlanned(budgetId, {
			target: { kind: "category", categoryId: rentId },
			month: "2026-03",
			amount: 160000,
		});
		expect(put.status).toBe(200);

		const res = await api.getMonth(budgetId, "2026-03");
		expect(res.status).toBe(200);
		const body = (await res.json()) as ForecastMonthSummary;
		expect(body.rows).toEqual([
			expect.objectContaining({ name: "Rent", planned: 160000, actual: 0 }),
		]);
		expect(body.totals.plannedExpenses).toBe(160000);
	});

	it("returns 422 for the month query and Planned writes on a Zero-Based Mode budget", async () => {
		const { budgetId, rentId } = seedBudget("zero_based");
		const api = await loadRoutes();

		const read = await api.getMonth(budgetId, "2026-03");
		const write = await api.setPlanned(budgetId, {
			target: { kind: "category", categoryId: rentId },
			month: "2026-03",
			amount: 160000,
		});

		expect(read.status).toBe(422);
		expect(write.status).toBe(422);
		expect(await write.json()).toEqual({
			error: "Forecast planning is only available in Forecast Mode",
		});
	});

	it("lets a Viewer read the month query but returns 403 on Planned writes", async () => {
		const { budgetId, rentId } = seedBudget("forecast");
		actorRole = "viewer";
		const api = await loadRoutes();

		const write = await api.setPlanned(budgetId, {
			target: { kind: "category", categoryId: rentId },
			month: "2026-03",
			amount: 160000,
		});
		const read = await api.getMonth(budgetId, "2026-03");

		expect(write.status).toBe(403);
		expect(read.status).toBe(200);
		const body = (await read.json()) as ForecastMonthSummary;
		expect(body.rows).toEqual([
			expect.objectContaining({ name: "Rent", planned: 0 }),
		]);
	});

	it("rejects a malformed month or Planned amount with 400", async () => {
		const { budgetId, rentId } = seedBudget("forecast");
		const api = await loadRoutes();

		const read = await api.getMonth(budgetId, "2026-13");
		const write = await api.setPlanned(budgetId, {
			target: { kind: "category", categoryId: rentId },
			month: "2026-03",
			amount: -1,
		});

		expect(read.status).toBe(400);
		expect(write.status).toBe(400);
	});
});
