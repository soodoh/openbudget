import { eq } from "drizzle-orm";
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
	method: "GET" | "PUT" | "POST",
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
	method: "GET" | "PUT" | "POST",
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

describe("Forecast Rollover API", () => {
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
			})
			.run();
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	function seedBudget(mode: BudgetMode) {
		const budgetId = generateId();
		const incomeGroupId = generateId();
		const expenseGroupId = generateId();
		const salaryId = generateId();
		const diningId = generateId();
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: "Budget",
				mode,
				forecastLayout: "category",
				createdBy: userId,
			})
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{ id: incomeGroupId, budgetId, name: "Income", kind: "income" },
				{ id: expenseGroupId, budgetId, name: "Living", kind: "expense" },
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: salaryId, groupId: incomeGroupId, name: "Salary" },
				{ id: diningId, groupId: expenseGroupId, name: "Dining" },
			])
			.run();
		return { budgetId, salaryId, diningId, incomeGroupId, expenseGroupId };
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
		const [monthRoute, rolloverRoute] = await Promise.all([
			import("@/routes/api/budgets/$budgetId/forecast/month"),
			import("@/routes/api/budgets/$budgetId/forecast/rollover"),
		]);
		const getMonth = getHandler(monthRoute, "GET");
		const putRollover = getHandler(rolloverRoute, "PUT");
		return {
			setRollover: (budgetId: string, body: unknown) =>
				call(
					putRollover,
					`http://localhost/api/budgets/${budgetId}/forecast/rollover`,
					"PUT",
					budgetId,
					body,
				),
			getMonth: async (budgetId: string, month: string) =>
				(await (
					await call(
						getMonth,
						`http://localhost/api/budgets/${budgetId}/forecast/month?month=${month}`,
						"GET",
						budgetId,
					)
				).json()) as ForecastMonthSummary,
		};
	}

	it("lets an Editor turn Rollover on with a signed starting balance and off from a month", async () => {
		const { budgetId, diningId } = seedBudget("forecast");
		actorRole = "editor";
		const api = await loadRoutes();
		const target = { kind: "category", categoryId: diningId };

		const on = await api.setRollover(budgetId, {
			target,
			enabled: true,
			startMonth: "2026-11",
			startBalance: -2500,
		});
		const off = await api.setRollover(budgetId, {
			target,
			enabled: false,
			disabledFromMonth: "2027-01",
		});

		expect(on.status).toBe(200);
		expect(off.status).toBe(200);
		expect(await off.json()).toEqual({
			target,
			settings: {
				enabled: false,
				startMonth: "2026-11",
				startBalance: -2500,
				disabledFromMonth: "2027-01",
			},
		});
		const dining = async (month: string) =>
			(await api.getMonth(budgetId, month)).rows.find(
				(row) => row.name === "Dining",
			);
		expect(await dining("2026-12")).toMatchObject({
			rolloverActive: true,
			priorRollover: -2500,
			remaining: -2500,
		});
		expect(await dining("2027-01")).toMatchObject({
			rolloverActive: false,
			remaining: 0,
		});
	});

	it("returns 422 on a Zero-Based Mode budget, for income Categories, and when Rollover is already off, and 403 for a Viewer", async () => {
		const zeroBased = seedBudget("zero_based");
		const forecast = seedBudget("forecast");
		const api = await loadRoutes();
		const enable = (budgetId: string, categoryId: string) =>
			api.setRollover(budgetId, {
				target: { kind: "category", categoryId },
				enabled: true,
				startMonth: "2026-11",
			});

		const statuses = [
			(await enable(zeroBased.budgetId, zeroBased.diningId)).status,
			(await enable(forecast.budgetId, forecast.salaryId)).status,
			(
				await api.setRollover(forecast.budgetId, {
					target: { kind: "category", categoryId: forecast.diningId },
					enabled: false,
				})
			).status,
		];
		actorRole = "viewer";
		statuses.push((await enable(forecast.budgetId, forecast.diningId)).status);

		expect(statuses).toEqual([422, 422, 422, 403]);
		const rows = (await api.getMonth(forecast.budgetId, "2026-12")).rows;
		expect(rows.every((row) => !row.rolloverActive)).toBe(true);
	});

	it("sets Rollover on an expense Category Group and, in Flex Layout, on the Flex Budget, with the same 422 and 403 guards", async () => {
		const { budgetId, incomeGroupId, expenseGroupId } = seedBudget("forecast");
		db.update(schema.categoryGroup)
			.set({ budgetingScope: "by_group" })
			.where(eq(schema.categoryGroup.id, expenseGroupId))
			.run();
		actorRole = "editor";
		const api = await loadRoutes();
		const enable = (target: unknown) =>
			api.setRollover(budgetId, {
				target,
				enabled: true,
				startMonth: "2026-11",
				startBalance: 1500,
			});
		const living = { kind: "category_group", groupId: expenseGroupId };
		const flexBudget = { kind: "flex_budget" };

		const statuses = [
			(await enable(living)).status,
			(await enable({ kind: "category_group", groupId: incomeGroupId })).status,
			(await enable(flexBudget)).status,
		];
		db.update(schema.budget)
			.set({ forecastLayout: "flex", flexLayoutInitialized: true })
			.where(eq(schema.budget.id, budgetId))
			.run();
		actorRole = "viewer";
		statuses.push((await enable(flexBudget)).status);
		actorRole = "editor";
		statuses.push((await enable(flexBudget)).status);

		expect(statuses).toEqual([200, 422, 422, 403, 200]);
		const rows = (await api.getMonth(budgetId, "2026-12")).rows;
		expect(
			rows
				.filter((row) => row.rolloverActive)
				.map(({ name, priorRollover }) => ({ name, priorRollover })),
		).toEqual([{ name: "Flex Budget", priorRollover: 1500 }]);
		db.update(schema.budget)
			.set({ forecastLayout: "category" })
			.where(eq(schema.budget.id, budgetId))
			.run();
		expect(
			(await api.getMonth(budgetId, "2026-12")).rows.find(
				(row) => row.name === "Living",
			),
		).toMatchObject({ rolloverActive: true, priorRollover: 1500 });
	});

	it("rejects a malformed start month or a fractional starting balance with 400", async () => {
		const { budgetId, diningId } = seedBudget("forecast");
		const api = await loadRoutes();
		const target = { kind: "category", categoryId: diningId };

		const badMonth = await api.setRollover(budgetId, {
			target,
			enabled: true,
			startMonth: "2026-13",
		});
		const badBalance = await api.setRollover(budgetId, {
			target,
			enabled: true,
			startMonth: "2026-11",
			startBalance: 1.5,
		});

		expect([badMonth.status, badBalance.status]).toEqual([400, 400]);
	});
});
