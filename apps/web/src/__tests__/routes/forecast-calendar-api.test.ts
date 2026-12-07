import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode, BudgetRole } from "@/lib/contracts/common";
import type { ForecastYearlyCalendar } from "@/lib/contracts/forecast";
import { generateId } from "@/lib/id";
import { createTestDb } from "../test-utils";

type RouteHandler = (args: {
	request: Request;
	params: Record<string, string>;
}) => Promise<unknown>;

describe("Forecast Yearly Budget Calendar API", () => {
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

	function seedBudget(mode: BudgetMode): string {
		const budgetId = generateId();
		const groupId = generateId();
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
			.values({ id: groupId, budgetId, name: "Living", kind: "expense" })
			.run();
		db.insert(schema.category)
			.values({ id: generateId(), groupId, name: "Rent" })
			.run();
		return budgetId;
	}

	async function getCalendar(
		budgetId: string,
		query: string,
	): Promise<Response> {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireSession: vi.fn(async () => ({ user: { id: userId } })),
			requireBudgetAccess: vi.fn(async () => ({
				user: { id: userId },
				budgetRole: actorRole,
			})),
		}));
		const routeModule = await import(
			"@/routes/api/budgets/$budgetId/forecast/calendar"
		);
		const handlers = routeModule.Route.options.server?.handlers as
			| Record<string, RouteHandler>
			| undefined;
		const handler = handlers?.GET;
		if (!handler) throw new Error("Missing GET route handler");
		const res = await handler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/forecast/calendar${query}`,
			),
			params: { budgetId },
		});
		if (!(res instanceof Response)) throw new Error("Expected Response");
		return res;
	}

	it("lets a Viewer read the 12 months of a year", async () => {
		actorRole = "viewer";
		const budgetId = seedBudget("forecast");

		const res = await getCalendar(budgetId, "?year=2027");

		expect(res.status).toBe(200);
		const body = (await res.json()) as ForecastYearlyCalendar;
		expect(body.year).toBe(2027);
		expect(body.layout).toBe("category");
		expect(body.months.map((m) => m.month)).toEqual([
			"2027-01",
			"2027-02",
			"2027-03",
			"2027-04",
			"2027-05",
			"2027-06",
			"2027-07",
			"2027-08",
			"2027-09",
			"2027-10",
			"2027-11",
			"2027-12",
		]);
		expect(body.rows.map((row) => row.name)).toEqual(["Rent"]);
	});

	it("returns 422 on a Zero-Based Mode budget", async () => {
		const budgetId = seedBudget("zero_based");

		const res = await getCalendar(budgetId, "?year=2027");

		expect(res.status).toBe(422);
	});

	it("rejects a missing or malformed year with 400", async () => {
		const budgetId = seedBudget("forecast");

		for (const query of ["", "?year=27", "?year=2027-01", "?year=0000"]) {
			expect((await getCalendar(budgetId, query)).status).toBe(400);
		}
	});
});
