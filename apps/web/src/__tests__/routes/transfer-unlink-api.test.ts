import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { createTestDb } from "../test-utils";

const budgetId = "budget-1";

type Handler = (ctx: {
	request: Request;
	params: Record<string, string>;
}) => Promise<Response>;

describe("POST /api/budgets/$budgetId/bank-sync/transactions/$transactionId/unlink", () => {
	let db: ReturnType<typeof createTestDb>;
	let role: BudgetRole;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "user-1", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(schema.budget)
			.values({ id: budgetId, name: "Household", createdBy: "user-1" })
			.run();
		db.insert(schema.financialAccount)
			.values([
				{ id: "checking", budgetId, name: "Checking", type: "checking" },
				{ id: "visa", budgetId, name: "Visa", type: "credit_card" },
			])
			.run();
		const paired = {
			cleared: true,
			reviewStatus: "needs_review" as const,
			matchState: "transfer_auto_paired" as const,
			transferPairSnapshot: { categoryId: null },
		};
		db.insert(schema.transaction)
			.values([
				{
					...paired,
					id: "out",
					accountId: "checking",
					date: "2025-12-02",
					amount: -50_000,
					externalTransactionId: "CHK-PAY",
					transferTransactionId: "in",
				},
				{
					...paired,
					id: "in",
					accountId: "visa",
					date: "2025-12-04",
					amount: 50_000,
					externalTransactionId: "VISA-PAY",
					transferTransactionId: "out",
				},
			])
			.run();
		role = "editor";
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireBudgetAccess: vi.fn(async () => ({
				user: { id: "user-1" },
				budgetRole: role,
			})),
		}));
	});

	afterEach(() => {
		vi.doUnmock("@/lib/auth-middleware");
		vi.doUnmock("@/db");
	});

	async function unlink(transactionId: string): Promise<Response> {
		const { Route } = await import(
			"@/routes/api/budgets/$budgetId/bank-sync/transactions/$transactionId.unlink"
		);
		const handlers = Route.options.server?.handlers;
		const handler = (
			handlers && typeof handlers !== "function" ? handlers.POST : undefined
		) as Handler | undefined;
		if (!handler) throw new Error("Missing unlink POST handler");
		return handler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/bank-sync/transactions/${transactionId}/unlink`,
				{ method: "POST" },
			),
			params: { budgetId, transactionId },
		});
	}

	const states = () =>
		db
			.select({
				id: schema.transaction.id,
				matchState: schema.transaction.matchState,
				transferTransactionId: schema.transaction.transferTransactionId,
			})
			.from(schema.transaction)
			.orderBy(schema.transaction.id)
			.all();

	it("unlinks for an Editor and returns both row ids", async () => {
		const response = await unlink("out");

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ transactionIds: ["out", "in"] });
		expect(states()).toEqual([
			{ id: "in", matchState: "none", transferTransactionId: null },
			{ id: "out", matchState: "none", transferTransactionId: null },
		]);
	});

	it("rejects a Viewer with 403 and leaves the transfer", async () => {
		role = "viewer";

		const response = await unlink("out");

		expect(response.status).toBe(403);
		expect(states()).toEqual([
			{
				id: "in",
				matchState: "transfer_auto_paired",
				transferTransactionId: "out",
			},
			{
				id: "out",
				matchState: "transfer_auto_paired",
				transferTransactionId: "in",
			},
		]);
	});
});
