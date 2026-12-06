import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { GridData } from "@/lib/contracts/budget";
import type { BudgetRole } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import { createTestDb } from "../test-utils";

type RouteHandler = (args: {
	request: Request;
	params: Record<string, string>;
}) => Promise<unknown>;

function getHandler(
	routeModule: {
		Route: { options: { server?: { handlers?: unknown } } };
	},
	method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
): RouteHandler {
	const handlers = routeModule.Route.options.server?.handlers;
	if (!handlers || typeof handlers === "function") {
		throw new Error(`Missing route handlers for ${method}`);
	}
	const handler = (handlers as Record<string, unknown>)[method];
	if (typeof handler !== "function") {
		throw new Error(`Missing ${method} route handler`);
	}
	return handler as RouteHandler;
}

async function callJson(
	handler: RouteHandler,
	url: string,
	method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
	params: Record<string, string>,
	body?: unknown,
): Promise<Response> {
	const res = await handler({
		request: new Request(url, {
			method,
			body: body === undefined ? undefined : JSON.stringify(body),
		}),
		params,
	});
	if (!(res instanceof Response)) {
		throw new Error("Expected Response");
	}
	return res;
}

describe("mode-isolated planning guards and credit card API routes", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let zbBudgetId: string;
	let forecastBudgetId: string;
	let actorRole: BudgetRole;

	beforeEach(() => {
		vi.resetModules();
		actorRole = "owner";
		db = createTestDb();
		userId = generateId();
		zbBudgetId = generateId();
		forecastBudgetId = generateId();
		const now = new Date();

		db.insert(schema.user)
			.values({
				id: userId,
				name: "API User",
				email: "api@example.com",
				emailVerified: false,
				createdAt: now,
				updatedAt: now,
			})
			.run();

		db.insert(schema.budget)
			.values([
				{
					id: zbBudgetId,
					name: "Zero-Based Budget",
					currency: "USD",
					mode: "zero_based",
					createdBy: userId,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: forecastBudgetId,
					name: "Forecast Budget",
					currency: "USD",
					mode: "forecast",
					createdBy: userId,
					createdAt: now,
					updatedAt: now,
				},
			])
			.run();
		db.insert(schema.budgetMember)
			.values(
				[zbBudgetId, forecastBudgetId].map((budgetId) => ({
					id: generateId(),
					budgetId,
					userId,
					role: "owner",
				})),
			)
			.run();
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	async function loadHandlers() {
		const requireSession = vi.fn(async () => ({ user: { id: userId } }));
		const requireBudgetAccess = vi.fn(async () => ({
			user: { id: userId },
			budgetRole: actorRole,
		}));
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireSession,
			requireBudgetAccess,
		}));

		const [
			groupsRoute,
			categoriesRoute,
			categoryDetailRoute,
			categoryMoveRoute,
			gridAssignRoute,
			gridBatchAssignRoute,
			gridMoveMoneyRoute,
			autoAssignPreviewRoute,
			autoAssignApplyRoute,
			targetDetailRoute,
			targetIndexRoute,
			targetSnoozeRoute,
			gridRoute,
			accountsRoute,
			accountDetailRoute,
		] = await Promise.all([
			import("@/routes/api/budgets/$budgetId/categories/groups/index"),
			import("@/routes/api/budgets/$budgetId/categories/index"),
			import("@/routes/api/budgets/$budgetId/categories/$categoryId"),
			import("@/routes/api/budgets/$budgetId/categories/$categoryId.move"),
			import("@/routes/api/budgets/$budgetId/grid.assign"),
			import("@/routes/api/budgets/$budgetId/grid.batch-assign"),
			import("@/routes/api/budgets/$budgetId/grid.move-money"),
			import("@/routes/api/budgets/$budgetId/auto-assign/preview"),
			import("@/routes/api/budgets/$budgetId/auto-assign/apply"),
			import("@/routes/api/budgets/$budgetId/targets/$categoryId"),
			import("@/routes/api/budgets/$budgetId/targets/index"),
			import(
				"@/routes/api/budgets/$budgetId/targets/$categoryId.snooze.$month"
			),
			import("@/routes/api/budgets/$budgetId/grid"),
			import("@/routes/api/budgets/$budgetId/accounts/index"),
			import("@/routes/api/budgets/$budgetId/accounts/$accountId"),
		]);

		return {
			createGroup: getHandler(groupsRoute, "POST"),
			createCategory: getHandler(categoriesRoute, "POST"),
			updateCategory: getHandler(categoryDetailRoute, "PATCH"),
			moveCategory: getHandler(categoryMoveRoute, "PUT"),
			assignMoney: getHandler(gridAssignRoute, "PUT"),
			batchAssign: getHandler(gridBatchAssignRoute, "POST"),
			moveMoney: getHandler(gridMoveMoneyRoute, "POST"),
			autoAssignPreview: getHandler(autoAssignPreviewRoute, "POST"),
			autoAssignApply: getHandler(autoAssignApplyRoute, "POST"),
			listTargets: getHandler(targetIndexRoute, "GET"),
			upsertTarget: getHandler(targetDetailRoute, "PUT"),
			deleteTarget: getHandler(targetDetailRoute, "DELETE"),
			snoozeTarget: getHandler(targetSnoozeRoute, "PUT"),
			unsnoozeTarget: getHandler(targetSnoozeRoute, "DELETE"),
			readGrid: getHandler(gridRoute, "GET"),
			createAccount: getHandler(accountsRoute, "POST"),
			updateAccount: getHandler(accountDetailRoute, "PATCH"),
		};
	}

	it("enforces Category Group kind, linkedAccountId, and cross-kind move guards with 422", async () => {
		const h = await loadHandlers();

		const zbIncomeRes = await callJson(
			h.createGroup,
			`http://localhost/api/budgets/${zbBudgetId}/categories/groups`,
			"POST",
			{ budgetId: zbBudgetId },
			{ name: "Income", kind: "income" },
		);
		expect(zbIncomeRes.status).toBe(422);

		const forecastIncomeRes = await callJson(
			h.createGroup,
			`http://localhost/api/budgets/${forecastBudgetId}/categories/groups`,
			"POST",
			{ budgetId: forecastBudgetId },
			{ name: "Income", kind: "income" },
		);
		expect(forecastIncomeRes.status).toBe(201);
		const forecastIncome = await forecastIncomeRes.json();
		expect(forecastIncome).toMatchObject({ name: "Income", kind: "income" });

		const forecastExpenseRes = await callJson(
			h.createGroup,
			`http://localhost/api/budgets/${forecastBudgetId}/categories/groups`,
			"POST",
			{ budgetId: forecastBudgetId },
			{ name: "Bills", kind: "expense" },
		);
		expect(forecastExpenseRes.status).toBe(201);
		const forecastExpense = await forecastExpenseRes.json();
		expect(forecastExpense).toMatchObject({ name: "Bills", kind: "expense" });

		const forecastCcGroupRes = await callJson(
			h.createGroup,
			`http://localhost/api/budgets/${forecastBudgetId}/categories/groups`,
			"POST",
			{ budgetId: forecastBudgetId },
			{ name: "Credit Card Payments", kind: "cc_payment" },
		);
		expect(forecastCcGroupRes.status).toBe(422);

		const forecastCardRes = await callJson(
			h.createAccount,
			`http://localhost/api/budgets/${forecastBudgetId}/accounts`,
			"POST",
			{ budgetId: forecastBudgetId },
			{ name: "Forecast Visa", type: "credit_card" },
		);
		expect(forecastCardRes.status).toBe(201);
		const forecastCard = await forecastCardRes.json();

		const linkOnCreateRes = await callJson(
			h.createCategory,
			`http://localhost/api/budgets/${forecastBudgetId}/categories`,
			"POST",
			{ budgetId: forecastBudgetId },
			{
				groupId: forecastExpense.id,
				name: "Visa Payment",
				linkedAccountId: forecastCard.id,
			},
		);
		expect(linkOnCreateRes.status).toBe(422);

		const paycheckRes = await callJson(
			h.createCategory,
			`http://localhost/api/budgets/${forecastBudgetId}/categories`,
			"POST",
			{ budgetId: forecastBudgetId },
			{ groupId: forecastIncome.id, name: "Paycheck" },
		);
		expect(paycheckRes.status).toBe(201);
		const paycheck = await paycheckRes.json();

		const linkOnUpdateRes = await callJson(
			h.updateCategory,
			`http://localhost/api/budgets/${forecastBudgetId}/categories/${paycheck.id}`,
			"PATCH",
			{ budgetId: forecastBudgetId, categoryId: paycheck.id },
			{ linkedAccountId: forecastCard.id },
		);
		expect(linkOnUpdateRes.status).toBe(422);

		const crossKindMoveRes = await callJson(
			h.moveCategory,
			`http://localhost/api/budgets/${forecastBudgetId}/categories/${paycheck.id}/move`,
			"PUT",
			{ budgetId: forecastBudgetId, categoryId: paycheck.id },
			{ targetGroupId: forecastExpense.id, sortOrder: 0 },
		);
		expect(crossKindMoveRes.status).toBe(422);
	});

	it("rejects all Zero-Based planning API endpoints with 422 on Forecast Mode budgets", async () => {
		const h = await loadHandlers();

		const groupRes = await callJson(
			h.createGroup,
			`http://localhost/api/budgets/${forecastBudgetId}/categories/groups`,
			"POST",
			{ budgetId: forecastBudgetId },
			{ name: "Bills", kind: "expense" },
		);
		const group = await groupRes.json();

		const rentRes = await callJson(
			h.createCategory,
			`http://localhost/api/budgets/${forecastBudgetId}/categories`,
			"POST",
			{ budgetId: forecastBudgetId },
			{ groupId: group.id, name: "Rent" },
		);
		const rent = await rentRes.json();

		const utilitiesRes = await callJson(
			h.createCategory,
			`http://localhost/api/budgets/${forecastBudgetId}/categories`,
			"POST",
			{ budgetId: forecastBudgetId },
			{ groupId: group.id, name: "Utilities" },
		);
		const utilities = await utilitiesRes.json();

		const assignRes = await callJson(
			h.assignMoney,
			`http://localhost/api/budgets/${forecastBudgetId}/grid/assign`,
			"PUT",
			{ budgetId: forecastBudgetId },
			{ categoryId: rent.id, month: "2026-03", amount: 150000 },
		);
		expect(assignRes.status).toBe(422);

		const batchRes = await callJson(
			h.batchAssign,
			`http://localhost/api/budgets/${forecastBudgetId}/grid/batch-assign`,
			"POST",
			{ budgetId: forecastBudgetId },
			{
				month: "2026-03",
				changes: [{ categoryId: rent.id, before: 0, after: 150000 }],
			},
		);
		expect(batchRes.status).toBe(422);

		const moveMoneyRes = await callJson(
			h.moveMoney,
			`http://localhost/api/budgets/${forecastBudgetId}/grid/move-money`,
			"POST",
			{ budgetId: forecastBudgetId },
			{
				fromCategoryId: rent.id,
				toCategoryId: utilities.id,
				month: "2026-03",
				amount: 5000,
			},
		);
		expect(moveMoneyRes.status).toBe(422);

		const previewRes = await callJson(
			h.autoAssignPreview,
			`http://localhost/api/budgets/${forecastBudgetId}/auto-assign/preview`,
			"POST",
			{ budgetId: forecastBudgetId },
			{ month: "2026-03", strategy: "underfunded" },
		);
		expect(previewRes.status).toBe(422);

		const applyRes = await callJson(
			h.autoAssignApply,
			`http://localhost/api/budgets/${forecastBudgetId}/auto-assign/apply`,
			"POST",
			{ budgetId: forecastBudgetId },
			{
				month: "2026-03",
				changes: [{ categoryId: rent.id, before: 0, after: 150000 }],
			},
		);
		expect(applyRes.status).toBe(422);

		const upsertTargetRes = await callJson(
			h.upsertTarget,
			`http://localhost/api/budgets/${forecastBudgetId}/targets/${rent.id}`,
			"PUT",
			{ budgetId: forecastBudgetId, categoryId: rent.id },
			{ cadence: "monthly", rolloverBehavior: "set_aside", amount: 150000 },
		);
		expect(upsertTargetRes.status).toBe(422);

		const deleteTargetRes = await callJson(
			h.deleteTarget,
			`http://localhost/api/budgets/${forecastBudgetId}/targets/${rent.id}`,
			"DELETE",
			{ budgetId: forecastBudgetId, categoryId: rent.id },
		);
		expect(deleteTargetRes.status).toBe(422);
	});

	it("allows Editor Monthly Target writes while a Viewer can only read the saved Target", async () => {
		const h = await loadHandlers();
		const budgetId = zbBudgetId;
		const categoryId = generateId();
		const groupId = generateId();
		db.insert(schema.categoryGroup)
			.values({ id: groupId, budgetId, name: "Bills" })
			.run();
		db.insert(schema.category)
			.values({ id: categoryId, groupId, name: "Rent" })
			.run();
		const targetUrl = `http://localhost/api/budgets/${budgetId}/targets`;
		const params = { budgetId, categoryId };
		const input = {
			cadence: "monthly",
			rolloverBehavior: "refill_up_to",
			dayOfMonth: 15,
			amount: 10000,
		};

		actorRole = "editor";
		const created = await callJson(
			h.upsertTarget,
			`${targetUrl}/${categoryId}`,
			"PUT",
			params,
			input,
		);
		expect(created.status).toBe(200);
		const original = await created.json();
		expect(original).toMatchObject({ ...input, type: "refill_up_to" });
		const invalid = await callJson(
			h.upsertTarget,
			`${targetUrl}/${categoryId}`,
			"PUT",
			params,
			{ ...input, dayOfMonth: 0 },
		);
		expect(invalid.status).toBe(400);

		actorRole = "viewer";
		const edit = await callJson(
			h.upsertTarget,
			`${targetUrl}/${categoryId}`,
			"PUT",
			params,
			{ ...input, amount: 20000 },
		);
		expect(edit.status).toBe(403);
		const remove = await callJson(
			h.deleteTarget,
			`${targetUrl}/${categoryId}`,
			"DELETE",
			params,
		);
		expect(remove.status).toBe(403);
		const listed = await callJson(h.listTargets, targetUrl, "GET", {
			budgetId,
		});
		expect(listed.status).toBe(200);
		expect(await listed.json()).toEqual([original]);
	});

	it("rejects malformed cadence requests without overwriting the saved Target as legacy", async () => {
		const h = await loadHandlers();
		const budgetId = zbBudgetId;
		const categoryId = "rent";
		db.insert(schema.categoryGroup)
			.values({ id: "bills", budgetId, name: "Bills" })
			.run();
		db.insert(schema.category)
			.values({ id: categoryId, groupId: "bills", name: "Rent" })
			.run();
		const targetUrl = `http://localhost/api/budgets/${budgetId}/targets`;
		const upsert = (body: unknown) =>
			callJson(
				h.upsertTarget,
				`${targetUrl}/${categoryId}`,
				"PUT",
				{ budgetId, categoryId },
				body,
			);
		const legacy = {
			type: "balance_by_date",
			amount: 10000,
			targetDate: "2026-06-15",
		};
		const created = await upsert(legacy);
		expect(created.status).toBe(200);
		const original = await created.json();
		expect(original).toMatchObject(legacy);
		const custom = {
			cadence: "custom",
			rolloverBehavior: "set_aside",
			intervalUnit: "months",
			intervalCount: 1,
		};
		const weekly = {
			cadence: "weekly",
			rolloverBehavior: "refill_up_to",
			dayOfWeek: 6,
		};
		for (const malformed of [
			{ ...custom, intervalCount: 0 },
			{ ...custom, intervalCount: -1 },
			{ ...custom, intervalCount: 1.5 },
			{ ...custom, intervalUnit: "weeks" },
			{ ...custom, intervalUnit: null },
			{ ...custom, intervalCount: null },
			{ ...custom, startMonth: "2028-13" },
			{
				cadence: "yearly",
				rolloverBehavior: "set_aside",
				targetDate: "2026-02-29",
			},
			{ cadence: "monthly", rolloverBehavior: "set_aside", dayOfMonth: 32 },
			{ cadence: null },
			...[undefined, null, -1, 7, 1.5, "1"].map((dayOfWeek) => ({
				...weekly,
				dayOfWeek,
			})),
			{ ...weekly, amount: Number.MAX_SAFE_INTEGER },
			{ type: "unknown" },
			{ amount: -1 },
			{ amount: Number.MAX_SAFE_INTEGER + 1 },
			{ targetDate: "2025-02-29" },
			{ monthlyContribution: 0.5 },
		]) {
			const response = await upsert({ ...legacy, amount: 20000, ...malformed });
			expect(response.status, JSON.stringify(malformed)).toBe(400);
		}
		const listed = await callJson(h.listTargets, targetUrl, "GET", {
			budgetId,
		});
		expect(await listed.json()).toEqual([original]);
	});

	it("persists Target Snooze through the grid API and rejects ineligible mutations", async () => {
		const h = await loadHandlers();
		const budgetId = zbBudgetId;
		const month = "2026-03";
		db.insert(schema.categoryGroup)
			.values({ id: "g", budgetId, name: "Bills" })
			.run();
		db.insert(schema.category)
			.values([
				{ id: "rent", groupId: "g", name: "Rent" },
				{ id: "untargeted", groupId: "g", name: "Other" },
			])
			.run();
		const card = await callJson(
			h.createAccount,
			`http://localhost/api/budgets/${budgetId}/accounts`,
			"POST",
			{ budgetId },
			{ name: "Visa", type: "credit_card" },
		);
		const { linkedCategoryId } = await card.json();
		const targetInput = {
			cadence: "monthly",
			rolloverBehavior: "set_aside",
			amount: 1000,
		};
		for (const categoryId of ["rent", linkedCategoryId]) {
			const created = await callJson(
				h.upsertTarget,
				`http://localhost/api/budgets/${budgetId}/targets/${categoryId}`,
				"PUT",
				{ budgetId, categoryId },
				targetInput,
			);
			expect(created.status).toBe(200);
		}
		const mutate = async (
			method: "PUT" | "DELETE",
			overrides: Record<string, string> = {},
		) => {
			const params = { budgetId, categoryId: "rent", month, ...overrides };
			const res = await callJson(
				method === "PUT" ? h.snoozeTarget : h.unsnoozeTarget,
				`http://localhost/api/budgets/${params.budgetId}/targets/${params.categoryId}/snooze/${params.month}`,
				method,
				params,
			);
			return res.status;
		};
		const readRentPlan = async () => {
			const res = await callJson(
				h.readGrid,
				`http://localhost/api/budgets/${budgetId}/grid?month=${month}`,
				"GET",
				{ budgetId },
			);
			expect(res.status).toBe(200);
			const grid: GridData = await res.json();
			return grid.groups
				.flatMap(({ categories }) => categories)
				.find(({ id }) => id === "rent")?.plan;
		};

		actorRole = "editor";
		expect(await mutate("PUT", { categoryId: "untargeted" })).toBe(404);
		expect(await mutate("PUT", { month: "2026-13" })).toBe(400);
		expect(await mutate("PUT")).toBe(200);
		actorRole = "viewer";
		expect(await mutate("PUT")).toBe(403);
		expect(await mutate("DELETE")).toBe(403);
		expect(await readRentPlan()).toMatchObject({
			targetSnoozed: true,
			needed: 0,
		});

		actorRole = "owner";
		for (const method of ["PUT", "DELETE"] as const) {
			expect(await mutate(method, { budgetId: forecastBudgetId })).toBe(422);
			expect(await mutate(method, { categoryId: linkedCategoryId })).toBe(422);
		}
		expect(await mutate("DELETE")).toBe(200);
		expect(await readRentPlan()).toMatchObject({
			targetSnoozed: false,
			needed: 1000,
		});
	});

	it("auto-creates linked Credit Card Payment Categories only in Zero-Based Mode on account creation and reclassification", async () => {
		const h = await loadHandlers();

		const zbCardRes = await callJson(
			h.createAccount,
			`http://localhost/api/budgets/${zbBudgetId}/accounts`,
			"POST",
			{ budgetId: zbBudgetId },
			{ name: "ZB Visa", type: "credit_card" },
		);
		expect(zbCardRes.status).toBe(201);
		const zbCard = await zbCardRes.json();
		expect(zbCard.linkedCategoryId).toEqual(expect.any(String));

		const zbCheckingRes = await callJson(
			h.createAccount,
			`http://localhost/api/budgets/${zbBudgetId}/accounts`,
			"POST",
			{ budgetId: zbBudgetId },
			{ name: "ZB Checking", type: "checking" },
		);
		const zbChecking = await zbCheckingRes.json();
		const zbReclassifiedRes = await callJson(
			h.updateAccount,
			`http://localhost/api/budgets/${zbBudgetId}/accounts/${zbChecking.id}`,
			"PATCH",
			{ budgetId: zbBudgetId, accountId: zbChecking.id },
			{ name: "ZB Amex", type: "credit_card", onBudget: true },
		);
		expect(zbReclassifiedRes.status).toBe(200);
		const zbReclassified = await zbReclassifiedRes.json();
		expect(zbReclassified.linkedCategoryId).toEqual(expect.any(String));

		const zbGroups = db
			.select()
			.from(schema.categoryGroup)
			.where(eq(schema.categoryGroup.budgetId, zbBudgetId))
			.all();
		expect(zbGroups).toMatchObject([
			{ name: "Credit Card Payments", kind: "cc_payment" },
		]);

		const forecastCardRes = await callJson(
			h.createAccount,
			`http://localhost/api/budgets/${forecastBudgetId}/accounts`,
			"POST",
			{ budgetId: forecastBudgetId },
			{ name: "Forecast Visa", type: "credit_card" },
		);
		expect(forecastCardRes.status).toBe(201);
		const forecastCard = await forecastCardRes.json();
		expect(forecastCard.linkedCategoryId).toBeNull();

		const forecastCheckingRes = await callJson(
			h.createAccount,
			`http://localhost/api/budgets/${forecastBudgetId}/accounts`,
			"POST",
			{ budgetId: forecastBudgetId },
			{ name: "Forecast Checking", type: "checking" },
		);
		const forecastChecking = await forecastCheckingRes.json();
		const forecastReclassifiedRes = await callJson(
			h.updateAccount,
			`http://localhost/api/budgets/${forecastBudgetId}/accounts/${forecastChecking.id}`,
			"PATCH",
			{ budgetId: forecastBudgetId, accountId: forecastChecking.id },
			{ name: "Forecast Amex", type: "credit_card", onBudget: true },
		);
		expect(forecastReclassifiedRes.status).toBe(200);
		const forecastReclassified = await forecastReclassifiedRes.json();
		expect(forecastReclassified.linkedCategoryId).toBeNull();

		expect(
			db
				.select()
				.from(schema.categoryGroup)
				.where(eq(schema.categoryGroup.budgetId, forecastBudgetId))
				.all(),
		).toEqual([]);
	});
});
