import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { mockConfig } from "../test-config";
import { createTestDb } from "../test-utils";

describe("/api/budgets/$budgetId/accounts routes RBAC & typed Tracking Accounts", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let budgetId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		userId = generateId();
		budgetId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "API User",
				email: "accounts-api@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: "Household",
				createdBy: userId,
			})
			.run();
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
		vi.doUnmock("@/server/config");
	});

	async function loadHandlers(initialRole: BudgetRole = "owner") {
		mockConfig();
		let currentRole: BudgetRole = initialRole;
		const requireBudgetAccess = vi.fn(
			async (
				_request: Request,
				_budgetId: string,
				minRole: BudgetRole = "viewer",
			) => {
				const rank = { viewer: 0, editor: 1, owner: 2 };
				if (rank[currentRole] < rank[minRole]) {
					throw Response.json({ error: "Forbidden" }, { status: 403 });
				}
				return {
					user: { id: userId },
					budgetRole: currentRole,
				};
			},
		);
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({ requireBudgetAccess }));

		const indexRoute = await import(
			"@/routes/api/budgets/$budgetId/accounts/index"
		);
		const detailRoute = await import(
			"@/routes/api/budgets/$budgetId/accounts/$accountId"
		);
		const indexHandlers = indexRoute.Route.options.server?.handlers;
		const detailHandlers = detailRoute.Route.options.server?.handlers;
		if (
			!indexHandlers ||
			typeof indexHandlers === "function" ||
			!detailHandlers ||
			typeof detailHandlers === "function"
		) {
			throw new Error("Missing route handlers");
		}
		const listHandler = indexHandlers.GET;
		const createHandler = indexHandlers.POST;
		const getHandler = detailHandlers.GET;
		const patchHandler = detailHandlers.PATCH;
		const deleteHandler = detailHandlers.DELETE;
		if (
			typeof listHandler !== "function" ||
			typeof createHandler !== "function" ||
			typeof getHandler !== "function" ||
			typeof patchHandler !== "function" ||
			typeof deleteHandler !== "function"
		) {
			throw new Error("Missing GET/POST/PATCH/DELETE account handlers");
		}

		return {
			listHandler,
			createHandler,
			getHandler,
			patchHandler,
			deleteHandler,
			setRole: (role: BudgetRole) => {
				currentRole = role;
			},
		};
	}

	it("lets an Editor create and edit a Loan Account's terms, and answers 422 and 403 for what isn't allowed", async () => {
		const { createHandler, patchHandler, getHandler, setRole } =
			await loadHandlers("editor");
		const url = `http://localhost/api/budgets/${budgetId}/accounts`;
		const create = async (body: object) =>
			(await createHandler({
				request: new Request(url, {
					method: "POST",
					body: JSON.stringify({ name: "Car", type: "loan_auto", ...body }),
				}),
				params: { budgetId },
			} as Parameters<typeof createHandler>[0])) as Response;
		const patch = async (accountId: string, body: object) =>
			(await patchHandler({
				request: new Request(`${url}/${accountId}`, {
					method: "PATCH",
					body: JSON.stringify(body),
				}),
				params: { budgetId, accountId },
			} as Parameters<typeof patchHandler>[0])) as Response;
		const loanTerms = {
			aprBasisPoints: 499,
			minimumPayment: 30_000,
			monthlyEscrowFees: 0,
			paymentDueDay: 12,
		};

		const created = await create({ openingBalance: -900_000, loanTerms });
		expect(created.status).toBe(201);
		const loan = await created.json();
		expect(loan).toMatchObject({ onBudget: false, loanTerms });

		const patched = await patch(loan.id, { loanTerms: { paymentDueDay: 31 } });
		expect(patched.status).toBe(200);
		expect(await patched.json()).toMatchObject({
			loanTerms: { ...loanTerms, paymentDueDay: 31 },
		});

		const toggled = await patch(loan.id, { autoInterestEnabled: false });
		expect(toggled.status).toBe(200);
		expect(await toggled.json()).toMatchObject({ autoInterestEnabled: false });

		expect((await create({ onBudget: true })).status).toBe(422);
		expect((await create({ type: "checking", loanTerms })).status).toBe(422);
		const badDay = await patch(loan.id, { loanTerms: { paymentDueDay: 32 } });
		expect(badDay.status).toBe(400);
		expect((await badDay.json()).error).toContain(
			"Payment due day must be from 1 to 31",
		);

		setRole("viewer");
		expect((await create({ loanTerms })).status).toBe(403);
		expect((await patch(loan.id, { loanTerms })).status).toBe(403);
		expect((await patch(loan.id, { autoInterestEnabled: true })).status).toBe(
			403,
		);
		const read = (await getHandler({
			request: new Request(`${url}/${loan.id}`),
			params: { budgetId, accountId: loan.id },
		} as Parameters<typeof getHandler>[0])) as Response;
		expect(await read.json()).toMatchObject({
			loanTerms: { ...loanTerms, paymentDueDay: 31 },
			autoInterestEnabled: false,
		});
	});

	it("allows Owner and Editor to create typed Tracking Accounts, switch subtypes, and edit notes while Viewer is strictly read-only", async () => {
		const {
			listHandler,
			createHandler,
			getHandler,
			patchHandler,
			deleteHandler,
			setRole,
		} = await loadHandlers("owner");

		const createRes = await createHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts`,
				{
					method: "POST",
					body: JSON.stringify({
						name: "Lake House",
						type: "real_estate",
						openingBalance: 32000000,
						notes: "County assessment",
					}),
				},
			),
			params: { budgetId },
		} as Parameters<typeof createHandler>[0]);
		if (!(createRes instanceof Response)) throw new Error("Expected Response");
		expect(createRes.status).toBe(201);
		const created = await createRes.json();
		expect(created).toMatchObject({
			name: "Lake House",
			type: "real_estate",
			onBudget: false,
			notes: "County assessment",
		});

		// Editor can switch subtype and edit notes even with opening transaction
		setRole("editor");
		const editorPatch = await patchHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${created.id}`,
				{
					method: "PATCH",
					body: JSON.stringify({
						type: "valuable",
						notes: "Reclassified by editor",
					}),
				},
			),
			params: { budgetId, accountId: created.id },
		} as Parameters<typeof patchHandler>[0]);
		if (!(editorPatch instanceof Response))
			throw new Error("Expected Response");
		expect(editorPatch.status).toBe(200);
		expect(await editorPatch.json()).toMatchObject({
			type: "valuable",
			onBudget: false,
			notes: "Reclassified by editor",
		});

		// Viewer can GET list and detail, but POST/PATCH/DELETE return 403
		setRole("viewer");
		const viewerList = await listHandler({
			request: new Request(`http://localhost/api/budgets/${budgetId}/accounts`),
			params: { budgetId },
		} as Parameters<typeof listHandler>[0]);
		if (!(viewerList instanceof Response)) throw new Error("Expected Response");
		expect(viewerList.status).toBe(200);

		const viewerDetail = await getHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${created.id}`,
			),
			params: { budgetId, accountId: created.id },
		} as Parameters<typeof getHandler>[0]);
		if (!(viewerDetail instanceof Response))
			throw new Error("Expected Response");
		expect(viewerDetail.status).toBe(200);
		expect(await viewerDetail.json()).toMatchObject({
			type: "valuable",
			notes: "Reclassified by editor",
		});

		const viewerPost = await createHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts`,
				{
					method: "POST",
					body: JSON.stringify({ name: "Sneaky Asset", type: "other_asset" }),
				},
			),
			params: { budgetId },
		} as Parameters<typeof createHandler>[0]);
		if (!(viewerPost instanceof Response)) throw new Error("Expected Response");
		expect(viewerPost.status).toBe(403);

		const viewerPatch = await patchHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${created.id}`,
				{
					method: "PATCH",
					body: JSON.stringify({
						type: "other_liability",
						notes: "Unauthorized note",
					}),
				},
			),
			params: { budgetId, accountId: created.id },
		} as Parameters<typeof patchHandler>[0]);
		if (!(viewerPatch instanceof Response))
			throw new Error("Expected Response");
		expect(viewerPatch.status).toBe(403);

		const viewerDelete = await deleteHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${created.id}`,
				{ method: "DELETE" },
			),
			params: { budgetId, accountId: created.id },
		} as Parameters<typeof deleteHandler>[0]);
		if (!(viewerDelete instanceof Response))
			throw new Error("Expected Response");
		expect(viewerDelete.status).toBe(403);
	});

	it("returns 409 when DELETE targets an account referenced by a Transaction Rule and deletes unreferenced accounts", async () => {
		const { createHandler, deleteHandler, listHandler } =
			await loadHandlers("owner");

		const createEmpty = async (name: string) => {
			const res = await createHandler({
				request: new Request(
					`http://localhost/api/budgets/${budgetId}/accounts`,
					{
						method: "POST",
						body: JSON.stringify({ name, type: "savings" }),
					},
				),
				params: { budgetId },
			} as Parameters<typeof createHandler>[0]);
			if (!(res instanceof Response)) throw new Error("Expected Response");
			return (await res.json()) as { id: string; name: string };
		};

		const savings = await createEmpty("Savings");
		const unused = await createEmpty("Unused");
		const rules = new TransactionRuleService(db);
		const rule = rules.create(
			budgetId,
			{
				name: "Transfer to Savings",
				conditions: [{ field: "memo", operator: "contains", value: "SAVE" }],
				actions: {
					classification: {
						type: "convertToTransfer",
						targetAccountId: savings.id,
					},
				},
			},
			"owner",
		);

		const conflict = await deleteHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${savings.id}`,
				{ method: "DELETE" },
			),
			params: { budgetId, accountId: savings.id },
		} as Parameters<typeof deleteHandler>[0]);
		if (!(conflict instanceof Response)) throw new Error("Expected Response");
		expect(conflict.status).toBe(409);
		expect(await conflict.json()).toEqual({
			error: "Remove this account from Transaction Rules before deleting it",
		});

		const deleted = await deleteHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/accounts/${unused.id}`,
				{ method: "DELETE" },
			),
			params: { budgetId, accountId: unused.id },
		} as Parameters<typeof deleteHandler>[0]);
		if (!(deleted instanceof Response)) throw new Error("Expected Response");
		expect(deleted.status).toBe(200);

		const remaining = await listHandler({
			request: new Request(`http://localhost/api/budgets/${budgetId}/accounts`),
			params: { budgetId },
		} as Parameters<typeof listHandler>[0]);
		if (!(remaining instanceof Response)) throw new Error("Expected Response");
		expect(await remaining.json()).toEqual([
			expect.objectContaining({ id: savings.id }),
		]);
		expect(rules.list(budgetId)).toEqual([rule]);
	});
});
