import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode, BudgetRole } from "@/lib/contracts/common";
import type { GoalDto, GoalListResponse } from "@/lib/contracts/goals";
import { generateId } from "@/lib/id";
import { createTestDb } from "../test-utils";

type RouteHandler = (args: {
	request: Request;
	params: Record<string, string>;
}) => Promise<unknown>;

describe("Goals API routes", () => {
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
				name: "Goals API User",
				email: "goals-api@example.com",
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

	function seedBudget(mode: BudgetMode): string {
		const budgetId = generateId();
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: "Budget",
				mode,
				forecastLayout: "category",
				timezone: "UTC",
				createdBy: userId,
			})
			.run();
		return budgetId;
	}

	async function callCollection(
		method: "GET" | "POST",
		budgetId: string,
		body?: unknown,
	): Promise<Response> {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireSession: vi.fn(async () => ({ user: { id: userId } })),
			requireBudgetAccess: vi.fn(async () => ({
				user: { id: userId },
				budgetRole: actorRole,
			})),
		}));
		const mod = await import("@/routes/api/budgets/$budgetId/goals/index");
		const handlers = mod.Route.options.server?.handlers as Record<
			string,
			RouteHandler
		>;
		const res = await handlers[method]({
			request: new Request(`http://localhost/api/budgets/${budgetId}/goals`, {
				method,
				...(body !== undefined && {
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				}),
			}),
			params: { budgetId },
		});
		if (!(res instanceof Response)) throw new Error("Expected Response");
		return res;
	}

	async function callItem(
		method: "GET" | "PATCH" | "DELETE",
		budgetId: string,
		goalId: string,
		body?: unknown,
	): Promise<Response> {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireSession: vi.fn(async () => ({ user: { id: userId } })),
			requireBudgetAccess: vi.fn(async () => ({
				user: { id: userId },
				budgetRole: actorRole,
			})),
		}));
		const mod = await import("@/routes/api/budgets/$budgetId/goals/$goalId");
		const handlers = mod.Route.options.server?.handlers as Record<
			string,
			RouteHandler
		>;
		const res = await handlers[method]({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/goals/${goalId}`,
				{
					method,
					...(body !== undefined && {
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify(body),
					}),
				},
			),
			params: { budgetId, goalId },
		});
		if (!(res instanceof Response)) throw new Error("Expected Response");
		return res;
	}

	async function callReorder(
		budgetId: string,
		body: unknown,
	): Promise<Response> {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireSession: vi.fn(async () => ({ user: { id: userId } })),
			requireBudgetAccess: vi.fn(async () => ({
				user: { id: userId },
				budgetRole: actorRole,
			})),
		}));
		const mod = await import("@/routes/api/budgets/$budgetId/goals/reorder");
		const handlers = mod.Route.options.server?.handlers as Record<
			string,
			RouteHandler
		>;
		const res = await handlers.PUT({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/goals/reorder`,
				{
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				},
			),
			params: { budgetId },
		});
		if (!(res instanceof Response)) throw new Error("Expected Response");
		return res;
	}

	it("returns 422 across all Goal endpoints on Zero-Based Mode budgets", async () => {
		const zbBudgetId = seedBudget("zero_based");

		expect((await callCollection("GET", zbBudgetId)).status).toBe(422);
		expect(
			(
				await callCollection("POST", zbBudgetId, {
					name: "EF",
					targetAmount: 100_000,
					monthlyPlanned: 10_000,
				})
			).status,
		).toBe(422);
		expect((await callItem("GET", zbBudgetId, "goal-1")).status).toBe(422);
		expect(
			(await callItem("PATCH", zbBudgetId, "goal-1", { name: "Updated" }))
				.status,
		).toBe(422);
		expect((await callItem("DELETE", zbBudgetId, "goal-1")).status).toBe(422);
		expect((await callReorder(zbBudgetId, { goalIds: [] })).status).toBe(422);
	});

	it("handles Save Up Goal CRUD, reorder, and Viewer RBAC on Forecast Mode budgets", async () => {
		const budgetId = seedBudget("forecast");

		const createRes = await callCollection("POST", budgetId, {
			name: "Emergency Fund",
			targetAmount: 2_000_000,
			targetDate: "2027-06-30",
			monthlyPlanned: 50_000,
			expectedAnnualGrowthBps: 400,
		});
		expect(createRes.status).toBe(201);
		const created = (await createRes.json()) as GoalDto;
		expect(created.name).toBe("Emergency Fund");

		const secondRes = await callCollection("POST", budgetId, {
			name: "Vacation",
			targetAmount: 500_000,
			monthlyPlanned: 25_000,
		});
		expect(secondRes.status).toBe(201);
		const second = (await secondRes.json()) as GoalDto;

		const reorderRes = await callReorder(budgetId, {
			goalIds: [second.id, created.id],
		});
		expect(reorderRes.status).toBe(200);
		const reordered = (await reorderRes.json()) as GoalListResponse;
		expect(reordered.goals.map((g) => g.id)).toEqual([second.id, created.id]);

		const patchRes = await callItem("PATCH", budgetId, created.id, {
			monthlyPlanned: 75_000,
			isCompleted: true,
		});
		expect(patchRes.status).toBe(200);
		const patched = (await patchRes.json()) as GoalDto;
		expect(patched.monthlyPlanned).toBe(75_000);
		expect(patched.isCompleted).toBe(true);

		// Viewer can GET list and item, but gets 403 on writes
		actorRole = "viewer";
		const listRes = await callCollection("GET", budgetId);
		expect(listRes.status).toBe(200);
		const listed = (await listRes.json()) as GoalListResponse;
		expect(listed.totalPlannedGoals).toBe(25_000);

		expect((await callItem("GET", budgetId, created.id)).status).toBe(200);
		expect(
			(
				await callCollection("POST", budgetId, {
					name: "Denied",
					targetAmount: 100_000,
				})
			).status,
		).toBe(403);
		expect(
			(await callItem("PATCH", budgetId, created.id, { name: "Denied" }))
				.status,
		).toBe(403);
		expect(
			(await callReorder(budgetId, { goalIds: [created.id] })).status,
		).toBe(403);
		expect((await callItem("DELETE", budgetId, created.id)).status).toBe(403);

		// Owner deletes
		actorRole = "owner";
		expect((await callItem("DELETE", budgetId, second.id)).status).toBe(200);
		expect((await callItem("GET", budgetId, second.id)).status).toBe(404);
	});

	it("returns 400 on invalid Goal payloads or unknown reorder IDs and 404 on missing Goals", async () => {
		const budgetId = seedBudget("forecast");

		expect(
			(
				await callCollection("POST", budgetId, {
					name: "   ",
					targetAmount: 100_000,
				})
			).status,
		).toBe(400);
		expect(
			(
				await callCollection("POST", budgetId, {
					name: "Zero Target",
					targetAmount: 0,
				})
			).status,
		).toBe(400);
		expect(
			(
				await callCollection("POST", budgetId, {
					name: "Bad Date",
					targetAmount: 100_000,
					targetDate: "2027-99-99",
				})
			).status,
		).toBe(400);
		expect((await callReorder(budgetId, { goalIds: ["missing"] })).status).toBe(
			400,
		);
		expect(
			(await callItem("PATCH", budgetId, "missing", { name: "Nope" })).status,
		).toBe(404);
		expect((await callItem("DELETE", budgetId, "missing")).status).toBe(404);
	});

	async function callAllocationRoute(
		route: "set" | "trim",
		params: { budgetId: string; goalId: string; accountId: string },
		body?: unknown,
	): Promise<Response> {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireBudgetAccess: vi.fn(async () => ({
				user: { id: userId },
				budgetRole: actorRole,
			})),
		}));
		const mod =
			route === "set"
				? await import(
						"@/routes/api/budgets/$budgetId/goals/$goalId.allocations.$accountId"
					)
				: await import(
						"@/routes/api/budgets/$budgetId/goals/allocations.$accountId.trim"
					);
		const handlers = mod.Route.options.server?.handlers as Record<
			string,
			RouteHandler
		>;
		const method = route === "set" ? "PUT" : "POST";
		const res = await handlers[method]({
			request: new Request("http://localhost/allocation", {
				method,
				...(body !== undefined && {
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				}),
			}),
			params,
		});
		if (!(res instanceof Response)) throw new Error("Expected Response");
		return res;
	}

	it("sets Fund Allocations, reports the overflow, and trims it to fit", async () => {
		const budgetId = seedBudget("forecast");
		const { AccountService } = await import("@/lib/services/account-service");
		const open = (name: string, type: "savings" | "credit_card") =>
			new AccountService(db).create(
				budgetId,
				{ name, type, openingBalance: 100_000, openingDate: "2026-01-01" },
				"owner",
			).id;
		const accountId = open("Savings", "savings");
		const cardId = open("Visa", "credit_card");
		const goalIds: string[] = [];
		for (const name of ["First", "Second"]) {
			const res = await callCollection("POST", budgetId, {
				name,
				targetAmount: 500_000,
			});
			goalIds.push(((await res.json()) as GoalDto).id);
		}
		const [first, second] = goalIds;
		const fixed = (allocatedAmount: number) => ({
			allocationMode: "fixed_amount",
			allocatedAmount,
		});

		const setFirst = await callAllocationRoute(
			"set",
			{ budgetId, goalId: first, accountId },
			fixed(70_000),
		);
		expect(setFirst.status).toBe(200);
		await callAllocationRoute(
			"set",
			{ budgetId, goalId: second, accountId },
			{ allocationMode: "full_balance" },
		);
		const listed = (await (
			await callCollection("GET", budgetId)
		).json()) as GoalListResponse;
		expect(listed.accountAllocations).toMatchObject([
			{ accountId, allocatedTotal: 170_000, overAllocated: 70_000 },
		]);

		const target = { budgetId, goalId: second, accountId };
		expect((await callAllocationRoute("set", target, fixed(-1))).status).toBe(
			400,
		);
		expect(
			(
				await callAllocationRoute(
					"set",
					{ ...target, accountId: cardId },
					fixed(100),
				)
			).status,
		).toBe(422);
		actorRole = "viewer";
		expect((await callAllocationRoute("set", target, fixed(100))).status).toBe(
			403,
		);
		expect((await callAllocationRoute("trim", target)).status).toBe(403);

		actorRole = "editor";
		const trimmed = await callAllocationRoute("trim", target);
		expect(trimmed.status).toBe(200);
		expect(((await trimmed.json()) as GoalListResponse).goals).toMatchObject([
			{ id: first, projection: { netFunded: 70_000 } },
			{
				id: second,
				allocations: [{ allocationMode: "fixed_amount", amount: 30_000 }],
				projection: { netFunded: 30_000 },
			},
		]);

		const zeroBased = { ...target, budgetId: seedBudget("zero_based") };
		expect(
			(await callAllocationRoute("set", zeroBased, fixed(100))).status,
		).toBe(422);
		expect((await callAllocationRoute("trim", zeroBased)).status).toBe(422);
	});

	async function callLiabilityRoute(
		route: "tracking" | "resolve",
		params: { budgetId: string; goalId: string; accountId: string },
		body: unknown,
	): Promise<Response> {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireBudgetAccess: vi.fn(async () => ({
				user: { id: userId },
				budgetRole: actorRole,
			})),
		}));
		const mod =
			route === "tracking"
				? await import(
						"@/routes/api/budgets/$budgetId/goals/$goalId.liabilities.$accountId.tracking"
					)
				: await import(
						"@/routes/api/budgets/$budgetId/goals/$goalId.liabilities.$accountId.resolve"
					);
		const handlers = mod.Route.options.server?.handlers as Record<
			string,
			RouteHandler
		>;
		const method = route === "tracking" ? "PUT" : "POST";
		const res = await handlers[method]({
			request: new Request("http://localhost/liability", {
				method,
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			}),
			params,
		});
		if (!(res instanceof Response)) throw new Error("Expected Response");
		return res;
	}

	it("creates a Pay Down Goal, switches its tracking, and guards mode, role and input", async () => {
		const budgetId = seedBudget("forecast");
		const { AccountService } = await import("@/lib/services/account-service");
		const accountId = new AccountService(db).create(
			budgetId,
			{
				name: "Visa",
				type: "credit_card",
				openingBalance: -100_000,
				openingDate: "2026-01-01",
			},
			"owner",
		).id;
		const draft = {
			kind: "pay_down",
			name: "Card Freedom",
			liabilities: [{ accountId, minimumPayment: 5_000 }],
		};
		for (const [body, code] of [
			[{ ...draft, monthlyPlanned: 4_999 }, 422],
			[{ ...draft, liabilities: [] }, 400],
			[{ ...draft, targetAmount: 100_000 }, 400],
		] as const) {
			expect((await callCollection("POST", budgetId, body)).status).toBe(code);
		}
		const created = await callCollection("POST", budgetId, draft);
		expect(created.status).toBe(201);
		const { id: goalId } = (await created.json()) as GoalDto;
		const target = { budgetId, goalId, accountId };

		const switched = await callLiabilityRoute("tracking", target, {
			trackingPath: "unplanned",
		});
		expect(switched.status).toBe(200);
		expect(((await switched.json()) as GoalListResponse).goals).toMatchObject([
			{ monthlyPlanned: 0, liabilities: [{ trackingPath: "unplanned" }] },
		]);

		const resolution = { resolution: "use_pay_down_goal" };
		for (const [route, params, body, code] of [
			["tracking", target, { trackingPath: "both" }, 400],
			["resolve", target, resolution, 409],
			["resolve", { ...target, goalId: "missing" }, resolution, 404],
			[
				"tracking",
				{ ...target, accountId: "missing" },
				{ trackingPath: "unplanned" },
				404,
			],
		] as const) {
			expect((await callLiabilityRoute(route, params, body)).status).toBe(code);
		}

		const zeroBased = { ...target, budgetId: seedBudget("zero_based") };
		expect(
			(await callCollection("POST", zeroBased.budgetId, draft)).status,
		).toBe(422);
		const tracking = { trackingPath: "unplanned" };
		for (const [params, role, code] of [
			[zeroBased, "owner", 422],
			[target, "viewer", 403],
		] as const) {
			actorRole = role;
			expect(
				(await callLiabilityRoute("tracking", params, tracking)).status,
			).toBe(code);
			expect(
				(await callLiabilityRoute("resolve", params, resolution)).status,
			).toBe(code);
		}
	});
});
