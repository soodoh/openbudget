import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { mockConfig } from "../test-config";
import { createTestDb } from "../test-utils";

type Handler = (context: {
	request: Request;
	params: Record<string, string>;
}) => Promise<Response> | Response;

describe("/api/budgets/$budgetId/rules apply and undo routes", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let budgetId: string;
	let diningId: string;
	let rowId: string;
	let ruleId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		userId = generateId();
		db.insert(schema.user)
			.values({ id: userId, name: "API User", email: "api@example.com" })
			.run();
		budgetId = new BudgetService(db).create(userId, { name: "Household" }).id;
		const categories = new CategoryService(db);
		const group = categories.createGroup(budgetId, { name: "Everyday" });
		diningId = categories.createCategory(budgetId, group.id, {
			name: "Dining",
		}).id;
		const account = new AccountService(db).create(budgetId, {
			name: "Checking",
			type: "checking",
		});
		rowId = new TransactionService(db).create(budgetId, {
			accountId: account.id,
			date: "2026-03-10",
			amount: -1_250,
			payeeName: "Chipotle",
		}).id;
		ruleId = new TransactionRuleService(db).create(
			budgetId,
			{
				name: "Chipotle is Dining",
				conditions: [
					{ field: "payee", operator: "contains", value: "Chipotle" },
				],
				actions: {
					classification: { type: "setCategory", categoryId: diningId },
					addTagIds: [],
					removeTagIds: [],
				},
			},
			"owner",
		).id;
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
		vi.doUnmock("@/server/config");
	});

	async function loadHandlers(role: BudgetRole) {
		const requireBudgetAccess = vi.fn(
			async (_request: Request, _budgetId: string, minRole = "viewer") => {
				const rank = { viewer: 0, editor: 1, owner: 2 };
				if (rank[role] < rank[minRole as BudgetRole]) {
					throw Response.json({ error: "Forbidden" }, { status: 403 });
				}
				return { user: { id: userId }, budgetRole: role };
			},
		);
		vi.doMock("@/db", () => ({ db }));
		mockConfig();
		vi.doMock("@/lib/auth-middleware", () => ({ requireBudgetAccess }));
		const routes = await Promise.all([
			import("@/routes/api/budgets/$budgetId/rules/apply-preview"),
			import("@/routes/api/budgets/$budgetId/rules/apply"),
			import("@/routes/api/budgets/$budgetId/rules/undo"),
		]);
		const [preview, apply, undo] = routes.map(
			(route) =>
				(
					(route.Route.options.server?.handlers ?? {}) as Record<
						"POST",
						Handler
					>
				).POST,
		);
		const post = (handler: Handler, path: string) => (body: unknown) =>
			handler({
				request: new Request(
					`http://localhost/api/budgets/${budgetId}/rules/${path}`,
					{ method: "POST", body: JSON.stringify(body) },
				),
				params: { budgetId },
			});
		return {
			preview: post(preview, "apply-preview"),
			apply: post(apply, "apply"),
			undo: post(undo, "undo"),
		};
	}

	const category = () =>
		new TransactionService(db).getById(budgetId, rowId).categoryId;

	it("lets an Editor preview, apply, and undo a rule", async () => {
		const api = await loadHandlers("editor");

		const previewResponse = await api.preview({ ruleId });
		expect(previewResponse.status).toBe(200);
		const preview = await previewResponse.json();
		expect(preview).toMatchObject({ willUpdate: 1, reconciledMatched: 0 });

		const applyResponse = await api.apply({
			ruleId,
			previewVersion: preview.previewVersion,
		});
		expect(applyResponse.status).toBe(200);
		const { batchId } = await applyResponse.json();
		expect(category()).toBe(diningId);

		const undoResponse = await api.undo({ batchId });
		expect(await undoResponse.json()).toEqual({ restoredCount: 1 });
		expect(category()).toBeNull();
	});

	it("answers 409 when the preview is stale", async () => {
		const api = await loadHandlers("owner");

		const response = await api.apply({ ruleId, previewVersion: "stale" });

		expect(response.status).toBe(409);
		expect(category()).toBeNull();
	});

	it("rejects every apply request from a Viewer", async () => {
		const api = await loadHandlers("viewer");

		expect((await api.preview({ ruleId })).status).toBe(403);
		expect(
			(await api.apply({ ruleId, previewVersion: "anything" })).status,
		).toBe(403);
		expect((await api.undo({ batchId: "anything" })).status).toBe(403);
		expect(category()).toBeNull();
	});
});
