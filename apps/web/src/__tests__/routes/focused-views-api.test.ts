import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { budgetMember, user } from "@/db/schema";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { createTestDb } from "../test-utils";

let db: ReturnType<typeof createTestDb>;
let activeUserId: string;

beforeEach(() => {
	vi.resetModules();
	db = createTestDb();
	activeUserId = "owner";
	db.insert(user)
		.values(
			["owner", "editor", "viewer", "outsider"].map((id) => ({
				id,
				name: id,
				email: `${id}@example.com`,
				createdAt: new Date(),
				updatedAt: new Date(),
			})),
		)
		.run();
	vi.doMock("@/db", () => ({ db }));
	vi.doMock("@/lib/auth", () => ({
		auth: { api: { getSession: async () => ({ user: { id: activeUserId } }) } },
	}));
});

afterEach(() => {
	vi.doUnmock("@/db");
	vi.doUnmock("@/lib/auth");
});

function setupBudget() {
	const budgets = new BudgetService(db);
	const budget = budgets.create("owner", { name: "Household" });
	db.insert(budgetMember)
		.values([
			{
				id: "member-editor",
				budgetId: budget.id,
				userId: "editor",
				role: "editor",
			},
			{
				id: "member-viewer",
				budgetId: budget.id,
				userId: "viewer",
				role: "viewer",
			},
		])
		.run();
	const categories = new CategoryService(db);
	const group = categories.createGroup(budget.id, { name: "Essentials" });
	const groceries = categories.createCategory(budget.id, group.id, {
		name: "Groceries",
	});
	const fuel = categories.createCategory(budget.id, group.id, { name: "Fuel" });
	return { budgets, categories, budget, groceries, fuel };
}

async function request(
	method: "GET" | "POST" | "PUT" | "DELETE",
	budgetId: string,
	body?: unknown,
	viewId?: string,
): Promise<Response> {
	const { Route } = viewId
		? await import("@/routes/api/budgets/$budgetId/focused-views/$viewId")
		: await import("@/routes/api/budgets/$budgetId/focused-views/index");
	const handlers: unknown = Route.options.server?.handlers;
	if (typeof handlers !== "object" || !handlers)
		throw new Error("Missing handlers");
	const handler = (handlers as Record<string, unknown>)[method];
	if (typeof handler !== "function")
		throw new Error(`Missing ${method} handler`);
	try {
		const result = await handler({
			params: { budgetId, viewId },
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/focused-views${viewId ? `/${viewId}` : ""}`,
				{
					method,
					body: body === undefined ? undefined : JSON.stringify(body),
				},
			),
		});
		if (!(result instanceof Response)) throw new Error("Expected Response");
		return result;
	} catch (thrown) {
		if (thrown instanceof Response) return thrown;
		throw thrown;
	}
}

it("shares saved Focused View names, Categories, and order with another member", async () => {
	const { budget, groceries, fuel } = setupBudget();
	const first = await request("POST", budget.id, {
		name: "Essentials",
		categoryIds: [groceries.id],
	});
	expect(first.status).toBe(201);
	const essentials = await first.json();
	activeUserId = "editor";
	const second = await request("POST", budget.id, {
		name: "Errands",
		categoryIds: [fuel.id],
	});
	expect(second.status).toBe(201);
	const errands = await second.json();
	expect(
		(
			await request(
				"PUT",
				budget.id,
				{
					name: "Weekly",
					categoryIds: [groceries.id, fuel.id],
				},
				essentials.id,
			)
		).status,
	).toBe(200);
	expect(
		(await request("PUT", budget.id, { viewIds: [errands.id, essentials.id] }))
			.status,
	).toBe(200);

	activeUserId = "viewer";
	const reload = await request("GET", budget.id);
	expect(reload.status).toBe(200);
	expect(await reload.json()).toEqual([
		{ id: errands.id, name: "Errands", categoryIds: [fuel.id] },
		{
			id: essentials.id,
			name: "Weekly",
			categoryIds: expect.arrayContaining([groceries.id, fuel.id]),
		},
	]);

	activeUserId = "editor";
	expect(
		(await request("DELETE", budget.id, undefined, errands.id)).status,
	).toBe(200);
	expect(await (await request("GET", budget.id)).json()).toEqual([
		expect.objectContaining({ id: essentials.id }),
	]);
});

it("rejects Viewer writes and prevents Categories and views crossing Budget boundaries", async () => {
	const { budget, budgets, categories, groceries } = setupBudget();
	const other = budgets.create("owner", { name: "Other budget" });
	const group = categories.createGroup(other.id, { name: "Other" });
	const category = categories.createCategory(other.id, group.id, {
		name: "Other category",
	});
	const input = { name: "Weekly", categoryIds: [groceries.id] };
	const saved = await (await request("POST", budget.id, input)).json();
	const foreignInput = { name: "Changed", categoryIds: [category.id] };
	expect((await request("POST", budget.id, foreignInput)).status).toBe(404);
	expect((await request("PUT", budget.id, foreignInput, saved.id)).status).toBe(
		404,
	);
	expect((await request("PUT", other.id, foreignInput, saved.id)).status).toBe(
		404,
	);
	expect((await request("PUT", other.id, { viewIds: [saved.id] })).status).toBe(
		409,
	);
	expect((await request("DELETE", other.id, undefined, saved.id)).status).toBe(
		404,
	);

	activeUserId = "outsider";
	expect((await request("GET", budget.id)).status).toBe(403);
	activeUserId = "viewer";
	expect((await request("POST", budget.id, input)).status).toBe(403);
	expect((await request("PUT", budget.id, input, saved.id)).status).toBe(403);
	expect(
		(await request("PUT", budget.id, { viewIds: [saved.id] })).status,
	).toBe(403);
	expect((await request("DELETE", budget.id, undefined, saved.id)).status).toBe(
		403,
	);
	expect(await (await request("GET", budget.id)).json()).toEqual([
		{ id: saved.id, ...input },
	]);
});

it.each(["forecast", "zero_based"] as const)(
	"Fresh Start to %s remaps saved Categories, preserving names, order, and empty views",
	async (mode) => {
		const budgets = new BudgetService(db);
		const source = budgets.create("owner", {
			name: "Forecast source",
			mode: "forecast",
		});
		const categories = new CategoryService(db);
		const income = categories.createGroup(source.id, {
			name: "Income",
			kind: "income",
		});
		const expense = categories.createGroup(source.id, { name: "Expense" });
		const paycheck = categories.createCategory(source.id, income.id, {
			name: "Paycheck",
		});
		const groceries = categories.createCategory(source.id, expense.id, {
			name: "Groceries",
		});
		const weekly = await (
			await request("POST", source.id, {
				name: "Weekly",
				categoryIds: [groceries.id, paycheck.id],
			})
		).json();
		const paydays = await (
			await request("POST", source.id, {
				name: "Paydays",
				categoryIds: [paycheck.id],
			})
		).json();
		await request("PUT", source.id, { viewIds: [paydays.id, weekly.id] });
		const original = await (await request("GET", source.id)).json();

		const destination = budgets.freshStart("owner", source.id, {
			name: "Destination",
			month: "2026-07",
			mode,
		});
		const newCategories = categories
			.listGroupsWithCategories(destination.id)
			.flatMap((group) => group.categories);
		const groceryId = newCategories.find(
			({ name }) => name === "Groceries",
		)?.id;
		const paycheckId = newCategories.find(
			({ name }) => name === "Paycheck",
		)?.id;
		expect(groceryId).toEqual(expect.any(String));
		expect(groceryId).not.toBe(groceries.id);
		if (mode === "forecast") expect(paycheckId).toEqual(expect.any(String));
		else expect(paycheckId).toBeUndefined();
		const copied = await (await request("GET", destination.id)).json();
		expect(copied).toEqual([
			{
				id: expect.any(String),
				name: "Paydays",
				categoryIds: paycheckId ? [paycheckId] : [],
			},
			{
				id: expect.any(String),
				name: "Weekly",
				categoryIds: paycheckId ? [groceryId, paycheckId].sort() : [groceryId],
			},
		]);
		expect(copied[0].id).not.toBe(paydays.id);
		expect(copied[1].id).not.toBe(weekly.id);
		expect(await (await request("GET", source.id)).json()).toEqual(original);
	},
);
