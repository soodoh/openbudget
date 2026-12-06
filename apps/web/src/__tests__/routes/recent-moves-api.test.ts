import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { AssignmentChange, MoveMoneyInput } from "@/lib/contracts/budget";
import type {
	AutoAssignApplyInput,
	AutoAssignPreview,
	AutoAssignPreviewInput,
} from "@/lib/contracts/planning";
import type { BudgetMoveBatch } from "@/lib/contracts/recent-moves";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { TargetService } from "@/lib/services/target-service";
import { createTestDb } from "../test-utils";

const month = "2026-03";

let db: ReturnType<typeof createTestDb>;
let actorId: string;
let budgetId: string;
let rentId: string;
let foodId: string;

beforeEach(() => {
	vi.resetModules();
	db = createTestDb();
	actorId = "editor";
	db.insert(schema.user)
		.values([
			{ id: "owner", name: "Budget Owner", email: "owner@example.com" },
			{
				id: "editor",
				name: "Sam Editor",
				email: "editor@example.com",
				image: "/sam.png",
			},
			{ id: "viewer", name: "Budget Viewer", email: "viewer@example.com" },
		])
		.run();
	budgetId = new BudgetService(db).create("owner", { name: "Household" }).id;
	db.insert(schema.budgetMember)
		.values([
			{ id: "editor-member", budgetId, userId: "editor", role: "editor" },
			{ id: "viewer-member", budgetId, userId: "viewer", role: "viewer" },
		])
		.run();
	const categories = new CategoryService(db);
	const group = categories.createGroup(budgetId, { name: "Essentials" });
	rentId = categories.createCategory(budgetId, group.id, { name: "Rent" }).id;
	foodId = categories.createCategory(budgetId, group.id, { name: "Food" }).id;
	vi.doMock("@/db", () => ({ db }));
	vi.doMock("@/lib/auth", () => ({
		auth: { api: { getSession: async () => ({ user: { id: actorId } }) } },
	}));
});

afterEach(() => {
	vi.doUnmock("@/db");
	vi.doUnmock("@/lib/auth");
});

function apiRequest(id: string, path: string, method: string, body?: unknown) {
	return new Request(`http://localhost/api/budgets/${id}/${path}`, {
		method,
		body: body === undefined ? undefined : JSON.stringify(body),
	});
}

async function assign(categoryId: string, amount: number, id = budgetId) {
	const { Route } = await import("@/routes/api/budgets/$budgetId/grid.assign");
	const handlers = Route.options.server?.handlers;
	if (
		!handlers ||
		typeof handlers === "function" ||
		typeof handlers.PUT !== "function"
	)
		throw new Error("Missing assign handler");
	const put = handlers.PUT;
	return invoke(put, id, "grid/assign", "PUT", { categoryId, month, amount });
}

async function moveMoney(input: Omit<MoveMoneyInput, "month">, id = budgetId) {
	const { Route } = await import(
		"@/routes/api/budgets/$budgetId/grid.move-money"
	);
	const handlers = Route.options.server?.handlers;
	if (
		!handlers ||
		typeof handlers === "function" ||
		typeof handlers.POST !== "function"
	)
		throw new Error("Missing Move Money handler");
	return invoke(handlers.POST, id, "grid/move-money", "POST", {
		...input,
		month,
	});
}

async function applyBatch(
	path: "auto-assign/apply" | "grid/batch-assign",
	changes: AssignmentChange[],
	id = budgetId,
	strategy?: AutoAssignApplyInput["strategy"],
) {
	const { Route } =
		path === "auto-assign/apply"
			? await import("@/routes/api/budgets/$budgetId/auto-assign/apply")
			: await import("@/routes/api/budgets/$budgetId/grid.batch-assign");
	const handlers = Route.options.server?.handlers;
	if (
		!handlers ||
		typeof handlers === "function" ||
		typeof handlers.POST !== "function"
	)
		throw new Error("Missing assignment batch handler");
	return invoke(handlers.POST, id, path, "POST", { month, changes, strategy });
}

async function previewAutoAssign(
	input: Omit<AutoAssignPreviewInput, "month">,
	id = budgetId,
) {
	const { Route } = await import(
		"@/routes/api/budgets/$budgetId/auto-assign/preview"
	);
	const handlers = Route.options.server?.handlers;
	if (
		!handlers ||
		typeof handlers === "function" ||
		typeof handlers.POST !== "function"
	)
		throw new Error("Missing Auto-Assign preview handler");
	return invoke(handlers.POST, id, "auto-assign/preview", "POST", {
		...input,
		month,
	});
}

async function recentMoves(id = budgetId, categoryId?: string) {
	const { Route } = await import("@/routes/api/budgets/$budgetId/recent-moves");
	const handlers = Route.options.server?.handlers;
	if (
		!handlers ||
		typeof handlers === "function" ||
		typeof handlers.GET !== "function"
	)
		throw new Error("Missing Recent Moves handler");
	return invoke(
		handlers.GET,
		id,
		`recent-moves${categoryId ? `?${new URLSearchParams({ categoryId })}` : ""}`,
		"GET",
	);
}

async function history(id = budgetId, categoryId?: string) {
	const response = await recentMoves(id, categoryId);
	expect(response.status).toBe(200);
	return response.json() as Promise<BudgetMoveBatch[]>;
}

async function invoke(
	handler: unknown,
	id: string,
	path: string,
	method: string,
	body?: unknown,
): Promise<Response> {
	if (typeof handler !== "function")
		throw new Error(`Missing ${method} ${path}`);
	try {
		const result: unknown = await handler({
			request: apiRequest(id, path, method, body),
			params: { budgetId: id },
		});
		if (!(result instanceof Response)) throw new Error("Expected a Response");
		return result;
	} catch (error) {
		if (error instanceof Response) return error;
		throw error;
	}
}

describe("Recent Moves API", () => {
	it("persists Assigned changes with the member's name at the time of the edit", async () => {
		expect((await assign(rentId, 12500)).status).toBe(200);
		db.update(schema.user)
			.set({ name: "Sam Renamed" })
			.where(eq(schema.user.id, actorId))
			.run();
		actorId = "viewer";

		expect(await history()).toMatchObject([
			{
				budgetId,
				month,
				kind: "assign",
				batchId: expect.any(String),
				actorUserId: "editor",
				actorNameSnapshot: "Sam Editor",
				actorImage: "/sam.png",
				createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
				moves: [
					{
						sourceCategoryId: null,
						targetCategoryId: rentId,
						targetCategoryName: "Rent",
						amount: 12500,
					},
				],
			},
		]);
	});

	it("records a transfer once and finds it from either endpoint, including across months", async () => {
		const transfer = {
			fromCategoryId: rentId,
			toCategoryId: foodId,
			amount: 2300,
		};
		const grid = new BudgetGridService(db);
		grid.assignMoney(budgetId, rentId, "2026-02", 12000, actorId);
		expect((await moveMoney(transfer)).status).toBe(200);
		expect(
			(
				await moveMoney({
					fromCategoryId: null,
					toCategoryId: foodId,
					amount: 5400,
				})
			).status,
		).toBe(200);

		const [fromReadyToAssign, betweenCategories, priorMonth] = await history();
		expect(betweenCategories).toMatchObject({
			kind: "move",
			month,
			moves: [
				{
					sourceCategoryId: rentId,
					sourceCategoryName: "Rent",
					targetCategoryId: foodId,
					targetCategoryName: "Food",
					amount: 2300,
				},
			],
		});
		expect(fromReadyToAssign).toMatchObject({
			kind: "move",
			moves: [
				{ sourceCategoryId: null, targetCategoryId: foodId, amount: 5400 },
			],
		});
		expect(priorMonth.month).toBe("2026-02");
		expect(await history(budgetId, rentId)).toEqual([
			betweenCategories,
			priorMonth,
		]);
		expect(await history(budgetId, foodId)).toEqual([
			fromReadyToAssign,
			betweenCategories,
		]);
		expect(
			grid.getGridData(budgetId, month).groups[0].categories,
		).toMatchObject([
			{ id: rentId, assigned: -2300 },
			{ id: foodId, assigned: 7700 },
		]);
	});

	it("groups committed Auto-Assign deltas and leaves no changes or history for a stale batch", async () => {
		expect((await assign(rentId, 6000)).status).toBe(200);
		const prior = await history();
		const increase = { categoryId: foodId, before: 0, after: 3700 };
		expect(
			(
				await applyBatch("auto-assign/apply", [
					increase,
					{ categoryId: rentId, before: 5999, after: 4500 },
				])
			).status,
		).toBe(409);
		expect(await history()).toEqual(prior);
		const grid = new BudgetGridService(db);
		expect(
			grid.getGridData(budgetId, month).groups[0].categories,
		).toMatchObject([
			{ id: rentId, assigned: 6000 },
			{ id: foodId, assigned: 0 },
		]);

		expect(
			(
				await applyBatch("auto-assign/apply", [
					increase,
					{ categoryId: rentId, before: 6000, after: 4500 },
				])
			).status,
		).toBe(200);
		const batches = await history();
		expect(batches).toHaveLength(2);
		expect(batches[1]).toEqual(prior[0]);
		expect(batches[0]).toMatchObject({
			kind: "auto_assign",
			month,
			actorUserId: actorId,
		});
		expect(batches[0].moves).toHaveLength(2);
		expect(batches[0].moves).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					sourceCategoryId: null,
					targetCategoryId: foodId,
					amount: 3700,
				}),
				expect.objectContaining({
					sourceCategoryId: rentId,
					targetCategoryId: null,
					amount: 1500,
				}),
			]),
		);
		expect(await history(budgetId, rentId)).toMatchObject([
			{ batchId: batches[0].batchId, moves: [{ sourceCategoryId: rentId }] },
			prior[0],
		]);
		expect(
			grid.getGridData(budgetId, month).groups[0].categories,
		).toMatchObject([
			{ id: rentId, assigned: 4500 },
			{ id: foodId, assigned: 3700 },
		]);
	});

	it("rejects malformed Auto-Assign batches without changing assignments or Recent Moves", async () => {
		const { Route } = await import(
			"@/routes/api/budgets/$budgetId/auto-assign/apply"
		);
		const handlers = Route.options.server?.handlers;
		if (!handlers || typeof handlers === "function")
			throw new Error("Missing Auto-Assign apply handler");
		const valid = { categoryId: rentId, before: 0, after: 2500 };
		const grid = new BudgetGridService(db);
		const before = grid.getGridData(budgetId, month);
		for (const body of [
			{
				month,
				changes: [valid, { categoryId: foodId, before: 0, after: 0.5 }],
			},
			{ month: "2026-13", changes: [valid] },
			{ month, changes: [valid], strategy: "underfunded" },
			{ month, changes: null },
		]) {
			const response = await invoke(
				handlers.POST,
				budgetId,
				"auto-assign/apply",
				"POST",
				body,
			);
			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({
				error: "Invalid assignment changes",
			});
		}
		expect(grid.getGridData(budgetId, month)).toEqual(before);
		expect(await history()).toEqual([]);
	});

	it("funds Scheduled Transactions by occurrence date, not by each Category’s first bill", async () => {
		db.insert(schema.financialAccount)
			.values({ id: "cash", budgetId, name: "Checking", type: "checking" })
			.run();
		db.insert(schema.transaction)
			.values({
				id: "income",
				accountId: "cash",
				date: "2026-03-01",
				amount: 10000,
			})
			.run();
		db.insert(schema.scheduledTransaction)
			.values(
				[
					{
						id: "early-rent",
						categoryId: rentId,
						amount: -1000,
						nextDate: "2026-03-02",
					},
					{
						id: "food",
						categoryId: foodId,
						amount: -9000,
						nextDate: "2026-03-03",
					},
					{
						id: "later-rent",
						categoryId: rentId,
						amount: -9000,
						nextDate: "2026-03-20",
					},
				].map((bill) => ({
					...bill,
					accountId: "cash",
					frequency: "once" as const,
				})),
			)
			.run();

		const response = await previewAutoAssign({ strategy: "underfunded" });
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			items: [
				{ categoryId: rentId, before: 0, after: 1000 },
				{ categoryId: foodId, before: 0, after: 9000 },
			],
		});
	});

	describe("Focused View Auto-Assign previews", () => {
		beforeEach(() => {
			db.insert(schema.financialAccount)
				.values({ id: "cash", budgetId, name: "Checking", type: "checking" })
				.run();
			db.insert(schema.transaction)
				.values({
					id: "income",
					accountId: "cash",
					date: `${month}-01`,
					amount: 5000,
				})
				.run();
			const targets = new TargetService(db);
			const target = {
				cadence: "monthly",
				rolloverBehavior: "set_aside",
				amount: 10000,
			} as const;
			targets.upsert(budgetId, rentId, { ...target, dayOfMonth: 1 }, "editor");
			targets.upsert(budgetId, foodId, target, "editor");
		});

		it("caps funding at Ready to Assign and skips the earlier out-of-scope Target", async () => {
			const response = await previewAutoAssign({
				strategy: "underfunded",
				categoryIds: [foodId],
				limitToReadyToAssign: true,
			});
			expect(response.status).toBe(200);
			expect(await response.json()).toMatchObject({
				items: [{ categoryId: foodId, before: 0, after: 5000 }],
				readyToAssignChange: -5000,
			});
		});

		it("keeps an explicit empty scope empty when the Budget has funding needs", async () => {
			const response = await previewAutoAssign({
				strategy: "underfunded",
				categoryIds: [],
				limitToReadyToAssign: true,
			});
			expect(response.status).toBe(200);
			expect(await response.json()).toMatchObject({
				items: [],
				readyToAssignChange: 0,
			});
		});
	});

	it("allows Viewers to preview Reduce Overfunding and Editors to apply only a current preview atomically", async () => {
		const targets = new TargetService(db);
		const target = {
			cadence: "monthly",
			rolloverBehavior: "set_aside",
			amount: 100,
		} as const;
		for (const categoryId of [rentId, foodId]) {
			targets.upsert(budgetId, categoryId, target, "editor");
			expect((await assign(categoryId, 200)).status).toBe(200);
		}
		actorId = "viewer";
		const response = await previewAutoAssign({
			strategy: "reduce_overfunding",
		});
		expect(response.status).toBe(200);
		const preview = (await response.json()) as AutoAssignPreview;
		expect(preview.items).toHaveLength(2);
		const applyPreview = () =>
			applyBatch(
				"auto-assign/apply",
				preview.items,
				budgetId,
				"reduce_overfunding",
			);
		expect((await applyPreview()).status).toBe(403);
		const prior = await history();

		actorId = "editor";
		targets.upsert(budgetId, foodId, { ...target, amount: 125 }, "editor");
		const grid = new BudgetGridService(db);
		const before = grid.getGridData(budgetId, month);
		const stale = await applyPreview();
		expect(stale.status).toBe(409);
		expect(await stale.json()).toEqual({
			error: "Overfunding changed; preview again",
		});
		expect(grid.getGridData(budgetId, month)).toEqual(before);
		expect(await history()).toEqual(prior);

		const refreshed = (await (
			await previewAutoAssign({ strategy: "reduce_overfunding" })
		).json()) as AutoAssignPreview;
		expect(
			(
				await applyBatch(
					"auto-assign/apply",
					refreshed.items,
					budgetId,
					"reduce_overfunding",
				)
			).status,
		).toBe(200);
		expect(
			grid.getGridData(budgetId, month).readyToAssign - before.readyToAssign,
		).toBe(175);
	});

	it("previews the grid’s Ready to Assign change after later cash overspending", async () => {
		db.insert(schema.financialAccount)
			.values({ id: "cash", budgetId, name: "Checking", type: "checking" })
			.run();
		db.insert(schema.transaction)
			.values([
				{
					id: "march-income",
					accountId: "cash",
					date: "2026-03-01",
					amount: 20000,
				},
				{
					id: "april-spending",
					accountId: "cash",
					date: "2026-04-05",
					categoryId: rentId,
					amount: -15000,
				},
			])
			.run();
		new TargetService(db).upsert(
			budgetId,
			rentId,
			{
				cadence: "monthly",
				rolloverBehavior: "set_aside",
				amount: 10000,
			},
			"editor",
		);
		const grid = new BudgetGridService(db);
		grid.assignMoney(budgetId, rentId, month, 15000, actorId);
		grid.assignMoney(budgetId, foodId, "2026-05", 4000, actorId);
		const before = grid.getGridData(budgetId, month);
		expect(before.readyToAssign).toBe(1000);

		const response = await previewAutoAssign({
			strategy: "reduce_overfunding",
		});
		expect(response.status).toBe(200);
		const preview: AutoAssignPreview = await response.json();
		expect(preview).toMatchObject({
			totalChange: -5000,
			readyToAssignChange: 0,
			items: [{ categoryId: rentId, before: 15000, after: 10000 }],
		});
		expect(grid.getGridData(budgetId, month)).toEqual(before);
		expect(
			(
				await applyBatch(
					"auto-assign/apply",
					preview.items,
					budgetId,
					"reduce_overfunding",
				)
			).status,
		).toBe(200);
		expect(grid.getGridData(budgetId, month).readyToAssign).toBe(1000);
	});

	it("does not preview or apply Reduce Overfunding in Forecast Mode", async () => {
		const forecast = new BudgetService(db).create("owner", {
			name: "Forecast",
			mode: "forecast",
		});
		actorId = "owner";
		expect(
			(await previewAutoAssign({ strategy: "reduce_overfunding" }, forecast.id))
				.status,
		).toBe(422);
		expect(
			(
				await applyBatch(
					"auto-assign/apply",
					[],
					forecast.id,
					"reduce_overfunding",
				)
			).status,
		).toBe(422);
	});

	it("rolls back both sides of a transfer if its history cannot be persisted", async () => {
		db.run(sql`CREATE TEMP TRIGGER reject_audit BEFORE INSERT ON budget_move_log
			BEGIN SELECT RAISE(ABORT, 'audit write rejected'); END`);
		await expect(
			moveMoney({ fromCategoryId: rentId, toCategoryId: foodId, amount: 2300 }),
		).rejects.toThrow();
		expect(await history()).toEqual([]);
		expect(
			new BudgetGridService(db).getGridData(budgetId, month).groups[0]
				.categories,
		).toMatchObject([
			{ id: rentId, assigned: 0 },
			{ id: foodId, assigned: 0 },
		]);
	});

	it("appends Undo and Redo assignment changes without rewriting the original batch", async () => {
		expect((await assign(rentId, 7200)).status).toBe(200);
		const [original] = await history();
		const undo = { categoryId: rentId, before: 7200, after: 0 };
		const redo = { categoryId: rentId, before: 0, after: 7200 };
		expect((await applyBatch("grid/batch-assign", [undo])).status).toBe(200);
		const [reversal] = await history();
		expect(reversal).toMatchObject({
			kind: "assign",
			moves: [
				{ sourceCategoryId: rentId, targetCategoryId: null, amount: 7200 },
			],
		});
		expect((await applyBatch("grid/batch-assign", [redo])).status).toBe(200);
		const [reapplication, ...previous] = await history();
		expect(previous).toEqual([reversal, original]);
		expect(reapplication.batchId).not.toBe(original.batchId);
		expect(reapplication).toMatchObject({
			kind: "assign",
			moves: [
				{ sourceCategoryId: null, targetCategoryId: rentId, amount: 7200 },
			],
		});
	});

	it("isolates history by Budget and keeps it in the original Budget after Fresh Start", async () => {
		expect((await assign(rentId, 12500)).status).toBe(200);
		const original = await history();
		const budgets = new BudgetService(db);
		const other = budgets.create("owner", { name: "Private" });
		expect((await recentMoves(other.id)).status).toBe(403);
		actorId = "owner";
		expect(await history(other.id, rentId)).toEqual([]);
		const fresh = budgets.freshStart(actorId, budgetId, {
			name: "Fresh Budget",
			month,
		});
		const converted = budgets.freshStart(actorId, budgetId, {
			name: "Forecast Budget",
			month,
			mode: "forecast",
		});
		expect(await history(fresh.id)).toEqual([]);
		expect(await history(converted.id)).toEqual([]);
		expect(await history()).toEqual(original);
	});

	it("rejects all audited write paths for Viewers, nonmembers, and Forecast Mode", async () => {
		const forecast = new BudgetService(db).create("owner", {
			name: "Forecast",
			mode: "forecast",
		});
		const categories = new CategoryService(db);
		const group = categories.createGroup(forecast.id, { name: "Essentials" });
		const categoryId = categories.createCategory(forecast.id, group.id, {
			name: "Rent",
		}).id;
		const attempts = (id: string, categoryId: string) => [
			assign(categoryId, 1000, id),
			moveMoney(
				{ fromCategoryId: null, toCategoryId: categoryId, amount: 1000 },
				id,
			),
			applyBatch(
				"auto-assign/apply",
				[{ categoryId, before: 0, after: 1000 }],
				id,
			),
			applyBatch(
				"grid/batch-assign",
				[{ categoryId, before: 0, after: 1000 }],
				id,
			),
		];
		actorId = "viewer";
		expect(
			(await Promise.all(attempts(budgetId, rentId))).map(
				({ status }) => status,
			),
		).toEqual([403, 403, 403, 403]);
		expect(
			(await Promise.all(attempts(forecast.id, categoryId))).map(
				({ status }) => status,
			),
		).toEqual([403, 403, 403, 403]);
		actorId = "owner";
		expect(
			(await Promise.all(attempts(forecast.id, categoryId))).map(
				({ status }) => status,
			),
		).toEqual([422, 422, 422, 422]);
		expect(await history()).toEqual([]);
		expect(await history(forecast.id)).toEqual([]);
	});
});
