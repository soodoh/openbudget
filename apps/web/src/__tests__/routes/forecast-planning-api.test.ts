import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type {
	BudgetMode,
	BudgetRole,
	ForecastLayout,
} from "@/lib/contracts/common";
import type {
	ForecastMonthSummary,
	ForecastStructure,
} from "@/lib/contracts/forecast";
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
		groupId: string;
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
		return { budgetId, groupId, rentId };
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
		const [
			monthRoute,
			structureRoute,
			plansRoute,
			previewRoute,
			layoutRoute,
			bucketRoute,
			scopeRoute,
			quickFillRoute,
			quickFillPreviewRoute,
			rolloverRoute,
		] = await Promise.all([
			import("@/routes/api/budgets/$budgetId/forecast/month"),
			import("@/routes/api/budgets/$budgetId/forecast/structure"),
			import("@/routes/api/budgets/$budgetId/forecast/plans"),
			import("@/routes/api/budgets/$budgetId/forecast/plans.preview"),
			import("@/routes/api/budgets/$budgetId/forecast/layout"),
			import("@/routes/api/budgets/$budgetId/forecast/flex-buckets"),
			import("@/routes/api/budgets/$budgetId/forecast/budgeting-scope"),
			import("@/routes/api/budgets/$budgetId/forecast/quick-fill"),
			import("@/routes/api/budgets/$budgetId/forecast/quick-fill.preview"),
			import("@/routes/api/budgets/$budgetId/forecast/rollover"),
		]);
		const getMonth = getHandler(monthRoute, "GET");
		const getStructure = getHandler(structureRoute, "GET");
		const putPlan = getHandler(plansRoute, "PUT");
		const postPreview = getHandler(previewRoute, "POST");
		const putLayout = getHandler(layoutRoute, "PUT");
		const putBucket = getHandler(bucketRoute, "PUT");
		const putScope = getHandler(scopeRoute, "PUT");
		const postQuickFill = getHandler(quickFillRoute, "POST");
		const postQuickFillPreview = getHandler(quickFillPreviewRoute, "POST");
		const putRollover = getHandler(rolloverRoute, "PUT");
		return {
			getStructure: (budgetId: string, query = "") =>
				call(
					getStructure,
					`http://localhost/api/budgets/${budgetId}/forecast/structure${query}`,
					"GET",
					budgetId,
				),
			setRollover: (budgetId: string, body: unknown) =>
				call(
					putRollover,
					`http://localhost/api/budgets/${budgetId}/forecast/rollover`,
					"PUT",
					budgetId,
					body,
				),
			quickFill: (budgetId: string, body: unknown) =>
				call(
					postQuickFill,
					`http://localhost/api/budgets/${budgetId}/forecast/quick-fill`,
					"POST",
					budgetId,
					body,
				),
			previewQuickFill: (budgetId: string, body: unknown) =>
				call(
					postQuickFillPreview,
					`http://localhost/api/budgets/${budgetId}/forecast/quick-fill/preview`,
					"POST",
					budgetId,
					body,
				),
			setBudgetingScope: (budgetId: string, body: unknown) =>
				call(
					putScope,
					`http://localhost/api/budgets/${budgetId}/forecast/budgeting-scope`,
					"PUT",
					budgetId,
					body,
				),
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

	it("lets an Editor budget a group By Group with its own Planned and Flex Bucket", async () => {
		const { budgetId, groupId } = seedBudget("forecast", "flex");
		actorRole = "editor";
		const api = await loadRoutes();
		const target = { kind: "category_group", groupId };
		await api.setPlanned(budgetId, {
			target,
			month: "2026-05",
			amount: 25000,
		});
		const edit = {
			target,
			month: "2026-03",
			amount: 20000,
			applyToFuture: true,
		};

		const scope = await api.setBudgetingScope(budgetId, {
			groupId,
			scope: "by_group",
		});
		const bucket = await api.setFlexBucket(budgetId, {
			target,
			bucket: "fixed",
		});
		const preview = await api.previewPlanned(budgetId, edit);
		const put = await api.setPlanned(budgetId, edit);

		expect(scope.status).toBe(200);
		expect(await scope.json()).toEqual({ groupId, scope: "by_group" });
		expect(bucket.status).toBe(200);
		expect(await preview.json()).toEqual({
			overwrittenMonths: {
				count: 1,
				months: [{ month: "2026-05", onward: false }],
			},
		});
		expect(put.status).toBe(200);
		const rows = async (month: string) =>
			(
				(await (
					await api.getMonth(budgetId, month)
				).json()) as ForecastMonthSummary
			).rows.map(({ target, name, flexBucket, planned }) => ({
				target,
				name,
				flexBucket,
				planned,
			}));
		expect(await rows("2026-05")).toEqual([
			{ target, name: "Living", flexBucket: "fixed", planned: 20000 },
			{
				target: { kind: "flex_budget" },
				name: "Flex Budget",
				flexBucket: "flex",
				planned: 0,
			},
		]);
	});

	it("returns 422 for group budgeting writes on a Zero-Based Mode budget or an income group, and 403 for a Viewer", async () => {
		const zeroBased = seedBudget("zero_based");
		const forecast = seedBudget("forecast");
		const incomeGroupId = generateId();
		db.insert(schema.categoryGroup)
			.values({
				id: incomeGroupId,
				budgetId: forecast.budgetId,
				name: "Income",
				kind: "income",
			})
			.run();
		const api = await loadRoutes();
		const writes = (budgetId: string, groupId: string) => {
			const target = { kind: "category_group", groupId };
			return [
				api.setBudgetingScope(budgetId, { groupId, scope: "by_group" }),
				api.setFlexBucket(budgetId, { target, bucket: "fixed" }),
				api.setPlanned(budgetId, { target, month: "2026-03", amount: 100 }),
			];
		};

		const unavailable = await Promise.all(
			writes(zeroBased.budgetId, zeroBased.groupId),
		);
		const income = await Promise.all(writes(forecast.budgetId, incomeGroupId));
		const badScope = await api.setBudgetingScope(forecast.budgetId, {
			groupId: forecast.groupId,
			scope: "by_tag",
		});
		actorRole = "viewer";
		const forbidden = await Promise.all(
			writes(forecast.budgetId, forecast.groupId),
		);

		expect(unavailable.map((res) => res.status)).toEqual([422, 422, 422]);
		expect(income.map((res) => res.status)).toEqual([422, 422, 422]);
		expect(badScope.status).toBe(400);
		expect(forbidden.map((res) => res.status)).toEqual([403, 403, 403]);
		const body = (await (
			await api.getMonth(forecast.budgetId, "2026-03")
		).json()) as ForecastMonthSummary;
		expect(body.rows).toEqual([
			expect.objectContaining({
				target: { kind: "category", categoryId: forecast.rentId },
				planned: 0,
			}),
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

	it("previews and applies a bulk Quick-Fill for an Editor", async () => {
		const { budgetId, rentId } = seedBudget("forecast");
		actorRole = "editor";
		const api = await loadRoutes();
		const target = { kind: "category", categoryId: rentId };
		await api.setPlanned(budgetId, {
			target,
			month: "2026-02",
			amount: 150000,
		});
		const body = { month: "2026-03", source: "last_month_planned" };
		const expected = {
			month: "2026-03",
			source: "last_month_planned",
			applyToFuture: false,
			rows: [
				{
					target,
					name: "Rent",
					currentPlanned: 0,
					planned: 150000,
					overwrittenMonths: { count: 0, months: [] },
				},
			],
		};

		const preview = await api.previewQuickFill(budgetId, body);
		expect(preview.status).toBe(200);
		expect(await preview.json()).toEqual(expected);
		const unsaved = (await (
			await api.getMonth(budgetId, "2026-03")
		).json()) as ForecastMonthSummary;
		expect(unsaved.rows[0]?.planned).toBe(0);

		const apply = await api.quickFill(budgetId, body);
		expect(apply.status).toBe(200);
		expect(await apply.json()).toEqual(expected);
		const saved = (await (
			await api.getMonth(budgetId, "2026-03")
		).json()) as ForecastMonthSummary;
		expect(saved.rows[0]?.planned).toBe(150000);
	});

	it("returns 422 for Quick-Fill on a Zero-Based Mode budget, 403 for a Viewer, and 400 for an unknown source", async () => {
		const zeroBased = seedBudget("zero_based");
		const forecast = seedBudget("forecast");
		const api = await loadRoutes();
		const body = { month: "2026-03", source: "last_month_actual" };

		const unavailable = await api.previewQuickFill(zeroBased.budgetId, body);
		const unavailableApply = await api.quickFill(zeroBased.budgetId, body);
		const malformed = await api.quickFill(forecast.budgetId, {
			month: "2026-03",
			source: "next_month_planned",
		});
		actorRole = "viewer";
		const forbidden = await api.previewQuickFill(forecast.budgetId, body);
		const forbiddenApply = await api.quickFill(forecast.budgetId, body);

		expect(unavailable.status).toBe(422);
		expect(unavailableApply.status).toBe(422);
		expect(malformed.status).toBe(400);
		expect(forbidden.status).toBe(403);
		expect(forbiddenApply.status).toBe(403);
	});

	it("returns Budget structure, Rollover settings, and visible/hidden Flex-bucket rows for a Viewer, and 422 on Zero-Based Mode", async () => {
		const zeroBased = seedBudget("zero_based");
		const { budgetId, groupId, rentId } = seedBudget("forecast", "flex");
		const accountId = generateId();
		const diningId = generateId();
		const hiddenSnacksId = generateId();
		const hiddenIdleFlexId = generateId();
		db.insert(schema.financialAccount)
			.values({
				id: accountId,
				budgetId,
				name: "Checking",
				type: "checking",
			})
			.run();
		db.insert(schema.category)
			.values([
				{ id: diningId, groupId, name: "Dining", sortOrder: 1 },
				{
					id: hiddenSnacksId,
					groupId,
					name: "Hidden Snacks",
					sortOrder: 2,
					isHidden: true,
				},
				{
					id: hiddenIdleFlexId,
					groupId,
					name: "Hidden Idle Flex",
					sortOrder: 3,
					isHidden: true,
				},
			])
			.run();
		db.insert(schema.transaction)
			.values({
				id: generateId(),
				accountId,
				date: "2026-03-10",
				amount: -1800,
				categoryId: hiddenSnacksId,
			})
			.run();
		const api = await loadRoutes();
		await api.setFlexBucket(budgetId, {
			target: { kind: "category", categoryId: rentId },
			bucket: "fixed",
		});
		await api.setRollover(budgetId, {
			target: { kind: "category", categoryId: rentId },
			enabled: true,
			startMonth: "2026-02",
			startBalance: 4500,
		});
		await api.setPlanned(budgetId, {
			target: { kind: "category", categoryId: diningId },
			month: "2026-03",
			amount: 25000,
		});
		await api.setPlanned(budgetId, {
			target: { kind: "category", categoryId: hiddenIdleFlexId },
			month: "2026-03",
			amount: 10000,
		});

		expect((await api.getStructure(zeroBased.budgetId)).status).toBe(422);
		expect((await api.getStructure(budgetId, "?month=2026-13")).status).toBe(
			400,
		);

		actorRole = "viewer";
		const res = await api.getStructure(budgetId, "?month=2026-03");
		expect(res.status).toBe(200);
		const body = (await res.json()) as ForecastStructure;
		expect(body.currency).toBe("USD");
		expect(body.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(body.groups).toEqual([
			{
				id: groupId,
				name: "Living",
				kind: "expense",
				isHidden: false,
				budgetingScope: "by_category",
				flexBucket: "flex",
				categories: [
					{
						id: rentId,
						groupId,
						name: "Rent",
						isHidden: false,
						flexBucket: "fixed",
					},
					{
						id: diningId,
						groupId,
						name: "Dining",
						isHidden: false,
						flexBucket: "flex",
					},
					{
						id: hiddenSnacksId,
						groupId,
						name: "Hidden Snacks",
						isHidden: true,
						flexBucket: "flex",
					},
					{
						id: hiddenIdleFlexId,
						groupId,
						name: "Hidden Idle Flex",
						isHidden: true,
						flexBucket: "flex",
					},
				],
			},
		]);
		expect(body.rolloverSettings[`category:${rentId}`]).toEqual({
			enabled: true,
			startMonth: "2026-02",
			startBalance: 4500,
			disabledFromMonth: null,
			earlierPeriods: [],
		});
		expect(body.flexRows).toEqual([
			expect.objectContaining({
				target: { kind: "category", categoryId: diningId },
				name: "Dining",
				flexBucket: "flex",
				planned: 25000,
				actual: 0,
			}),
		]);
		expect(body.hiddenFlexRows).toEqual([
			expect.objectContaining({
				target: { kind: "category", categoryId: hiddenSnacksId },
				name: "Hidden Snacks",
				flexBucket: "flex",
				actual: 1800,
			}),
		]);
	});
});
