import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { createTestDb } from "../test-utils";

const budgetId = "budget-1";

type Handler = (ctx: {
	request: Request;
	params: Record<string, string>;
}) => Promise<Response>;

describe("POST /api/budgets/$budgetId/bank-sync/transactions/$transactionId/unmatch", () => {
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
			.values({
				id: "checking",
				budgetId,
				name: "Checking",
				type: "checking",
			})
			.run();
		db.insert(schema.transaction)
			.values({
				id: "entry",
				accountId: "checking",
				date: "2025-12-01",
				amount: -500,
				cleared: true,
				reviewStatus: "needs_review",
				originalStatement: "STARBUCKS #123",
				externalTransactionId: "TRN-SB",
				matchState: "matched",
				matchedPreviousSnapshot: {
					previous: {
						cleared: false,
						originalStatement: null,
						reviewStatus: "reviewed",
					},
					imported: {
						externalTransactionId: "TRN-SB",
						date: "2025-12-02",
						amount: -500,
						originalStatement: "STARBUCKS #123",
						payeeName: null,
						memo: null,
					},
				},
			})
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

	async function unmatch(transactionId: string): Promise<Response> {
		const { Route } = await import(
			"@/routes/api/budgets/$budgetId/bank-sync/transactions/$transactionId.unmatch"
		);
		const handlers = Route.options.server?.handlers;
		const handler = (
			handlers && typeof handlers !== "function" ? handlers.POST : undefined
		) as Handler | undefined;
		if (!handler) throw new Error("Missing unmatch POST handler");
		return handler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/bank-sync/transactions/${transactionId}/unmatch`,
				{ method: "POST" },
			),
			params: { budgetId, transactionId },
		});
	}

	it("unmatches for an Editor and returns both row ids", async () => {
		const response = await unmatch("entry");

		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body).toEqual({
			restoredId: "entry",
			importedId: expect.any(String),
		});
		expect(body.importedId).not.toBe("entry");
	});

	it("rejects a Viewer with 403 and leaves the match", async () => {
		role = "viewer";

		const response = await unmatch("entry");

		expect(response.status).toBe(403);
		const row = db.select().from(schema.transaction).all();
		expect(row).toHaveLength(1);
		expect(row[0].matchState).toBe("matched");
	});
});
