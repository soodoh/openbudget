import { afterEach, expect, it, vi } from "vitest";
import { budgetMember, user } from "@/db/schema";
import { BudgetService } from "@/lib/services/budget-service";
import { createTestDb } from "../test-utils";

afterEach(() => {
	vi.doUnmock("@/db");
	vi.doUnmock("@/lib/auth");
});

it("persists Hide Amounts for a Viewer across Fresh Start without changing either member’s role or the owner's preference", async () => {
	vi.resetModules();
	const db = createTestDb();
	db.insert(user)
		.values([
			{ id: "owner", name: "Owner", email: "owner@example.com" },
			{ id: "viewer", name: "Viewer", email: "viewer@example.com" },
		])
		.run();
	const budgets = new BudgetService(db);
	const source = budgets.create("owner", {
		name: "Shared Budget",
		mode: "zero_based",
	});
	db.insert(budgetMember)
		.values({
			id: "viewer-membership",
			budgetId: source.id,
			userId: "viewer",
			role: "viewer",
		})
		.run();
	vi.doMock("@/db", () => ({ db }));
	vi.doMock("@/lib/auth", () => ({
		auth: {
			api: {
				getSession: async ({ headers }: { headers: Headers }) => {
					const id = headers.get("x-test-user");
					return id ? { user: { id } } : null;
				},
			},
		},
	}));

	const { Route } = await import("@/routes/api/settings/hide-amounts");
	const handlers = Route.options.server?.handlers;
	if (!handlers || typeof handlers === "function")
		throw new Error("Missing settings handlers");
	const { GET, PUT } = handlers;

	async function request(actor?: string, body?: unknown) {
		const method = body === undefined ? "GET" : "PUT";
		const handler = method === "GET" ? GET : PUT;
		if (typeof handler !== "function")
			throw new Error(`Missing ${method} handler`);
		try {
			const response = await handler({
				request: new Request("http://localhost/api/settings/hide-amounts", {
					method,
					headers: actor ? { "x-test-user": actor } : {},
					body: JSON.stringify(body),
				}),
			} as Parameters<typeof handler>[0]);
			if (!(response instanceof Response)) throw new Error("Expected Response");
			return response;
		} catch (error) {
			if (error instanceof Response) return error;
			throw error;
		}
	}

	expect(await request()).toMatchObject({ status: 401 });
	expect(await request("viewer", { hideAmounts: "true" })).toMatchObject({
		status: 400,
	});
	expect(await (await request("viewer")).json()).toEqual({
		hideAmounts: false,
	});
	expect(await (await request("viewer", { hideAmounts: true })).json()).toEqual(
		{ hideAmounts: true },
	);

	const fresh = budgets.freshStart("owner", source.id, {
		name: "Fresh Budget",
		month: "2026-04",
	});
	expect(budgets.listForUser("viewer")).toContainEqual(
		expect.objectContaining({ id: source.id, role: "viewer" }),
	);
	expect(budgets.listForUser("owner")).toContainEqual(
		expect.objectContaining({ id: fresh.id, role: "owner" }),
	);
	expect(await (await request("viewer")).json()).toEqual({ hideAmounts: true });
	expect(await (await request("owner")).json()).toEqual({ hideAmounts: false });
	expect(await request("viewer", { hideAmounts: false })).toMatchObject({
		status: 200,
	});
	expect(await (await request("viewer")).json()).toEqual({
		hideAmounts: false,
	});
});
