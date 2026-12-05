import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	budget,
	budgetMember,
	category,
	categoryGroup,
	financialAccount,
	user,
} from "@/db/schema";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

const params = { budgetId: "household" };
function request(path: string, userId = "viewer") {
	return {
		params,
		request: new Request(`http://localhost/api/budgets/household/${path}`, {
			headers: { "x-test-user": userId },
		}),
	};
}

describe("Scheduled Transaction catch-up on authorized loads", () => {
	let db: ReturnType<typeof createTestDb>;

	beforeEach(() => {
		vi.resetModules();
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2024-04-02T12:00:00Z"));
		db = createTestDb();
		db.insert(user)
			.values([
				{ id: "owner", name: "Owner", email: "owner@example.com" },
				{ id: "viewer", name: "Viewer", email: "viewer@example.com" },
				{ id: "outsider", name: "Outsider", email: "outsider@example.com" },
			])
			.run();
		db.insert(budget)
			.values({ id: params.budgetId, name: "Household", createdBy: "owner" })
			.run();
		db.insert(budgetMember)
			.values({
				id: "membership",
				budgetId: params.budgetId,
				userId: "viewer",
				role: "viewer",
			})
			.run();
		db.insert(financialAccount)
			.values({
				id: "checking",
				budgetId: params.budgetId,
				name: "Checking",
				type: "checking",
			})
			.run();
		db.insert(categoryGroup)
			.values({ id: "housing", budgetId: params.budgetId, name: "Housing" })
			.run();
		db.insert(category)
			.values({ id: "rent", groupId: "housing", name: "Rent" })
			.run();
		new ScheduledTransactionService(db).create(params.budgetId, {
			accountId: "checking",
			categoryId: "rent",
			frequency: "monthly",
			nextDate: "2024-04-01",
			amount: -1500,
		});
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
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
	});

	it("posts for a Viewer opening the Budget and returns the updated Activity and upcoming projection", async () => {
		const { Route } = await import("@/routes/api/budgets/$budgetId/grid");
		const handlers = Route.options.server?.handlers;
		if (
			!handlers ||
			typeof handlers === "function" ||
			typeof handlers.GET !== "function"
		) {
			throw new Error("Missing Budget grid GET");
		}
		const get = handlers.GET;
		const loadGrid = (userId: string) =>
			get(request("grid?month=2024-04", userId) as Parameters<typeof get>[0]);

		await expect(loadGrid("outsider")).rejects.toMatchObject({ status: 403 });
		expect(
			new TransactionService(db).list(params.budgetId).transactions,
		).toEqual([]);

		const response = await loadGrid("viewer");
		if (!(response instanceof Response))
			throw new Error("Expected grid response");
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			summary: { totalActivity: -1500 },
			groups: expect.arrayContaining([
				expect.objectContaining({
					id: "housing",
					categories: [
						expect.objectContaining({
							id: "rent",
							plan: expect.objectContaining({ scheduledCount: 0 }),
						}),
					],
				}),
			]),
		});
	});

	it("posts only once for overlapping Viewer register loads and returns the new Needs Review entry", async () => {
		const { Route } = await import(
			"@/routes/api/budgets/$budgetId/transactions/index"
		);
		const handlers = Route.options.server?.handlers;
		if (
			!handlers ||
			typeof handlers === "function" ||
			typeof handlers.GET !== "function"
		) {
			throw new Error("Missing register transactions GET");
		}
		const get = handlers.GET;
		const loadRegister = (userId: string) =>
			get(
				request(
					"transactions?accountId=checking&reviewStatus=needs_review",
					userId,
				) as Parameters<typeof get>[0],
			);
		await expect(loadRegister("outsider")).resolves.toMatchObject({
			status: 403,
		});
		expect(
			new TransactionService(db).list(params.budgetId).transactions,
		).toEqual([]);

		const responses = await Promise.all([
			loadRegister("viewer"),
			loadRegister("viewer"),
		]);
		const entries = await Promise.all(
			responses.map(async (response) => {
				if (!(response instanceof Response))
					throw new Error("Expected register response");
				expect(response.status).toBe(200);
				return (await response.json()).transactions;
			}),
		);
		expect(entries[0]).toMatchObject([
			{
				accountId: "checking",
				date: "2024-04-01",
				amount: -1500,
				reviewStatus: "needs_review",
				cleared: false,
			},
		]);
		expect(entries[1]).toEqual(entries[0]);
	});

	it("returns balances after catch-up when the register accounts request arrives first", async () => {
		const { Route } = await import(
			"@/routes/api/budgets/$budgetId/accounts/index"
		);
		const handlers = Route.options.server?.handlers;
		if (
			!handlers ||
			typeof handlers === "function" ||
			typeof handlers.GET !== "function"
		) {
			throw new Error("Missing accounts GET");
		}
		const get = handlers.GET;
		await expect(
			get(request("accounts", "outsider") as Parameters<typeof get>[0]),
		).resolves.toMatchObject({ status: 403 });
		expect(
			new TransactionService(db).list(params.budgetId).transactions,
		).toEqual([]);

		const response = await get(
			request("accounts") as Parameters<typeof get>[0],
		);
		if (!(response instanceof Response))
			throw new Error("Expected accounts response");
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject([
			{
				id: "checking",
				workingBalance: -1500,
				clearedBalance: 0,
				unclearedBalance: -1500,
			},
		]);
	});

	it("returns the advanced Upcoming date even when that register request arrives first", async () => {
		const { Route } = await import(
			"@/routes/api/budgets/$budgetId/scheduled-transactions/index"
		);
		const handlers = Route.options.server?.handlers;
		if (
			!handlers ||
			typeof handlers === "function" ||
			typeof handlers.GET !== "function"
		) {
			throw new Error("Missing Upcoming schedules GET");
		}
		const get = handlers.GET;
		const response = await get(
			request("scheduled-transactions") as Parameters<typeof get>[0],
		);
		if (!(response instanceof Response))
			throw new Error("Expected Upcoming response");
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject([
			{ accountId: "checking", nextDate: "2024-05-01", status: "active" },
		]);
	});
});
