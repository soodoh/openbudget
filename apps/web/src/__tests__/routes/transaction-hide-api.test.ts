import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { BUDGET_MODE_LABELS, BUDGET_MODES } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { ForecastActualService } from "@/lib/services/forecast-actual-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { mockConfig } from "../test-config";
import { createTestDb } from "../test-utils";

type RouteHandler = (args: {
	request: Request;
	params: Record<string, string>;
}) => Promise<unknown>;

function getHandler(
	routeModule: {
		Route: { options: { server?: { handlers?: unknown } } };
	},
	method: "GET" | "POST" | "PATCH",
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

async function callRoute(
	handler: RouteHandler,
	url: string,
	method: "GET" | "POST" | "PATCH",
	params: Record<string, string>,
	body?: unknown,
): Promise<Response> {
	try {
		const res = await handler({
			request: new Request(url, {
				method,
				...(body === undefined
					? {}
					: {
							headers: { "Content-Type": "application/json" },
							body: JSON.stringify(body),
						}),
			}),
			params,
		});
		if (!(res instanceof Response)) throw new Error("Expected Response");
		return res;
	} catch (thrown) {
		if (thrown instanceof Response) return thrown;
		throw thrown;
	}
}

describe("Transaction hide RBAC and special-entry guards API", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let ownerId: string;
	let editorId: string;
	let viewerId: string;
	let activeUserId: string;
	let budgetId: string;
	let accountId: string;
	let openingTxId: string;
	let adjustmentTxId: string;
	let normalTxId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		ownerId = generateId();
		editorId = generateId();
		viewerId = generateId();
		activeUserId = ownerId;

		const now = new Date();
		db.insert(schema.user)
			.values([
				{
					id: ownerId,
					name: "Owner",
					email: "owner@example.com",
					emailVerified: false,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: editorId,
					name: "Editor",
					email: "editor@example.com",
					emailVerified: false,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: viewerId,
					name: "Viewer",
					email: "viewer@example.com",
					emailVerified: false,
					createdAt: now,
					updatedAt: now,
				},
			])
			.run();

		const budgetService = new BudgetService(db);
		budgetId = budgetService.create(ownerId, {
			name: "Household",
			mode: "forecast",
		}).id;

		db.insert(schema.budgetMember)
			.values([
				{ id: generateId(), budgetId, userId: editorId, role: "editor" },
				{ id: generateId(), budgetId, userId: viewerId, role: "viewer" },
			])
			.run();

		const accountService = new AccountService(db);
		const txService = new TransactionService(db);

		accountId = accountService.create(budgetId, {
			name: "Checking",
			type: "checking",
			openingBalance: 100000,
			openingDate: "2026-03-01",
		}).id;

		openingTxId = txService.list(budgetId, { accountId }).transactions[0].id;

		normalTxId = txService.create(budgetId, {
			accountId,
			date: "2026-03-05",
			amount: -5000,
			payeeName: "Coffee",
			cleared: true,
		}).id;

		const reconciled = txService.reconcile(budgetId, {
			accountId,
			date: "2026-03-10",
			statementBalance: 96000,
			createAdjustment: true,
		});
		adjustmentTxId = reconciled.adjustmentTransactionId as string;
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
		vi.doUnmock("@/server/config");
	});

	async function loadHandlers() {
		vi.doMock("@/db", () => ({ db }));
		mockConfig();
		vi.doMock("@/lib/auth", () => ({
			auth: {
				api: {
					getSession: vi.fn(async () => ({ user: { id: activeUserId } })),
				},
			},
		}));

		const [listRoute, detailRoute, bulkRoute] = await Promise.all([
			import("@/routes/api/budgets/$budgetId/transactions/index"),
			import("@/routes/api/budgets/$budgetId/transactions/$transactionId"),
			import("@/routes/api/budgets/$budgetId/transactions/bulk"),
		]);

		return {
			list: getHandler(listRoute, "GET"),
			create: getHandler(listRoute, "POST"),
			patch: getHandler(detailRoute, "PATCH"),
			bulk: getHandler(bulkRoute, "POST"),
		};
	}

	it("allows Owner and Editor to toggle isHidden via PATCH and bulk, while enforcing read-only access for Viewer", async () => {
		const { list, create, patch, bulk } = await loadHandlers();

		// Owner hides normal transaction via PATCH
		activeUserId = ownerId;
		const ownerHideRes = await callRoute(
			patch,
			`http://localhost/api/budgets/${budgetId}/transactions/${normalTxId}`,
			"PATCH",
			{ budgetId, transactionId: normalTxId },
			{ isHidden: true },
		);
		expect(ownerHideRes.status).toBe(200);
		expect(await ownerHideRes.json()).toMatchObject({
			id: normalTxId,
			isHidden: true,
		});

		// Editor unhides via PATCH and hides via bulk
		activeUserId = editorId;
		const editorUnhideRes = await callRoute(
			patch,
			`http://localhost/api/budgets/${budgetId}/transactions/${normalTxId}`,
			"PATCH",
			{ budgetId, transactionId: normalTxId },
			{ isHidden: false },
		);
		expect(editorUnhideRes.status).toBe(200);
		expect(await editorUnhideRes.json()).toMatchObject({
			id: normalTxId,
			isHidden: false,
		});

		const editorBulkHideRes = await callRoute(
			bulk,
			`http://localhost/api/budgets/${budgetId}/transactions/bulk`,
			"POST",
			{ budgetId },
			{
				action: "set_hidden",
				isHidden: true,
				transactionIds: [normalTxId],
			},
		);
		expect(editorBulkHideRes.status).toBe(200);
		expect(await editorBulkHideRes.json()).toEqual({ ok: true, count: 1 });

		// Viewer can GET with isHidden filter and sees hiddenCount, but cannot mutate
		activeUserId = viewerId;
		const viewerListVisible = await callRoute(
			list,
			`http://localhost/api/budgets/${budgetId}/transactions?accountId=${accountId}&isHidden=false`,
			"GET",
			{ budgetId },
		);
		expect(viewerListVisible.status).toBe(200);
		const visibleBody = (await viewerListVisible.json()) as {
			transactions: Array<{ id: string; isHidden: boolean }>;
			hiddenCount: number;
		};
		expect(visibleBody.hiddenCount).toBe(1);
		expect(visibleBody.transactions.every((t) => !t.isHidden)).toBe(true);

		const viewerBadFilter = await callRoute(
			list,
			`http://localhost/api/budgets/${budgetId}/transactions?isHidden=maybe`,
			"GET",
			{ budgetId },
		);
		expect(viewerBadFilter.status).toBe(400);

		const viewerPatchRes = await callRoute(
			patch,
			`http://localhost/api/budgets/${budgetId}/transactions/${normalTxId}`,
			"PATCH",
			{ budgetId, transactionId: normalTxId },
			{ isHidden: false },
		);
		expect(viewerPatchRes.status).toBe(403);

		const viewerBulkRes = await callRoute(
			bulk,
			`http://localhost/api/budgets/${budgetId}/transactions/bulk`,
			"POST",
			{ budgetId },
			{
				action: "set_hidden",
				isHidden: false,
				transactionIds: [normalTxId],
			},
		);
		expect(viewerBulkRes.status).toBe(403);

		const viewerCreateRes = await callRoute(
			create,
			`http://localhost/api/budgets/${budgetId}/transactions`,
			"POST",
			{ budgetId },
			{
				accountId,
				date: "2026-03-06",
				amount: -1000,
				isHidden: true,
			},
		);
		expect(viewerCreateRes.status).toBe(403);
	});

	it.each(
		BUDGET_MODES.map((mode) => ({ mode, label: BUDGET_MODE_LABELS[mode] })),
	)(
		"applies bulk Hide and Show to spending reports and respects $label budget totals",
		async ({ mode, label }) => {
			const { id } = new BudgetService(db).create(ownerId, {
				name: label,
				mode,
			});
			const account = new AccountService(db).create(id, {
				name: "Checking",
				type: "checking",
			});
			const categories = new CategoryService(db);
			const group = categories.createGroup(id, { name: "Everyday" });
			const category = categories.createCategory(id, group.id, {
				name: "Groceries",
			});
			const service = new TransactionService(db);
			const [first, second] = [-5000, -3000, -2000].map((amount) =>
				service.create(id, {
					accountId: account.id,
					categoryId: category.id,
					amount,
					date: "2026-03-05",
				}),
			);
			const { bulk } = await loadHandlers();
			const [gridRoute, reportRoute] = await Promise.all([
				import("@/routes/api/budgets/$budgetId/grid"),
				import("@/routes/api/budgets/$budgetId/reports/spending-breakdown"),
			]);
			const url = `http://localhost/api/budgets/${id}`;
			const params = { budgetId: id };
			const grid = getHandler(gridRoute, "GET");
			const report = getHandler(reportRoute, "GET");

			for (const [isHidden, reported] of [
				[true, 2000],
				[false, 10000],
			] as const) {
				const response = await callRoute(
					bulk,
					`${url}/transactions/bulk`,
					"POST",
					params,
					{
						action: "set_hidden",
						transactionIds: [first.id, second.id],
						isHidden,
					},
				);
				expect(response.status).toBe(200);
				expect(await response.json()).toEqual({ ok: true, count: 2 });
				const spending = await callRoute(
					report,
					`${url}/reports/spending-breakdown?startDate=2026-03-01&endDate=2026-03-31`,
					"GET",
					params,
				);
				expect(spending.status).toBe(200);
				expect(await spending.json()).toMatchObject({ total: reported });

				if (mode === "zero_based") {
					const month = await callRoute(
						grid,
						`${url}/grid?month=2026-03`,
						"GET",
						params,
					);
					expect(month.status).toBe(200);
					expect(await month.json()).toMatchObject({
						summary: { totalActivity: -10000 },
					});
				} else {
					// Forecast's budget Actual query has no HTTP route yet.
					const actuals = new ForecastActualService(db).getMonthlyActuals(
						id,
						"2026-03",
						"2026-03",
					);
					expect(actuals.months).toMatchObject([
						{ totalExpenseActual: reported },
					]);
				}
			}
		},
	);

	it("rejects toggling isHidden on opening and adjustment transactions with 422", async () => {
		const { patch, bulk } = await loadHandlers();
		activeUserId = ownerId;

		for (const specialId of [openingTxId, adjustmentTxId]) {
			const patchRes = await callRoute(
				patch,
				`http://localhost/api/budgets/${budgetId}/transactions/${specialId}`,
				"PATCH",
				{ budgetId, transactionId: specialId },
				{ isHidden: true },
			);
			expect(patchRes.status).toBe(422);

			const bulkRes = await callRoute(
				bulk,
				`http://localhost/api/budgets/${budgetId}/transactions/bulk`,
				"POST",
				{ budgetId },
				{
					action: "set_hidden",
					isHidden: true,
					transactionIds: [normalTxId, specialId],
				},
			);
			expect(bulkRes.status).toBe(422);
		}
	});
});
