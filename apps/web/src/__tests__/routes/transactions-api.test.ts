import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type {
	TransactionDto,
	TransactionListResponse,
} from "@/lib/contracts/ledger";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

describe("/api/budgets/$budgetId/transactions routes (originalStatement, Review Queue & RBAC)", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let budgetId: string;
	let accountId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		userId = generateId();
		budgetId = generateId();
		const now = new Date();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Member User",
				email: "member@example.com",
				emailVerified: false,
				createdAt: now,
				updatedAt: now,
			})
			.run();
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: "Household",
				currency: "USD",
				createdBy: userId,
				createdAt: now,
				updatedAt: now,
			})
			.run();
		db.insert(schema.budgetMember)
			.values({
				id: generateId(),
				budgetId,
				userId,
				role: "owner",
			})
			.run();
		accountId = new AccountService(db).create(budgetId, {
			name: "Checking",
			type: "checking",
			openingBalance: 10000,
			openingDate: "2026-03-01",
		}).id;
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	async function loadHandlers(
		initialRole: "owner" | "editor" | "viewer" = "owner",
	) {
		let currentRole: "owner" | "editor" | "viewer" = initialRole;
		const requireBudgetAccess = vi.fn(
			async (
				_request: Request,
				_budgetId: string,
				minRole: "owner" | "editor" | "viewer" = "viewer",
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
			"@/routes/api/budgets/$budgetId/transactions/index"
		);
		const detailRoute = await import(
			"@/routes/api/budgets/$budgetId/transactions/$transactionId"
		);
		const bulkRoute = await import(
			"@/routes/api/budgets/$budgetId/transactions/bulk"
		);

		const indexHandlers = indexRoute.Route.options.server?.handlers;
		const detailHandlers = detailRoute.Route.options.server?.handlers;
		const bulkHandlers = bulkRoute.Route.options.server?.handlers;

		if (
			!indexHandlers ||
			typeof indexHandlers === "function" ||
			!detailHandlers ||
			typeof detailHandlers === "function" ||
			!bulkHandlers ||
			typeof bulkHandlers === "function"
		) {
			throw new Error("Missing transaction route handlers");
		}

		const listHandler = indexHandlers.GET;
		const createHandler = indexHandlers.POST;
		const getHandler = detailHandlers.GET;
		const patchHandler = detailHandlers.PATCH;
		const deleteHandler = detailHandlers.DELETE;
		const bulkHandler = bulkHandlers.POST;

		if (
			typeof listHandler !== "function" ||
			typeof createHandler !== "function" ||
			typeof getHandler !== "function" ||
			typeof patchHandler !== "function" ||
			typeof deleteHandler !== "function" ||
			typeof bulkHandler !== "function"
		) {
			throw new Error("Missing expected HTTP handlers");
		}

		return {
			listHandler,
			createHandler,
			getHandler,
			patchHandler,
			deleteHandler,
			bulkHandler,
			setRole: (role: "owner" | "editor" | "viewer") => {
				currentRole = role;
			},
		};
	}

	it("returns originalStatement on POST/GET, matches it in GET search, and rejects PATCH mutations with 422", async () => {
		const { listHandler, createHandler, getHandler, patchHandler } =
			await loadHandlers("editor");

		const createRes = await createHandler({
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
		} as Parameters<typeof createHandler>[0]);
		if (!(createRes instanceof Response)) throw new Error("Expected Response");
		expect(createRes.status).toBe(201);
		const created = (await createRes.json()) as TransactionDto;
		expect(created.originalStatement).toBe("SQ *COFFEE BAR #7");

		// Renaming Payee via PATCH succeeds and preserves originalStatement
		const renameRes = await patchHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions/${created.id}`,
				{
					method: "PATCH",
					body: JSON.stringify({ payeeName: "Coffee Bar", memo: "Morning" }),
				},
			),
			params: { budgetId, transactionId: created.id },
		} as Parameters<typeof patchHandler>[0]);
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
			const rejectRes = await patchHandler({
				request: new Request(
					`http://localhost/api/budgets/${budgetId}/transactions/${created.id}`,
					{
						method: "PATCH",
						body: JSON.stringify(payload),
					},
				),
				params: { budgetId, transactionId: created.id },
			} as Parameters<typeof patchHandler>[0]);
			if (!(rejectRes instanceof Response))
				throw new Error("Expected Response");
			expect(rejectRes.status).toBe(422);
		}

		// GET detail still has untouched originalStatement and previous payeeName
		const detailRes = await getHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions/${created.id}`,
			),
			params: { budgetId, transactionId: created.id },
		} as Parameters<typeof getHandler>[0]);
		if (!(detailRes instanceof Response)) throw new Error("Expected Response");
		expect(detailRes.status).toBe(200);
		expect(await detailRes.json()).toMatchObject({
			id: created.id,
			payeeName: "Coffee Bar",
			originalStatement: "SQ *COFFEE BAR #7",
		});

		// GET list search matches originalStatement after Payee rename
		const searchRes = await listHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions?search=${encodeURIComponent("sq *coffee bar")}`,
			),
			params: { budgetId },
		} as Parameters<typeof listHandler>[0]);
		if (!(searchRes instanceof Response)) throw new Error("Expected Response");
		expect(searchRes.status).toBe(200);
		const listBody = (await searchRes.json()) as TransactionListResponse;
		expect(listBody.transactions.map((t) => t.id)).toEqual([created.id]);
	});

	it("filters by reviewStatus query param and rejects invalid values with 400", async () => {
		const txService = new TransactionService(db);
		const needsReviewTx = txService.create(budgetId, {
			accountId,
			date: "2026-03-10",
			amount: -2500,
			reviewStatus: "needs_review",
			reviewNote: "Check receipt",
		});
		const reviewedTx = txService.create(budgetId, {
			accountId,
			date: "2026-03-11",
			amount: -1500,
			reviewStatus: "reviewed",
		});

		const { listHandler } = await loadHandlers("viewer");

		const needsRes = await listHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions?reviewStatus=needs_review`,
			),
			params: { budgetId },
		} as Parameters<typeof listHandler>[0]);
		if (!(needsRes instanceof Response)) throw new Error("Expected Response");
		expect(needsRes.status).toBe(200);
		const needsBody = await needsRes.json();
		expect(needsBody.transactions.map((t: { id: string }) => t.id)).toEqual([
			needsReviewTx.id,
		]);
		expect(needsBody.transactions[0]).toMatchObject({
			reviewStatus: "needs_review",
			reviewNote: "Check receipt",
		});

		const reviewedRes = await listHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions?reviewStatus=reviewed`,
			),
			params: { budgetId },
		} as Parameters<typeof listHandler>[0]);
		if (!(reviewedRes instanceof Response))
			throw new Error("Expected Response");
		expect(reviewedRes.status).toBe(200);
		const reviewedBody = await reviewedRes.json();
		expect(
			reviewedBody.transactions.map((t: { id: string }) => t.id),
		).toContain(reviewedTx.id);
		expect(
			reviewedBody.transactions.map((t: { id: string }) => t.id),
		).not.toContain(needsReviewTx.id);

		const badRes = await listHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions?reviewStatus=approved`,
			),
			params: { budgetId },
		} as Parameters<typeof listHandler>[0]);
		if (!(badRes instanceof Response)) throw new Error("Expected Response");
		expect(badRes.status).toBe(400);
	});

	it("allows Owner and Editor to toggle reviewStatus and update reviewNote (single and bulk), while enforcing Viewer as strictly read-only", async () => {
		const txService = new TransactionService(db);
		const tx = txService.create(budgetId, {
			accountId,
			date: "2026-03-12",
			amount: -3200,
			reviewStatus: "needs_review",
			reviewNote: "Initial note",
		});
		const openingTx = txService
			.list(budgetId, { accountId })
			.transactions.find((row) => row.entryKind === "opening");
		if (!openingTx) throw new Error("Expected opening transaction");

		const {
			listHandler,
			createHandler,
			getHandler,
			patchHandler,
			deleteHandler,
			bulkHandler,
			setRole,
		} = await loadHandlers("owner");

		// Owner: update review note & mark reviewed (clears note)
		const ownerNoteRes = await patchHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions/${tx.id}`,
				{
					method: "PATCH",
					body: JSON.stringify({ reviewNote: "Owner note" }),
				},
			),
			params: { budgetId, transactionId: tx.id },
		} as Parameters<typeof patchHandler>[0]);
		if (!(ownerNoteRes instanceof Response))
			throw new Error("Expected Response");
		expect(ownerNoteRes.status).toBe(200);
		expect(await ownerNoteRes.json()).toMatchObject({
			reviewStatus: "needs_review",
			reviewNote: "Owner note",
		});

		const ownerReviewedRes = await patchHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions/${tx.id}`,
				{
					method: "PATCH",
					body: JSON.stringify({ reviewStatus: "reviewed" }),
				},
			),
			params: { budgetId, transactionId: tx.id },
		} as Parameters<typeof patchHandler>[0]);
		if (!(ownerReviewedRes instanceof Response))
			throw new Error("Expected Response");
		expect(ownerReviewedRes.status).toBe(200);
		expect(await ownerReviewedRes.json()).toMatchObject({
			reviewStatus: "reviewed",
			reviewNote: null,
		});

		// Opening entry cannot be marked needs_review (422)
		const openingRes = await patchHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions/${openingTx.id}`,
				{
					method: "PATCH",
					body: JSON.stringify({ reviewStatus: "needs_review" }),
				},
			),
			params: { budgetId, transactionId: openingTx.id },
		} as Parameters<typeof patchHandler>[0]);
		if (!(openingRes instanceof Response)) throw new Error("Expected Response");
		expect(openingRes.status).toBe(422);

		// Editor: toggle back to needs_review via bulk + update bulk note
		setRole("editor");
		const editorBulkFlag = await bulkHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions/bulk`,
				{
					method: "POST",
					body: JSON.stringify({
						transactionIds: [tx.id],
						action: "set_review_status",
						reviewStatus: "needs_review",
						reviewNote: "Editor check",
					}),
				},
			),
			params: { budgetId },
		} as Parameters<typeof bulkHandler>[0]);
		if (!(editorBulkFlag instanceof Response))
			throw new Error("Expected Response");
		expect(editorBulkFlag.status).toBe(200);

		const editorBulkNote = await bulkHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions/bulk`,
				{
					method: "POST",
					body: JSON.stringify({
						transactionIds: [tx.id],
						action: "set_review_note",
						reviewNote: "Updated editor note",
					}),
				},
			),
			params: { budgetId },
		} as Parameters<typeof bulkHandler>[0]);
		if (!(editorBulkNote instanceof Response))
			throw new Error("Expected Response");
		expect(editorBulkNote.status).toBe(200);
		expect(txService.getById(budgetId, tx.id)).toMatchObject({
			reviewStatus: "needs_review",
			reviewNote: "Updated editor note",
		});

		// Viewer: read-only (GET works, all writes/bulk return 403)
		setRole("viewer");
		const viewerList = await listHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions?reviewStatus=needs_review`,
			),
			params: { budgetId },
		} as Parameters<typeof listHandler>[0]);
		if (!(viewerList instanceof Response)) throw new Error("Expected Response");
		expect(viewerList.status).toBe(200);

		const viewerGet = await getHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions/${tx.id}`,
			),
			params: { budgetId, transactionId: tx.id },
		} as Parameters<typeof getHandler>[0]);
		if (!(viewerGet instanceof Response)) throw new Error("Expected Response");
		expect(viewerGet.status).toBe(200);

		const viewerCreate = await createHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions`,
				{
					method: "POST",
					body: JSON.stringify({
						accountId,
						date: "2026-03-13",
						amount: -100,
					}),
				},
			),
			params: { budgetId },
		} as Parameters<typeof createHandler>[0]);
		if (!(viewerCreate instanceof Response))
			throw new Error("Expected Response");
		expect(viewerCreate.status).toBe(403);

		const viewerPatch = await patchHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions/${tx.id}`,
				{
					method: "PATCH",
					body: JSON.stringify({ reviewStatus: "reviewed" }),
				},
			),
			params: { budgetId, transactionId: tx.id },
		} as Parameters<typeof patchHandler>[0]);
		if (!(viewerPatch instanceof Response))
			throw new Error("Expected Response");
		expect(viewerPatch.status).toBe(403);

		const viewerBulkStatus = await bulkHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions/bulk`,
				{
					method: "POST",
					body: JSON.stringify({
						transactionIds: [tx.id],
						action: "set_review_status",
						reviewStatus: "reviewed",
					}),
				},
			),
			params: { budgetId },
		} as Parameters<typeof bulkHandler>[0]);
		if (!(viewerBulkStatus instanceof Response))
			throw new Error("Expected Response");
		expect(viewerBulkStatus.status).toBe(403);

		const viewerBulkNote = await bulkHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions/bulk`,
				{
					method: "POST",
					body: JSON.stringify({
						transactionIds: [tx.id],
						action: "set_review_note",
						reviewNote: "Nope",
					}),
				},
			),
			params: { budgetId },
		} as Parameters<typeof bulkHandler>[0]);
		if (!(viewerBulkNote instanceof Response))
			throw new Error("Expected Response");
		expect(viewerBulkNote.status).toBe(403);

		const viewerDelete = await deleteHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions/${tx.id}`,
				{ method: "DELETE" },
			),
			params: { budgetId, transactionId: tx.id },
		} as Parameters<typeof deleteHandler>[0]);
		if (!(viewerDelete instanceof Response))
			throw new Error("Expected Response");
		expect(viewerDelete.status).toBe(403);

		// Confirm viewer attempts left DB untouched
		expect(txService.getById(budgetId, tx.id)).toMatchObject({
			reviewStatus: "needs_review",
			reviewNote: "Updated editor note",
		});
	});

	it("supports transaction/split tag attachment, ANY/ALL/Exclude query filtering, and bulk add_tags/remove_tags", async () => {
		const { listHandler, createHandler, bulkHandler } =
			await loadHandlers("editor");

		const tagA = generateId();
		const tagB = generateId();
		db.insert(schema.tag)
			.values([
				{ id: tagA, budgetId, name: "Tax", color: "purple", sortOrder: 0 },
				{ id: tagB, budgetId, name: "Business", color: "teal", sortOrder: 1 },
			])
			.run();

		const createTx = async (body: Record<string, unknown>) => {
			const res = await createHandler({
				request: new Request(
					`http://localhost/api/budgets/${budgetId}/transactions`,
					{
						method: "POST",
						body: JSON.stringify(body),
					},
				),
				params: { budgetId },
			} as Parameters<typeof createHandler>[0]);
			if (!(res instanceof Response)) throw new Error("Expected Response");
			expect(res.status).toBe(201);
			return (await res.json()) as TransactionDto;
		};

		const txA = await createTx({
			accountId,
			date: "2026-03-02",
			amount: -1000,
			tagIds: [tagA],
		});
		const txSplitBoth = await createTx({
			accountId,
			date: "2026-03-03",
			amount: -2000,
			splits: [
				{ categoryId: null, amount: -1000, tagIds: [tagA] },
				{ categoryId: null, amount: -1000, tagIds: [tagB] },
			],
		});
		const txNone = await createTx({
			accountId,
			date: "2026-03-04",
			amount: -500,
		});

		const fetchIds = async (qs: string) => {
			const res = await listHandler({
				request: new Request(
					`http://localhost/api/budgets/${budgetId}/transactions?startDate=2026-03-02&${qs}`,
				),
				params: { budgetId },
			} as Parameters<typeof listHandler>[0]);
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
		const badRes = await listHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions?tagIds=${tagA}&tagFilterMode=invalid`,
			),
			params: { budgetId },
		} as Parameters<typeof listHandler>[0]);
		if (!(badRes instanceof Response)) throw new Error("Expected Response");
		expect(badRes.status).toBe(400);

		// Bulk add_tags and remove_tags
		const bulkAddRes = await bulkHandler({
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
		} as Parameters<typeof bulkHandler>[0]);
		if (!(bulkAddRes instanceof Response)) throw new Error("Expected Response");
		expect(bulkAddRes.status).toBe(200);
		expect(await fetchIds(`tagIds=${tagB}&tagFilterMode=any`)).toEqual([
			txNone.id,
			txSplitBoth.id,
		]);

		const bulkRemoveRes = await bulkHandler({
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
		} as Parameters<typeof bulkHandler>[0]);
		if (!(bulkRemoveRes instanceof Response))
			throw new Error("Expected Response");
		expect(bulkRemoveRes.status).toBe(200);
		expect(await fetchIds(`tagIds=${tagB}&tagFilterMode=any`)).toEqual([
			txSplitBoth.id,
		]);
	});
});
