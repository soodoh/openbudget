import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { CategoryService } from "@/lib/services/category-service";
import { createTestDb } from "../test-utils";

describe("/api/budgets/$budgetId/loans routes RBAC & domain validation", () => {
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
				name: "Loans API User",
				email: "loans-api@example.com",
				emailVerified: true,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: "Household",
				mode: "zero_based",
				createdBy: userId,
			})
			.run();
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	async function loadHandlers(initialRole: BudgetRole = "owner") {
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
			"@/routes/api/budgets/$budgetId/loans/index"
		);
		const detailRoute = await import(
			"@/routes/api/budgets/$budgetId/loans/$accountId"
		);
		const cardRoute = await import(
			"@/routes/api/budgets/$budgetId/loans/credit-cards.$accountId"
		);

		const indexHandlers = indexRoute.Route.options.server?.handlers;
		const detailHandlers = detailRoute.Route.options.server?.handlers;
		const cardHandlers = cardRoute.Route.options.server?.handlers;
		if (
			!indexHandlers ||
			typeof indexHandlers === "function" ||
			!detailHandlers ||
			typeof detailHandlers === "function" ||
			!cardHandlers ||
			typeof cardHandlers === "function"
		) {
			throw new Error("Missing loans route handlers");
		}
		const getOverview = indexHandlers.GET;
		const createLoan = indexHandlers.POST;
		const patchLoan = detailHandlers.PATCH;
		const patchCard = cardHandlers.PATCH;
		if (
			typeof getOverview !== "function" ||
			typeof createLoan !== "function" ||
			typeof patchLoan !== "function" ||
			typeof patchCard !== "function"
		) {
			throw new Error("Missing GET/POST/PATCH handlers");
		}

		return {
			getOverview,
			createLoan,
			patchLoan,
			patchCard,
			setRole: (role: BudgetRole) => {
				currentRole = role;
			},
		};
	}

	it("allows Owner/Editor to create and update Loan Accounts and Credit Card terms, while Viewer can read overview but is blocked from mutations", async () => {
		const catService = new CategoryService(db);
		const group = catService.createGroup(budgetId, { name: "Debt" });
		const card = new AccountService(db).create(budgetId, {
			name: "Sapphire",
			type: "credit_card",
			openingBalance: -500_000,
			openingDate: "2026-05-01",
		});

		const { getOverview, createLoan, patchLoan, patchCard, setRole } =
			await loadHandlers("owner");

		const createRes = await createLoan({
			request: new Request(`http://localhost/api/budgets/${budgetId}/loans`, {
				method: "POST",
				body: JSON.stringify({
					name: "Auto Loan",
					type: "loan_auto",
					principalBalance: 1_850_000,
					openingDate: "2026-05-01",
					aprBasisPoints: 610,
					minimumPayment: 44_000,
					monthlyEscrowFees: 0,
					paymentDueDay: 15,
					createPairedCategory: {
						groupId: group.id,
						name: "Auto Loan Payment",
					},
				}),
			}),
			params: { budgetId },
		} as Parameters<typeof createLoan>[0]);
		if (!(createRes instanceof Response)) throw new Error("Expected Response");
		expect(createRes.status).toBe(201);
		const created = await createRes.json();
		expect(created).toMatchObject({
			name: "Auto Loan",
			type: "loan_auto",
			principalBalance: 1_850_000,
			profile: {
				aprBasisPoints: 610,
				minimumPayment: 44_000,
				pairedCategoryName: "Auto Loan Payment",
				pairedTargetAmount: 44_000,
			},
		});

		// Editor updates autoInterestEnabled and Credit Card APR/minimum
		setRole("editor");
		const patchRes = await patchLoan({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/loans/${created.accountId}`,
				{
					method: "PATCH",
					body: JSON.stringify({ autoInterestEnabled: false }),
				},
			),
			params: { budgetId, accountId: created.accountId },
		} as Parameters<typeof patchLoan>[0]);
		if (!(patchRes instanceof Response)) throw new Error("Expected Response");
		expect(patchRes.status).toBe(200);
		expect((await patchRes.json()).profile.autoInterestEnabled).toBe(false);

		const cardRes = await patchCard({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/loans/credit-cards/${card.id}`,
				{
					method: "PATCH",
					body: JSON.stringify({
						aprBasisPoints: 2299,
						minimumPayment: 15_000,
					}),
				},
			),
			params: { budgetId, accountId: card.id },
		} as Parameters<typeof patchCard>[0]);
		if (!(cardRes instanceof Response)) throw new Error("Expected Response");
		expect(cardRes.status).toBe(200);
		expect(await cardRes.json()).toMatchObject({
			accountId: card.id,
			aprBasisPoints: 2299,
			minimumPayment: 15_000,
		});

		// Viewer can GET overview, cannot POST/PATCH
		setRole("viewer");
		const getRes = await getOverview({
			request: new Request(`http://localhost/api/budgets/${budgetId}/loans`),
			params: { budgetId },
		} as Parameters<typeof getOverview>[0]);
		if (!(getRes instanceof Response)) throw new Error("Expected Response");
		expect(getRes.status).toBe(200);
		const overview = await getRes.json();
		expect(overview.loans).toHaveLength(1);
		expect(overview.creditCards).toHaveLength(1);

		const viewerPatch = await patchLoan({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/loans/${created.accountId}`,
				{
					method: "PATCH",
					body: JSON.stringify({ autoInterestEnabled: true }),
				},
			),
			params: { budgetId, accountId: created.accountId },
		} as Parameters<typeof patchLoan>[0]);
		if (!(viewerPatch instanceof Response))
			throw new Error("Expected Response");
		expect(viewerPatch.status).toBe(403);
	});
});
