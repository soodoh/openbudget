import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type {
	BudgetMode,
	BudgetRole,
	ForecastLayout,
} from "@/lib/contracts/common";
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

	function seedBudget(
		mode: BudgetMode,
		forecastLayout: ForecastLayout = "category",
	): {
		budgetId: string;
		rentId: string;
	} {
		const budgetId = generateId();
		const groupId = generateId();
		const rentId = generateId();
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: "Budget",
				mode,
				forecastLayout,
				createdBy: userId,
			})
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
		const [monthRoute, plansRoute, previewRoute, layoutRoute, bucketRoute] =
			await Promise.all([
				import("@/routes/api/budgets/$budgetId/forecast/month"),
				import("@/routes/api/budgets/$budgetId/forecast/plans"),
				import("@/routes/api/budgets/$budgetId/forecast/plans.preview"),
				import("@/routes/api/budgets/$budgetId/forecast/layout"),
				import("@/routes/api/budgets/$budgetId/forecast/flex-buckets"),
			]);
		const getMonth = getHandler(monthRoute, "GET");
		const putPlan = getHandler(plansRoute, "PUT");
		const postPreview = getHandler(previewRoute, "POST");
		const putLayout = getHandler(layoutRoute, "PUT");
		const putBucket = getHandler(bucketRoute, "PUT");
		return {
			setLayout: (budgetId: string, body: unknown) =>
				call(
					putLayout,
					`http://localhost/api/budgets/${budgetId}/forecast/layout`,
					"PUT",
					budgetId,
					body,
				),
			setFlexBucket: (budgetId: string, body: unknown) =>
				call(
					putBucket,
					`http://localhost/api/budgets/${budgetId}/forecast/flex-buckets`,
					"PUT",
					budgetId,
					body,
				),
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
			previewPlanned: (budgetId: string, body: unknown) =>
				call(
					postPreview,
					`http://localhost/api/budgets/${budgetId}/forecast/plans/preview`,
					"POST",
					budgetId,
					body,
				),
		};
	}

	it("lets an Editor switch to Flex Layout, move Rent to Fixed, and set the Flex Budget", async () => {
		const { budgetId, rentId } = seedBudget("forecast");
		actorRole = "editor";
		const api = await loadRoutes();

		const layout = await api.setLayout(budgetId, { layout: "flex" });
		const bucket = await api.setFlexBucket(budgetId, {
			target: { kind: "category", categoryId: rentId },
			bucket: "fixed",
		});
		const flexBudget = await api.setPlanned(budgetId, {
			target: { kind: "flex_budget" },
			month: "2026-03",
			amount: 60000,
		});

		expect(layout.status).toBe(200);
		expect(await layout.json()).toEqual({
			layout: "flex",
			seededFlexBudget: null,
		});
		expect(bucket.status).toBe(200);
		expect(flexBudget.status).toBe(200);
		const body = (await (
			await api.getMonth(budgetId, "2026-03")
		).json()) as ForecastMonthSummary;
		expect(body.layout).toBe("flex");
		expect(
			body.rows.map(({ name, flexBucket, planned }) => ({
				name,
				flexBucket,
				planned,
			})),
		).toEqual([
			{ name: "Rent", flexBucket: "fixed", planned: 0 },
			{ name: "Flex Budget", flexBucket: "flex", planned: 60000 },
		]);
	});

	it("returns 422 for layout, Flex Bucket, and Flex Budget writes on a Zero-Based Mode budget and 403 for a Viewer", async () => {
		const zeroBased = seedBudget("zero_based", "flex");
		const forecast = seedBudget("forecast", "flex");
		const api = await loadRoutes();
		const writes = (budget: { budgetId: string; rentId: string }) => [
			api.setLayout(budget.budgetId, { layout: "category" }),
			api.setFlexBucket(budget.budgetId, {
				target: { kind: "category", categoryId: budget.rentId },
				bucket: "fixed",
			}),
			api.setPlanned(budget.budgetId, {
				target: { kind: "flex_budget" },
				month: "2026-03",
				amount: 60000,
			}),
		];

		const unavailable = await Promise.all(writes(zeroBased));
		actorRole = "viewer";
		const forbidden = await Promise.all(writes(forecast));

		expect(unavailable.map((res) => res.status)).toEqual([422, 422, 422]);
		expect(forbidden.map((res) => res.status)).toEqual([403, 403, 403]);
		const body = (await (
			await api.getMonth(forecast.budgetId, "2026-03")
		).json()) as ForecastMonthSummary;
		expect(body.layout).toBe("flex");
		expect(body.rows).toEqual([
			expect.objectContaining({ name: "Flex Budget", planned: 0 }),
		]);
	});

	it("rejects an unknown layout or Flex Bucket with 400", async () => {
		const { budgetId, rentId } = seedBudget("forecast");
		const api = await loadRoutes();

		const layout = await api.setLayout(budgetId, { layout: "grid" });
		const bucket = await api.setFlexBucket(budgetId, {
			target: { kind: "category", categoryId: rentId },
			bucket: "weekly",
		});

		expect(layout.status).toBe(400);
		expect(bucket.status).toBe(400);
	});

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

	it("previews and applies Planned to future months for an Editor", async () => {
		const { budgetId, rentId } = seedBudget("forecast");
		actorRole = "editor";
		const api = await loadRoutes();
		const target = { kind: "category", categoryId: rentId };
		await api.setPlanned(budgetId, {
			target,
			month: "2026-04",
			amount: 150000,
		});
		const body = {
			target,
			month: "2026-03",
			amount: 160000,
			applyToFuture: true,
		};

		const preview = await api.previewPlanned(budgetId, body);
		expect(preview.status).toBe(200);
		expect(await preview.json()).toEqual({
			overwrittenMonths: {
				count: 1,
				months: [{ month: "2026-04", onward: false }],
			},
		});

		const put = await api.setPlanned(budgetId, body);
		expect(put.status).toBe(200);
		const rentPlanned = async (month: string) => {
			const summary = (await (
				await api.getMonth(budgetId, month)
			).json()) as ForecastMonthSummary;
			return summary.rows[0]?.planned;
		};
		expect(await rentPlanned("2026-02")).toBe(0);
		expect(await rentPlanned("2026-04")).toBe(160000);
		expect(await rentPlanned("2031-11")).toBe(160000);
	});

	it("returns 422 for the Planned preview on a Zero-Based Mode budget and 403 for a Viewer", async () => {
		const zeroBased = seedBudget("zero_based");
		const forecast = seedBudget("forecast");
		const api = await loadRoutes();
		const body = (rentId: string) => ({
			target: { kind: "category", categoryId: rentId },
			month: "2026-03",
			amount: 160000,
			applyToFuture: true,
		});

		const unavailable = await api.previewPlanned(
			zeroBased.budgetId,
			body(zeroBased.rentId),
		);
		actorRole = "viewer";
		const forbidden = await api.previewPlanned(
			forecast.budgetId,
			body(forecast.rentId),
		);
		const forbiddenApply = await api.setPlanned(
			forecast.budgetId,
			body(forecast.rentId),
		);

		expect(unavailable.status).toBe(422);
		expect(forbidden.status).toBe(403);
		expect(forbiddenApply.status).toBe(403);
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
