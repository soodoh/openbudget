import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type {
	TransactionDto,
	TransactionListResponse,
} from "@/lib/contracts/ledger";
import { generateId } from "@/lib/id";
import { createTestDb } from "../test-utils";

describe("/api/budgets/$budgetId/transactions routes (originalStatement)", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let budgetId: string;
	let accountId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		userId = generateId();
		budgetId = generateId();
		accountId = generateId();
		const now = new Date();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "API User",
				email: "tx-api@example.com",
				emailVerified: false,
				createdAt: now,
				updatedAt: now,
			})
			.run();
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: "Main Budget",
				currency: "USD",
				createdBy: userId,
				createdAt: now,
				updatedAt: now,
			})
			.run();
		db.insert(schema.financialAccount)
			.values({
				id: accountId,
				budgetId,
				name: "Checking",
				type: "checking",
				onBudget: true,
				closed: false,
				createdAt: now,
				updatedAt: now,
			})
			.run();
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	async function loadHandlers() {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireBudgetAccess: vi.fn(async () => ({
				user: { id: userId },
				budgetRole: "editor",
			})),
		}));

		const listRoute = await import(
			"@/routes/api/budgets/$budgetId/transactions/index"
		);
		const detailRoute = await import(
			"@/routes/api/budgets/$budgetId/transactions/$transactionId"
		);
		const bulkRoute = await import(
			"@/routes/api/budgets/$budgetId/transactions/bulk"
		);
		const listHandlers = listRoute.Route.options.server?.handlers;
		const detailHandlers = detailRoute.Route.options.server?.handlers;
		const bulkHandlers = bulkRoute.Route.options.server?.handlers;
		if (
			!listHandlers ||
			typeof listHandlers === "function" ||
			!detailHandlers ||
			typeof detailHandlers === "function" ||
			!bulkHandlers ||
			typeof bulkHandlers === "function"
		) {
			throw new Error("Missing transaction route handlers");
		}
		const getList = listHandlers.GET;
		const postTx = listHandlers.POST;
		const getDetail = detailHandlers.GET;
		const patchTx = detailHandlers.PATCH;
		const postBulk = bulkHandlers.POST;
		if (
			typeof getList !== "function" ||
			typeof postTx !== "function" ||
			typeof getDetail !== "function" ||
			typeof patchTx !== "function" ||
			typeof postBulk !== "function"
		) {
			throw new Error("Missing GET/POST/PATCH/bulk transaction handlers");
		}
		return { getList, postTx, getDetail, patchTx, postBulk };
	}

	it("returns originalStatement on POST/GET, matches it in GET search, and rejects PATCH mutations with 422", async () => {
		const { getList, postTx, getDetail, patchTx } = await loadHandlers();

		const createRes = await postTx({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions`,
				{
					method: "POST",
					body: JSON.stringify({
						accountId,
						date: "2026-03-10",
						amount: -1450,
						payeeName: "SQ *COFFEE BAR #7",
						originalStatement: "SQ *COFFEE BAR #7",
					}),
				},
			),
			params: { budgetId },
		} as Parameters<typeof postTx>[0]);
		if (!(createRes instanceof Response)) throw new Error("Expected Response");
		expect(createRes.status).toBe(201);
		const created = (await createRes.json()) as TransactionDto;
		expect(created.originalStatement).toBe("SQ *COFFEE BAR #7");

		// Renaming Payee via PATCH succeeds and preserves originalStatement
		const renameRes = await patchTx({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions/${created.id}`,
				{
					method: "PATCH",
					body: JSON.stringify({ payeeName: "Coffee Bar", memo: "Morning" }),
				},
			),
			params: { budgetId, transactionId: created.id },
		} as Parameters<typeof patchTx>[0]);
		if (!(renameRes instanceof Response)) throw new Error("Expected Response");
		expect(renameRes.status).toBe(200);
		expect(await renameRes.json()).toMatchObject({
			id: created.id,
			payeeName: "Coffee Bar",
			originalStatement: "SQ *COFFEE BAR #7",
		});

		// Passing originalStatement in PATCH is rejected with 422
		for (const payload of [
			{ originalStatement: "Modified" },
			{ originalStatement: null },
			{ payeeName: "Blocked", originalStatement: "Modified" },
		]) {
			const rejectRes = await patchTx({
				request: new Request(
					`http://localhost/api/budgets/${budgetId}/transactions/${created.id}`,
					{
						method: "PATCH",
						body: JSON.stringify(payload),
					},
				),
				params: { budgetId, transactionId: created.id },
			} as Parameters<typeof patchTx>[0]);
			if (!(rejectRes instanceof Response))
				throw new Error("Expected Response");
			expect(rejectRes.status).toBe(422);
		}

		// GET detail still has untouched originalStatement and previous payeeName
		const detailRes = await getDetail({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions/${created.id}`,
			),
			params: { budgetId, transactionId: created.id },
		} as Parameters<typeof getDetail>[0]);
		if (!(detailRes instanceof Response)) throw new Error("Expected Response");
		expect(detailRes.status).toBe(200);
		expect(await detailRes.json()).toMatchObject({
			id: created.id,
			payeeName: "Coffee Bar",
			originalStatement: "SQ *COFFEE BAR #7",
		});

		// GET list search matches originalStatement after Payee rename
		const searchRes = await getList({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions?search=${encodeURIComponent("sq *coffee bar")}`,
			),
			params: { budgetId },
		} as Parameters<typeof getList>[0]);
		if (!(searchRes instanceof Response)) throw new Error("Expected Response");
		expect(searchRes.status).toBe(200);
		const listBody = (await searchRes.json()) as TransactionListResponse;
		expect(listBody.transactions.map((t) => t.id)).toEqual([created.id]);
	});

	it("supports transaction/split tag attachment, ANY/ALL/Exclude query filtering, and bulk add_tags/remove_tags", async () => {
		const { getList, postTx, postBulk } = await loadHandlers();

		const tagA = generateId();
		const tagB = generateId();
		db.insert(schema.tag)
			.values([
				{ id: tagA, budgetId, name: "Tax", color: "purple", sortOrder: 0 },
				{ id: tagB, budgetId, name: "Business", color: "teal", sortOrder: 1 },
			])
			.run();

		const createTx = async (body: Record<string, unknown>) => {
			const res = await postTx({
				request: new Request(
					`http://localhost/api/budgets/${budgetId}/transactions`,
					{
						method: "POST",
						body: JSON.stringify(body),
					},
				),
				params: { budgetId },
			} as Parameters<typeof postTx>[0]);
			if (!(res instanceof Response)) throw new Error("Expected Response");
			expect(res.status).toBe(201);
			return (await res.json()) as TransactionDto;
		};

		const txA = await createTx({
			accountId,
			date: "2026-03-01",
			amount: -1000,
			tagIds: [tagA],
		});
		const txSplitBoth = await createTx({
			accountId,
			date: "2026-03-02",
			amount: -2000,
			splits: [
				{ categoryId: null, amount: -1000, tagIds: [tagA] },
				{ categoryId: null, amount: -1000, tagIds: [tagB] },
			],
		});
		const txNone = await createTx({
			accountId,
			date: "2026-03-03",
			amount: -500,
		});

		const fetchIds = async (qs: string) => {
			const res = await getList({
				request: new Request(
					`http://localhost/api/budgets/${budgetId}/transactions?${qs}`,
				),
				params: { budgetId },
			} as Parameters<typeof getList>[0]);
			if (!(res instanceof Response)) throw new Error("Expected Response");
			expect(res.status).toBe(200);
			return ((await res.json()) as TransactionListResponse).transactions.map(
				(t) => t.id,
			);
		};

		expect(
			await fetchIds(`tagIds=${tagA}&tagIds=${tagB}&tagFilterMode=any`),
		).toEqual([txSplitBoth.id, txA.id]);
		expect(await fetchIds(`tagIds=${tagA},${tagB}&tagFilterMode=all`)).toEqual([
			txSplitBoth.id,
		]);
		expect(
			await fetchIds(`tagIds=${tagA}&tagIds=${tagB}&tagFilterMode=exclude`),
		).toEqual([txNone.id]);

		// Invalid tagFilterMode returns 400
		const badRes = await getList({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions?tagIds=${tagA}&tagFilterMode=invalid`,
			),
			params: { budgetId },
		} as Parameters<typeof getList>[0]);
		if (!(badRes instanceof Response)) throw new Error("Expected Response");
		expect(badRes.status).toBe(400);

		// Bulk add_tags and remove_tags
		const bulkAddRes = await postBulk({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions/bulk`,
				{
					method: "POST",
					body: JSON.stringify({
						transactionIds: [txNone.id],
						action: "add_tags",
						tagIds: [tagB],
					}),
				},
			),
			params: { budgetId },
		} as Parameters<typeof postBulk>[0]);
		if (!(bulkAddRes instanceof Response)) throw new Error("Expected Response");
		expect(bulkAddRes.status).toBe(200);
		expect(await fetchIds(`tagIds=${tagB}&tagFilterMode=any`)).toEqual([
			txNone.id,
			txSplitBoth.id,
		]);

		const bulkRemoveRes = await postBulk({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions/bulk`,
				{
					method: "POST",
					body: JSON.stringify({
						transactionIds: [txNone.id],
						action: "remove_tags",
						tagIds: [tagB],
					}),
				},
			),
			params: { budgetId },
		} as Parameters<typeof postBulk>[0]);
		if (!(bulkRemoveRes instanceof Response))
			throw new Error("Expected Response");
		expect(bulkRemoveRes.status).toBe(200);
		expect(await fetchIds(`tagIds=${tagB}&tagFilterMode=any`)).toEqual([
			txSplitBoth.id,
		]);
	});
});
