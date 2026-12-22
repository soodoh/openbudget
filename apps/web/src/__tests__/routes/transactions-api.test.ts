import { and, eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/auth-middleware";
import { BUDGET_MODES, type BudgetMode } from "@/lib/contracts/common";
import type {
	TransactionDto,
	TransactionListResponse,
} from "@/lib/contracts/ledger";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { mockConfig } from "../test-config";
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
		vi.useRealTimers();
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
		vi.doUnmock("@/server/config");
	});

	function setBudgetMode(mode: BudgetMode) {
		db.update(schema.budget)
			.set({ mode })
			.where(eq(schema.budget.id, budgetId))
			.run();
	}

	function setRole(role: BudgetRole) {
		db.update(schema.budgetMember)
			.set({ role })
			.where(
				and(
					eq(schema.budgetMember.budgetId, budgetId),
					eq(schema.budgetMember.userId, userId),
				),
			)
			.run();
	}

	async function loadHandlers(initialRole: BudgetRole = "owner") {
		setRole(initialRole);
		vi.doMock("@/db", () => ({ db }));
		mockConfig();
		vi.doMock("@/lib/auth", () => ({
			auth: { api: { getSession: async () => ({ user: { id: userId } }) } },
		}));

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
			setRole,
		};
	}

	async function transactionApi(role: BudgetRole = "editor") {
		const {
			createHandler,
			patchHandler,
			listHandler,
			getHandler,
			deleteHandler,
			bulkHandler,
			setRole,
		} = await loadHandlers(role);
		const url = `http://localhost/api/budgets/${budgetId}/transactions`;
		return {
			setRole,
			create: (body: unknown) =>
				createHandler({
					request: new Request(url, {
						method: "POST",
						body: JSON.stringify(body),
					}),
					params: { budgetId },
				} as Parameters<typeof createHandler>[0]) as Promise<Response>,
			patch: (transactionId: string, body: unknown) =>
				patchHandler({
					request: new Request(`${url}/${transactionId}`, {
						method: "PATCH",
						body: JSON.stringify(body),
					}),
					params: { budgetId, transactionId },
				} as Parameters<typeof patchHandler>[0]) as Promise<Response>,
			delete: (transactionId: string, body?: unknown) =>
				deleteHandler({
					request: new Request(`${url}/${transactionId}`, {
						method: "DELETE",
						body: body === undefined ? undefined : JSON.stringify(body),
					}),
					params: { budgetId, transactionId },
				} as Parameters<typeof deleteHandler>[0]) as Promise<Response>,
			bulk: (body: unknown) =>
				bulkHandler({
					request: new Request(`${url}/bulk`, {
						method: "POST",
						body: JSON.stringify(body),
					}),
					params: { budgetId },
				} as Parameters<typeof bulkHandler>[0]) as Promise<Response>,
			get: async (
				transactionId: string,
				scope = budgetId,
			): Promise<TransactionDto> => {
				const response = (await getHandler({
					request: new Request(
						`http://localhost/api/budgets/${scope}/transactions/${transactionId}`,
					),
					params: { budgetId: scope, transactionId },
				} as Parameters<typeof getHandler>[0])) as Response;
				expect(response.status).toBe(200);
				return response.json();
			},
			list: async (
				accountId: string,
				transactionId?: string,
			): Promise<TransactionDto[]> => {
				const params = new URLSearchParams({ accountId });
				if (transactionId) params.set("transactionId", transactionId);
				const response = (await listHandler({
					request: new Request(`${url}?${params}`),
					params: { budgetId },
				} as Parameters<typeof listHandler>[0])) as Response;
				expect(response.status).toBe(200);
				return ((await response.json()) as TransactionListResponse)
					.transactions;
			},
		};
	}

	function splitTransferFixture() {
		const tracking = new AccountService(db).create(budgetId, {
			name: "Brokerage",
			type: "other_asset",
		});
		const categoryId = generateId();
		const groupId = generateId();
		db.insert(schema.categoryGroup)
			.values({ id: groupId, budgetId, name: "Expenses" })
			.run();
		db.insert(schema.category)
			.values({ id: categoryId, groupId, name: "Groceries" })
			.run();
		const payeeId = generateId();
		db.insert(schema.payee)
			.values({ id: payeeId, budgetId, name: "Market" })
			.run();
		const tagId = generateId();
		db.insert(schema.tag)
			.values({ id: tagId, budgetId, name: "Weekly", color: "blue" })
			.run();
		return {
			tracking,
			categoryId,
			payeeId,
			tagId,
			draft: {
				accountId,
				date: "2026-03-10",
				amount: -10000,
				splits: [
					{ categoryId, amount: -4000, payeeId, memo: "Food", tagIds: [tagId] },
					{
						categoryId,
						amount: -6000,
						transferAccountId: tracking.id,
						memo: "Savings",
					},
				],
			},
		};
	}

	it("saves a $40 Groceries line and one $60 Tracking Account counterpart with per-line metadata", async () => {
		const api = await transactionApi();
		const { categoryId, payeeId, tagId, tracking, draft } =
			splitTransferFixture();
		const response = await api.create(draft);
		expect(response.status).toBe(201);
		const parent = (await response.json()) as TransactionDto;
		const legs = await api.list(tracking.id);
		expect(legs).toMatchObject([
			{ amount: 6000, categoryId: null, transferTransactionId: parent.id },
		]);
		expect(await api.get(parent.id)).toMatchObject({
			splits: expect.arrayContaining([
				expect.objectContaining({
					categoryId,
					amount: -4000,
					payeeId,
					memo: "Food",
					tags: [expect.objectContaining({ id: tagId })],
				}),
				expect.objectContaining({
					categoryId,
					amount: -6000,
					transferAccountId: tracking.id,
					transferTransactionId: legs[0].id,
					memo: "Savings",
				}),
			]),
		});
	});

	function reopenSplits(parent: TransactionDto) {
		return parent.splits.map(
			({ id, categoryId, payeeId, transferAccountId, memo, tags, amount }) => ({
				id,
				categoryId,
				payeeId,
				transferAccountId,
				memo,
				tagIds: tags.map(({ id }) => id),
				amount,
			}),
		);
	}

	it.each(["manual", "scheduled"] as const)(
		"updates the same %s counterpart to 55 dollars without overwriting its metadata",
		async (origin) => {
			const api = await transactionApi();
			const { draft, tracking, tagId } = splitTransferFixture();
			let parent: TransactionDto;
			if (origin === "scheduled") {
				const schedules = new ScheduledTransactionService(db);
				const schedule = schedules.create(budgetId, {
					...draft,
					nextDate: draft.date,
					frequency: "once",
				});
				const { transactionId } = schedules.postOccurrence(
					budgetId,
					schedule.id,
					schedule.nextDate,
				);
				parent = await api.get(transactionId);
			} else {
				const response = await api.create(draft);
				expect(response.status).toBe(201);
				parent = await response.json();
			}
			const [counterpart] = await api.list(tracking.id);
			expect(counterpart).toMatchObject({
				amount: 6000,
				splitTransferParent: { id: parent.id, accountId },
			});
			expect(
				(
					await api.patch(counterpart.id, {
						cleared: true,
						memo: "Confirmed by brokerage",
						tagIds: [tagId],
					})
				).status,
			).toBe(200);
			const edited = reopenSplits(parent).map((line) => ({
				...line,
				amount: line.transferAccountId ? -5500 : -4500,
			}));
			expect((await api.patch(parent.id, { splits: edited })).status).toBe(200);
			expect(await api.list(tracking.id)).toMatchObject([
				{
					id: counterpart.id,
					amount: 5500,
					memo: "Confirmed by brokerage",
					cleared: true,
					tags: [expect.objectContaining({ id: tagId })],
				},
			]);
			expect((await api.get(parent.id)).splits).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						amount: -5500,
						transferTransactionId: counterpart.id,
					}),
				]),
			);
		},
	);

	it.each([false, true])(
		"only removes the posted $60 transfer with confirmation and an unreconciled parent (reconciled: %s)",
		async (reconciled) => {
			const api = await transactionApi();
			const { draft } = splitTransferFixture();
			const savings = new AccountService(db).create(budgetId, {
				name: "Savings",
				type: "savings",
			});
			const schedules = new ScheduledTransactionService(db);
			const schedule = schedules.create(budgetId, {
				...draft,
				nextDate: draft.date,
				frequency: "once",
				splits: [
					draft.splits[0],
					{ ...draft.splits[1], transferAccountId: savings.id },
				],
			});
			const { transactionId } = schedules.postOccurrence(
				budgetId,
				schedule.id,
				schedule.nextDate,
			);
			if (reconciled) {
				expect((await api.patch(transactionId, { cleared: true })).status).toBe(
					200,
				);
				new AccountService(db).reconcile(budgetId, {
					accountId,
					date: draft.date,
					statementBalance: 0,
				});
			}
			const parent = await api.get(transactionId);
			expect(parent.reconciled).toBe(reconciled);
			const [counterpart] = await api.list(savings.id);
			const groceries = parent.splits.find(
				(line) => !line.transferTransactionId,
			);
			const transfer = parent.splits.find(
				(line) => line.transferTransactionId === counterpart.id,
			);
			expect(counterpart.splitTransferParent).toMatchObject({
				id: parent.id,
				accountName: "Checking",
				date: draft.date,
				splitId: transfer?.id,
				splitMemo: "Savings",
				splitPosition:
					parent.splits.findIndex((line) => line.id === transfer?.id) + 1,
				splitCount: 2,
			});
			expect(parent.amount).toBe(-10000);
			expect(counterpart.amount).toBe(6000);
			expect((await api.delete(counterpart.id)).status).toBe(409);
			expect(await api.get(parent.id)).toEqual(parent);
			expect(await api.list(savings.id)).toEqual([counterpart]);

			const confirmedSplitRemovals = [
				{
					splitId: transfer?.id,
					amount: -6000,
					deletesParent: false,
					parentAccountId: parent.accountId,
					parentDate: parent.date,
				},
			];
			const result = await api.delete(counterpart.id, {
				confirmedSplitRemovals,
			});
			if (reconciled) {
				expect(result.status).toBe(409);
				expect(await api.get(parent.id)).toEqual(parent);
				expect(await api.list(savings.id)).toEqual([counterpart]);
			} else {
				expect(result.status).toBe(200);
				expect(await api.get(parent.id)).toEqual({
					...parent,
					amount: -4000,
					splits: [groceries],
				});
				expect(await api.list(savings.id)).toEqual([]);
			}
		},
	);

	it.each(["account", "date"] as const)(
		"rejects a confirmation after the parent %s changes",
		async (changedField) => {
			const api = await transactionApi();
			const { draft, tracking } = splitTransferFixture();
			const response = await api.create(draft);
			expect(response.status).toBe(201);
			const parent: TransactionDto = await response.json();
			const [counterpart] = await api.list(tracking.id);
			const confirmation = {
				confirmedSplitRemovals: [
					{
						splitId: counterpart.splitTransferParent?.splitId,
						amount: -6000,
						deletesParent: false,
						parentAccountId: parent.accountId,
						parentDate: parent.date,
					},
				],
			};
			const newAccount = new AccountService(db).create(budgetId, {
				name: "Other Checking",
				type: "checking",
			});
			expect(
				(
					await api.patch(
						parent.id,
						changedField === "account"
							? { accountId: newAccount.id }
							: { date: "2026-03-11" },
					)
				).status,
			).toBe(200);
			const updated = await api.get(parent.id);
			const updatedDestination = await api.list(tracking.id);
			expect(updatedDestination[0].id).toBe(counterpart.id);
			expect(updatedDestination[0].splitTransferParent?.splitId).toBe(
				confirmation.confirmedSplitRemovals[0].splitId,
			);
			expect((await api.delete(counterpart.id, confirmation)).status).toBe(409);
			expect(await api.get(parent.id)).toEqual(updated);
			expect(await api.list(tracking.id)).toEqual(updatedDestination);
		},
	);

	it("bulk deletes only the acknowledged split line and preserves the other counterpart", async () => {
		const api = await transactionApi();
		const { draft, tracking } = splitTransferFixture();
		const savings = new AccountService(db).create(budgetId, {
			name: "Savings",
			type: "savings",
		});
		const response = await api.create({
			...draft,
			amount: -12000,
			splits: [
				...draft.splits,
				{ amount: -2000, transferAccountId: savings.id },
			],
		});
		expect(response.status).toBe(201);
		const parent: TransactionDto = await response.json();
		const [removed] = await api.list(tracking.id);
		const [preserved] = await api.list(savings.id);
		const deletion = { action: "delete", transactionIds: [removed.id] };
		const splitId = removed.splitTransferParent?.splitId;
		const confirmation = {
			splitId,
			amount: -6000,
			deletesParent: false,
			parentAccountId: parent.accountId,
			parentDate: parent.date,
		};
		expect((await api.bulk(deletion)).status).toBe(409);
		expect(
			(
				await api.bulk({
					...deletion,
					confirmedSplitRemovals: [{ ...confirmation, amount: -5500 }],
				})
			).status,
		).toBe(409);
		expect(await api.get(parent.id)).toEqual(parent);
		expect(await api.list(tracking.id)).toEqual([removed]);

		expect(
			(
				await api.bulk({
					...deletion,
					confirmedSplitRemovals: [confirmation],
				})
			).status,
		).toBe(200);
		const remainingSplits = parent.splits.filter((line) => line.id !== splitId);
		expect(await api.get(parent.id)).toEqual({
			...parent,
			amount: -6000,
			splits: remainingSplits,
		});
		expect(await api.list(tracking.id)).toEqual([]);
		expect(await api.list(savings.id)).toEqual([
			{
				...preserved,
				splitTransferParent: {
					...preserved.splitTransferParent,
					splitPosition:
						remainingSplits.findIndex(
							(line) => line.transferTransactionId === preserved.id,
						) + 1,
					splitCount: 2,
				},
			},
		]);
	});

	it("requires explicit consent to delete a parent when multiple selected counterparts exhaust its lines", async () => {
		const api = await transactionApi();
		const { draft, tracking, categoryId } = splitTransferFixture();
		const response = await api.create({
			...draft,
			splits: [
				draft.splits[1],
				{ amount: -4000, transferAccountId: tracking.id, categoryId },
			],
		});
		expect(response.status).toBe(201);
		const parent: TransactionDto = await response.json();
		const counterparts = await api.list(tracking.id);
		expect(counterparts).toHaveLength(2);
		const deletion = {
			action: "delete",
			transactionIds: counterparts.map((tx) => tx.id),
		};
		const confirmedSplitRemovals = parent.splits.map((line) => ({
			splitId: line.id,
			amount: line.amount,
			deletesParent: true,
			parentAccountId: parent.accountId,
			parentDate: parent.date,
		}));
		expect(
			(
				await api.bulk({
					...deletion,
					confirmedSplitRemovals: confirmedSplitRemovals.map((line) => ({
						...line,
						deletesParent: false,
					})),
				})
			).status,
		).toBe(409);
		expect(await api.get(parent.id)).toEqual(parent);
		expect(await api.list(tracking.id)).toEqual(counterparts);

		expect(
			(await api.bulk({ ...deletion, confirmedSplitRemovals })).status,
		).toBe(200);
		expect(await api.list(accountId, parent.id)).toEqual([]);
		expect(await api.list(tracking.id)).toEqual([]);
	});

	it("rejects the entire bulk deletion when a selected counterpart is reconciled", async () => {
		const api = await transactionApi();
		const { draft, tracking } = splitTransferFixture();
		const response = await api.create(draft);
		expect(response.status).toBe(201);
		const parent: TransactionDto = await response.json();
		const otherResponse = await api.create({
			accountId,
			amount: 500,
			date: draft.date,
		});
		expect(otherResponse.status).toBe(201);
		const other: TransactionDto = await otherResponse.json();
		const [counterpart] = await api.list(tracking.id);
		expect((await api.patch(counterpart.id, { cleared: true })).status).toBe(
			200,
		);
		new AccountService(db).reconcile(budgetId, {
			accountId: tracking.id,
			date: draft.date,
			statementBalance: 6000,
		});
		const reconciledCounterpart = await api.get(counterpart.id);
		expect(reconciledCounterpart.reconciled).toBe(true);
		expect(
			(
				await api.bulk({
					action: "delete",
					transactionIds: [other.id, counterpart.id],
					confirmedSplitRemovals: [
						{
							splitId: counterpart.splitTransferParent?.splitId,
							amount: -6000,
							deletesParent: false,
							parentAccountId: parent.accountId,
							parentDate: parent.date,
						},
					],
				})
			).status,
		).toBe(409);
		expect(await api.get(other.id)).toEqual(other);
		expect(await api.get(parent.id)).toEqual(parent);
		expect(await api.get(counterpart.id)).toEqual(reconciledCounterpart);
	});

	it("loads the linked parent by ID only in its own account", async () => {
		const api = await transactionApi();
		const { draft, tracking } = splitTransferFixture();
		const response = await api.create(draft);
		expect(response.status).toBe(201);
		const parent = (await response.json()) as TransactionDto;
		const [counterpart] = await api.list(tracking.id);
		expect(counterpart.splitTransferParent).toMatchObject({
			id: parent.id,
			accountId,
		});
		expect(await api.list(accountId, parent.id)).toMatchObject([
			{ id: parent.id },
		]);
		expect(await api.list(tracking.id, parent.id)).toEqual([]);
	});

	it("rejects direct changes to a split counterpart amount", async () => {
		const api = await transactionApi();
		const { draft, tracking } = splitTransferFixture();
		expect((await api.create(draft)).status).toBe(201);
		const [counterpart] = await api.list(tracking.id);
		expect((await api.patch(counterpart.id, { amount: 5500 })).status).toBe(
			409,
		);
		expect(await api.get(counterpart.id)).toEqual(counterpart);
	});

	it("allows parent memo edits after the destination closes without changing its ledger", async () => {
		const api = await transactionApi();
		const { draft, tracking } = splitTransferFixture();
		const response = await api.create(draft);
		expect(response.status).toBe(201);
		const parent = (await response.json()) as TransactionDto;
		const before = await api.list(tracking.id);
		new AccountService(db).update(budgetId, tracking.id, { closed: true });
		const edited = reopenSplits(parent);
		expect(
			(
				await api.patch(parent.id, {
					memo: "Historical contribution",
					splits: edited,
				})
			).status,
		).toBe(200);
		expect(await api.get(parent.id)).toEqual({
			...parent,
			memo: "Historical contribution",
		});
		expect(await api.list(tracking.id)).toEqual(before);
	});

	it.each([
		{ mode: "zero_based", status: 422 },
		{ mode: "forecast", status: 201 },
	] as const)(
		"enforces the cross-boundary Category rule in $mode mode",
		async ({ mode, status }) => {
			db.update(schema.budget).set({ mode }).run();
			const { draft, tracking } = splitTransferFixture();
			const api = await transactionApi();
			const { categoryId: _unused, ...uncategorized } = draft.splits[1];
			const response = await api.create({
				...draft,
				splits: [draft.splits[0], uncategorized],
			});
			expect(response.status).toBe(status);
			if (mode === "forecast") {
				const { id } = (await response.json()) as TransactionDto;
				expect(await api.list(tracking.id)).toMatchObject([
					{ amount: 6000, transferTransactionId: id },
				]);
			} else {
				expect(await api.list(tracking.id)).toEqual([]);
				expect(
					(await api.list(accountId)).map(({ entryKind }) => entryKind),
				).toEqual(["opening"]);
			}
		},
	);

	it("rejects invalid destinations and references without changing either account", async () => {
		const { draft, tracking } = splitTransferFixture();
		const api = await transactionApi();
		const accounts = new AccountService(db);
		const closed = accounts.create(budgetId, {
			name: "Closed",
			type: "savings",
		});
		accounts.update(budgetId, closed.id, { closed: true });
		const foreignBudgetId = generateId();
		db.insert(schema.budget)
			.values({
				id: foreignBudgetId,
				name: "Other Budget",
				currency: "USD",
				createdBy: userId,
			})
			.run();
		const foreign = accounts.create(foreignBudgetId, {
			name: "Another budget's savings",
			type: "savings",
		});
		const [first, second] = draft.splits;
		// A valid transfer precedes the invalid line, so a partial write would leave a counterpart.
		for (const patch of [
			{ transferAccountId: accountId },
			{ transferAccountId: closed.id },
			{ transferAccountId: foreign.id },
			{ categoryId: "unknown-category" },
			{ payeeId: "unknown-payee" },
			{ tagIds: ["unknown-tag"] },
		]) {
			const response = await api.create({
				...draft,
				splits: [second, { ...first, ...patch }],
			});
			expect(response.status, JSON.stringify(patch)).toBeGreaterThanOrEqual(
				400,
			);
			expect(response.status).toBeLessThan(500);
			expect(await api.list(tracking.id)).toEqual([]);
			expect(
				(await api.list(accountId)).map(({ entryKind }) => entryKind),
			).toEqual(["opening"]);
		}
	});

	it("retargets a line and removes its old counterpart without leaving duplicates", async () => {
		const { draft, tracking } = splitTransferFixture();
		const api = await transactionApi();
		const cash = new AccountService(db).create(budgetId, {
			name: "Cash",
			type: "cash",
		});
		const response = await api.create(draft);
		expect(response.status).toBe(201);
		const parent = (await response.json()) as TransactionDto;
		const [oldLeg] = await api.list(tracking.id);
		const edited = parent.splits.map((line) => ({
			id: line.id,
			amount: line.amount,
			categoryId: line.categoryId,
			transferAccountId:
				line.transferTransactionId === oldLeg.id ? cash.id : null,
		}));
		expect((await api.patch(parent.id, { splits: edited })).status).toBe(200);
		expect(await api.list(tracking.id)).toEqual([]);
		expect(await api.list(cash.id)).toMatchObject([
			{ amount: 6000, cleared: true, transferTransactionId: parent.id },
		]);
		expect((await api.patch(parent.id, { splits: [] })).status).toBe(200);
		expect(await api.list(cash.id)).toEqual([]);
		expect(await api.get(parent.id)).toMatchObject({
			amount: -10000,
			splits: [],
		});
	});

	it("protects a reconciled counterpart on parent edits while allowing its own memo to change", async () => {
		const { draft, tracking } = splitTransferFixture();
		const api = await transactionApi();
		const response = await api.create(draft);
		expect(response.status).toBe(201);
		const parent = (await response.json()) as TransactionDto;
		const [leg] = await api.list(tracking.id);
		expect((await api.patch(leg.id, { cleared: true })).status).toBe(200);
		new AccountService(db).reconcile(budgetId, {
			accountId: tracking.id,
			date: draft.date,
			statementBalance: 6000,
		});
		expect(await api.get(leg.id)).toMatchObject({ reconciled: true });
		expect((await api.patch(leg.id, { cleared: false })).status).toBe(409);
		expect(
			(await api.patch(leg.id, { memo: "Reconciled deposit" })).status,
		).toBe(200);
		const edited = parent.splits.map((line) => ({
			id: line.id,
			categoryId: line.categoryId,
			amount: line.transferTransactionId ? -5500 : -4500,
		}));
		expect(
			(await api.patch(parent.id, { splits: edited, memo: "Should roll back" }))
				.status,
		).toBe(409);
		expect((await api.patch(parent.id, { splits: [] })).status).toBe(409);
		const savings = new AccountService(db).create(budgetId, {
			name: "Savings",
			type: "savings",
		});
		expect((await api.patch(parent.id, { accountId: savings.id })).status).toBe(
			409,
		);
		expect(await api.get(parent.id)).toEqual(parent);
		expect(await api.list(tracking.id)).toMatchObject([
			{
				id: leg.id,
				reconciled: true,
				amount: 6000,
				memo: "Reconciled deposit",
			},
		]);
	});

	it("duplicates both sides of a reconciled $75 transfer once, on January 11 in Los Angeles", async () => {
		const api = await transactionApi("owner");
		db.update(schema.budget)
			.set({ timezone: "America/Los_Angeles" })
			.where(eq(schema.budget.id, budgetId))
			.run();
		const accounts = new AccountService(db);
		const savings = accounts.create(budgetId, {
			name: "Savings",
			type: "savings",
		});
		const date = "2026-03-10";
		const response = await api.create({
			accountId,
			date,
			amount: -7500,
			transferAccountId: savings.id,
			cleared: true,
			memo: "To savings",
		});
		expect(response.status).toBe(201);
		const { id: sourceId, transferTransactionId: destinationId } =
			(await response.json()) as TransactionDto;
		if (!destinationId) throw new Error("Expected a paired transfer");
		expect(
			(await api.patch(destinationId, { cleared: true, memo: "From checking" }))
				.status,
		).toBe(200);
		accounts.reconcile(budgetId, { accountId, date, statementBalance: 2500 });
		accounts.reconcile(budgetId, {
			accountId: savings.id,
			date,
			statementBalance: 7500,
		});
		const originalSource = await api.get(sourceId);
		const originalDestination = await api.get(destinationId);
		expect(originalSource.reconciled).toBe(true);
		expect(originalDestination.reconciled).toBe(true);
		vi.setSystemTime(new Date("2027-01-12T02:00:00Z"));

		const duplicated = await api.bulk({
			action: "duplicate",
			transactionIds: [sourceId, destinationId],
		});
		expect(duplicated.status).toBe(200);
		const sourceCopies = (await api.list(accountId)).filter(
			(row) => row.entryKind === "normal" && row.id !== sourceId,
		);
		const destinationCopies = (await api.list(savings.id)).filter(
			(row) => row.id !== destinationId,
		);
		expect(sourceCopies).toHaveLength(1);
		expect(destinationCopies).toHaveLength(1);
		const [source] = sourceCopies;
		const [destination] = destinationCopies;
		const newActivity = {
			date: "2027-01-11",
			reviewStatus: "needs_review",
			cleared: false,
			reconciled: false,
		};
		expect(source).toMatchObject({
			...newActivity,
			amount: -7500,
			memo: "To savings",
			transferTransactionId: destination.id,
		});
		expect(destination).toMatchObject({
			...newActivity,
			amount: 7500,
			memo: "From checking",
			transferTransactionId: source.id,
		});
		expect(await api.get(sourceId)).toEqual(originalSource);
		expect(await api.get(destinationId)).toEqual(originalDestination);
	});

	it.each([false, true])(
		"copies an entire posted Scheduled Transaction split when selecting a counterpart (parent also selected: %s)",
		async (includeParent) => {
			const api = await transactionApi("editor");
			const { draft, tracking, tagId } = splitTransferFixture();
			const savings = new AccountService(db).create(budgetId, {
				name: "Savings",
				type: "savings",
			});
			const schedules = new ScheduledTransactionService(db);
			const schedule = schedules.create(budgetId, {
				...draft,
				amount: -10500,
				splits: [
					...draft.splits,
					{ amount: -500, transferAccountId: savings.id, memo: "Reserve" },
				],
				tagIds: [tagId],
				nextDate: draft.date,
				frequency: "once",
			});
			const { transactionId } = schedules.postOccurrence(
				budgetId,
				schedule.id,
				schedule.nextDate,
			);
			const [trackingLeg] = await api.list(tracking.id);
			const [savingsLeg] = await api.list(savings.id);
			expect(
				(
					await api.patch(trackingLeg.id, {
						memo: "Brokerage confirmation",
						tagIds: [tagId],
					})
				).status,
			).toBe(200);
			const original = await api.get(transactionId);
			const originalLeg = await api.get(trackingLeg.id);
			expect(original.scheduledTransactionId).toBe(schedule.id);
			expect(originalLeg.scheduledTransactionId).toBe(schedule.id);
			vi.setSystemTime(new Date("2027-01-12T02:00:00Z"));

			expect(
				(
					await api.bulk({
						action: "duplicate",
						transactionIds: includeParent
							? [trackingLeg.id, transactionId]
							: [trackingLeg.id],
					})
				).status,
			).toBe(200);
			const parents = (await api.list(accountId)).filter(
				(row) => row.date === "2027-01-12",
			);
			const trackingCopies = (await api.list(tracking.id)).filter(
				(row) => row.id !== trackingLeg.id,
			);
			const savingsCopies = (await api.list(savings.id)).filter(
				(row) => row.id !== savingsLeg.id,
			);
			expect(parents).toHaveLength(1);
			expect(trackingCopies).toHaveLength(1);
			expect(savingsCopies).toHaveLength(1);
			const [parent] = parents;
			const [trackingCopy] = trackingCopies;
			const [savingsCopy] = savingsCopies;
			const fresh = {
				date: "2027-01-12",
				scheduledTransactionId: null,
				reviewStatus: "needs_review",
				reconciled: false,
			};
			expect(parent).toMatchObject({
				...fresh,
				amount: -10500,
				transferTransactionId: null,
				tags: original.tags,
			});
			expect(parent.splits).toHaveLength(3);
			const newLegIds = new Map([
				[trackingLeg.id, trackingCopy.id],
				[savingsLeg.id, savingsCopy.id],
			]);
			for (const [index, line] of original.splits.entries()) {
				const { id: oldId, transferTransactionId, ...details } = line;
				const copy = parent.splits[index];
				expect(copy.id).not.toBe(oldId);
				expect(copy).toMatchObject({
					...details,
					transactionId: parent.id,
					transferTransactionId: transferTransactionId
						? newLegIds.get(transferTransactionId)
						: null,
				});
			}
			expect(trackingCopy).toMatchObject({
				...fresh,
				amount: 6000,
				memo: "Brokerage confirmation",
				tags: originalLeg.tags,
			});
			expect(savingsCopy).toMatchObject({ ...fresh, amount: 500 });
			for (const leg of [trackingCopy, savingsCopy]) {
				const line = parent.splits.find(
					(line) => line.transferTransactionId === leg.id,
				);
				expect(line).toBeDefined();
				expect(leg).toMatchObject({
					transferTransactionId: parent.id,
					splitTransferParent: {
						id: parent.id,
						splitId: line?.id,
						date: parent.date,
					},
				});
			}
			expect(await api.get(transactionId)).toEqual(original);
			expect(await api.get(trackingLeg.id)).toEqual(originalLeg);
			expect(await api.get(savingsLeg.id)).toEqual(savingsLeg);
		},
	);

	it.each([
		{ mode: "zero_based", label: "Zero-Based Mode", status: 422 },
		{ mode: "forecast", label: "Forecast Mode", status: 200 },
	] as const)(
		"honors the cross-boundary split category rule in $label",
		async ({ mode, status }) => {
			const api = await transactionApi();
			db.update(schema.budget)
				.set({ mode })
				.where(eq(schema.budget.id, budgetId))
				.run();
			const { draft, tracking, categoryId } = splitTransferFixture();
			const response = await api.create(draft);
			expect(response.status).toBe(201);
			const { id } = (await response.json()) as TransactionDto;
			new CategoryService(db).deleteCategory(budgetId, categoryId);
			const checkingBefore = await api.list(accountId);
			const trackingBefore = await api.list(tracking.id);

			expect(
				(await api.bulk({ action: "duplicate", transactionIds: [id] })).status,
			).toBe(status);
			const checking = await api.list(accountId);
			const brokerage = await api.list(tracking.id);
			if (mode === "zero_based") {
				expect(checking).toEqual(checkingBefore);
				expect(brokerage).toEqual(trackingBefore);
			} else {
				const parents = checking.filter(
					(row) => row.entryKind === "normal" && row.id !== id,
				);
				const counterparts = brokerage.filter(
					(row) => row.id !== trackingBefore[0].id,
				);
				expect(parents).toHaveLength(1);
				expect(counterparts).toHaveLength(1);
				const [parent] = parents;
				const [counterpart] = counterparts;
				expect(parent.splits).toContainEqual(
					expect.objectContaining({
						categoryId: null,
						amount: -6000,
						transferTransactionId: counterpart.id,
					}),
				);
				expect(counterpart).toMatchObject({
					categoryId: null,
					amount: 6000,
					transferTransactionId: parent.id,
				});
			}
		},
	);

	it("makes a visible Needs Review copy without import identity and denies Viewers", async () => {
		const api = await transactionApi("editor");
		const { categoryId, payeeId, tagId } = splitTransferFixture();
		const response = await api.create({
			accountId,
			date: "2026-03-10",
			amount: -1299,
			categoryId,
			payeeId,
			tagIds: [tagId],
			memo: "Groceries",
			originalStatement: "BANK PURCHASE",
			isHidden: true,
			reviewStatus: "needs_review",
			reviewerId: userId,
			reviewNote: "Old review note",
		});
		expect(response.status).toBe(201);
		const { id } = (await response.json()) as TransactionDto;
		db.update(schema.transaction)
			.set({ importId: "bank-reference" })
			.where(eq(schema.transaction.id, id))
			.run();
		const original = await api.get(id);
		expect(original.importId).toBe("bank-reference");
		const before = await api.list(accountId);
		const duplicate = { action: "duplicate", transactionIds: [id] };

		api.setRole("viewer");
		expect((await api.bulk(duplicate)).status).toBe(403);
		expect(await api.list(accountId)).toEqual(before);

		api.setRole("editor");
		expect((await api.bulk(duplicate)).status).toBe(200);
		const copies = (await api.list(accountId)).filter(
			(row) => row.entryKind === "normal" && row.id !== id,
		);
		expect(copies).toMatchObject([
			{
				amount: -1299,
				categoryId,
				payeeId,
				tags: [expect.objectContaining({ id: tagId })],
				memo: "Groceries",
				originalStatement: null,
				importId: null,
				isHidden: false,
				reviewStatus: "needs_review",
				reviewerId: null,
				reviewNote: null,
			},
		]);
		expect(await api.get(id)).toEqual(original);
	});

	it("rejects a whole duplicate batch containing a missing, foreign, protected, or closed-account row", async () => {
		const api = await transactionApi();
		const accounts = new AccountService(db);
		const service = new TransactionService(db);
		const draft = { date: "2026-03-10", amount: -1000, accountId };
		const ordinary = service.create(budgetId, draft);
		const savings = accounts.create(budgetId, {
			name: "Savings",
			type: "savings",
		});
		const transfer = service.create(budgetId, {
			...draft,
			transferAccountId: savings.id,
		});
		accounts.update(budgetId, savings.id, { closed: true });
		const foreignBudget = new BudgetService(db).create(userId, {
			name: "Separate Budget",
			mode: "zero_based",
		});
		const foreignAccount = accounts.create(foreignBudget.id, {
			name: "Checking",
			type: "checking",
		});
		const foreign = service.create(foreignBudget.id, {
			...draft,
			accountId: foreignAccount.id,
		});
		const before = await api.list(accountId);
		const [otherSide] = await api.list(savings.id);
		const opening = before.find((row) => row.entryKind === "opening");
		if (!opening) throw new Error("Expected an opening balance");

		for (const [invalidId, status] of [
			["missing-transaction", 404],
			[foreign.id, 404],
			[opening.id, 422],
			[transfer.id, 409],
		] as const) {
			expect(
				(
					await api.bulk({
						action: "duplicate",
						transactionIds: [ordinary.id, invalidId],
					})
				).status,
			).toBe(status);
			expect(await api.list(accountId)).toEqual(before);
			expect(await api.list(savings.id)).toEqual([otherSide]);
		}
		expect(await api.get(foreign.id, foreignBudget.id)).toEqual(foreign);
	});

	it.each(BUDGET_MODES)(
		"moves the reconciled split and ordinary transfer together, or neither (%s)",
		async (mode) => {
			setBudgetMode(mode);
			const api = await transactionApi("owner");
			const accounts = new AccountService(db);
			const savings = accounts.create(budgetId, {
				name: "Savings",
				type: "savings",
			});
			const reserve = accounts.create(budgetId, {
				name: "Reserve",
				type: "savings",
			});
			const { draft, categoryId, tagId } = splitTransferFixture();
			const ledger = new TransactionService(db);
			const split = ledger.create(budgetId, {
				accountId,
				date: draft.date,
				amount: -3000,
				cleared: true,
				splits: [
					{ categoryId, amount: -1000, memo: "Food", tagIds: [tagId] },
					{ categoryId, amount: -2000, memo: "Supplies" },
				],
			});
			const transfer = ledger.create(budgetId, {
				accountId,
				date: draft.date,
				amount: -5000,
				transferAccountId: savings.id,
			});
			accounts.reconcile(budgetId, {
				accountId,
				date: draft.date,
				statementBalance: 7000,
			});
			const original = await api.get(split.id);
			expect(original.reconciled).toBe(true);
			const [other] = await api.list(savings.id);
			const before = await api.list(accountId);
			const move = {
				action: "move_to_account",
				transactionIds: [split.id, transfer.id],
			};
			const confirmedReconciledMoves = [
				{
					transactionId: split.id,
					sourceAccountId: accountId,
					version: original.reconciliationVersion,
				},
			];

			api.setRole("viewer");
			expect(
				(
					await api.bulk({
						...move,
						destinationAccountId: reserve.id,
						confirmedReconciledMoves,
					})
				).status,
			).toBe(403);
			api.setRole("owner");
			expect(
				(await api.bulk({ ...move, destinationAccountId: reserve.id })).status,
			).toBe(409);
			expect(
				(
					await api.bulk({
						...move,
						destinationAccountId: savings.id,
						confirmedReconciledMoves,
					})
				).status,
			).toBe(400);
			expect(await api.list(accountId)).toEqual(before);
			expect(await api.list(savings.id)).toEqual([other]);
			expect(await api.list(reserve.id)).toEqual([]);

			api.setRole(mode === "zero_based" ? "owner" : "editor");
			expect(
				(
					await api.bulk({
						...move,
						destinationAccountId: reserve.id,
						confirmedReconciledMoves,
					})
				).status,
			).toBe(200);
			expect(await api.get(split.id)).toEqual({
				...original,
				accountId: reserve.id,
				accountName: "Reserve",
				reconciled: false,
				reconciliationVersion: undefined,
			});
			expect(await api.get(transfer.id)).toEqual({
				...transfer,
				accountId: reserve.id,
				accountName: "Reserve",
			});
			expect(await api.list(savings.id)).toEqual([other]);
			expect((await api.list(reserve.id)).map((row) => row.id)).toEqual(
				expect.arrayContaining([split.id, transfer.id]),
			);
			expect((await api.list(accountId)).map((row) => row.entryKind)).toEqual([
				"opening",
			]);
		},
	);

	it("moves whole and split transfers whose sides have different dates, changing neither date", async () => {
		const api = await transactionApi();
		const accounts = new AccountService(db);
		const [savings, reserve] = ["Savings", "Reserve"].map((name) =>
			accounts.create(budgetId, { name, type: "savings" }),
		);
		const ledger = new TransactionService(db);
		const posting = { accountId, date: "2026-03-02", amount: -5000 };
		const whole = ledger.create(budgetId, {
			...posting,
			transferAccountId: savings.id,
		});
		const split = ledger.create(budgetId, {
			...posting,
			splits: [
				{ transferAccountId: savings.id, amount: -3000 },
				{ amount: -2000 },
			],
		});
		// The dates each bank reported for its own side.
		db.update(schema.transaction)
			.set({ date: "2026-03-06" })
			.where(eq(schema.transaction.accountId, savings.id))
			.run();

		const response = await api.bulk({
			action: "move_to_account",
			transactionIds: [whole.id, split.id],
			destinationAccountId: reserve.id,
		});

		expect(response.status).toBe(200);
		for (const { id } of [whole, split]) {
			expect(await api.get(id)).toMatchObject({
				accountId: reserve.id,
				date: "2026-03-02",
			});
		}
		expect((await api.list(savings.id)).map((row) => row.date)).toEqual([
			"2026-03-06",
			"2026-03-06",
		]);
	});

	it.each(BUDGET_MODES)(
		"preserves posted split transfers when moving either the parent or a counterpart (%s)",
		async (mode) => {
			setBudgetMode(mode);
			const api = await transactionApi();
			const { draft, tracking } = splitTransferFixture();
			const accounts = new AccountService(db);
			const reserve = accounts.create(budgetId, {
				name: "Reserve",
				type: "savings",
			});
			const brokerage = accounts.create(budgetId, {
				name: "New Brokerage",
				type: "other_asset",
			});
			const schedules = new ScheduledTransactionService(db);
			const schedule = schedules.create(budgetId, {
				...draft,
				nextDate: draft.date,
				frequency: "once",
			});
			const { transactionId } = schedules.postOccurrence(
				budgetId,
				schedule.id,
				schedule.nextDate,
			);
			const before = await api.get(transactionId);
			const [leg] = await api.list(tracking.id);
			const move = (id: string, destinationAccountId: string) =>
				api.bulk({
					action: "move_to_account",
					transactionIds: [id],
					destinationAccountId,
				});

			expect((await move(transactionId, tracking.id)).status).toBe(400);
			expect(await api.get(transactionId)).toEqual(before);
			expect(await api.get(leg.id)).toEqual(leg);

			expect((await move(transactionId, reserve.id)).status).toBe(200);
			expect(await api.get(transactionId)).toEqual({
				...before,
				accountId: reserve.id,
				accountName: "Reserve",
			});
			const movedParentLink = {
				...leg.splitTransferParent,
				accountId: reserve.id,
				accountName: "Reserve",
			};
			expect(await api.get(leg.id)).toEqual({
				...leg,
				splitTransferParent: movedParentLink,
			});

			expect((await move(leg.id, brokerage.id)).status).toBe(200);
			expect(await api.get(leg.id)).toEqual({
				...leg,
				accountId: brokerage.id,
				accountName: "New Brokerage",
				splitTransferParent: movedParentLink,
			});
			expect((await api.get(transactionId)).splits).toEqual(
				before.splits.map((line) =>
					line.transferTransactionId === leg.id
						? { ...line, transferAccountId: brokerage.id }
						: line,
				),
			);
		},
	);

	it.each([
		["zero_based", 422],
		["forecast", 200],
	] as const)(
		"rechecks category requirements when a move makes an ordinary or split transfer cross the budget boundary (%s)",
		async (mode, expectedStatus) => {
			setBudgetMode(mode);
			const api = await transactionApi();
			const accounts = new AccountService(db);
			const savings = accounts.create(budgetId, {
				name: "Savings",
				type: "savings",
			});
			const { tracking, categoryId, draft } = splitTransferFixture();
			const ledger = new TransactionService(db);
			const posting = { accountId, date: draft.date, amount: -5000 };
			const ordinary = ledger.create(budgetId, {
				...posting,
				transferAccountId: savings.id,
			});
			const split = ledger.create(budgetId, {
				...posting,
				splits: [
					{ categoryId, amount: -2000 },
					{ transferAccountId: savings.id, amount: -3000 },
				],
			});
			const counterparts = await api.list(savings.id);
			const moved = expectedStatus === 200;
			const expectedSourceAccountId = moved ? tracking.id : accountId;
			for (const source of [ordinary, split]) {
				const response = await api.bulk({
					action: "move_to_account",
					transactionIds: [source.id],
					destinationAccountId: tracking.id,
				});
				expect(response.status).toBe(expectedStatus);
				expect(await api.get(source.id)).toEqual({
					...source,
					accountId: expectedSourceAccountId,
					accountName: moved ? "Brokerage" : "Checking",
				});
			}
			for (const leg of counterparts) {
				const after = await api.get(leg.id);
				expect(after.categoryId).toBeNull();
				expect(after.transferTransactionId).toBe(leg.transferTransactionId);
				expect(after.splitTransferParent?.accountId).toBe(
					leg.splitTransferParent ? expectedSourceAccountId : undefined,
				);
			}
		},
	);

	it("keeps reciprocal links and removes an inapplicable category when moving a transfer within the budget boundary", async () => {
		const api = await transactionApi();
		const { categoryId, tracking, draft } = splitTransferFixture();
		const reserve = new AccountService(db).create(budgetId, {
			name: "Reserve",
			type: "savings",
		});
		const source = new TransactionService(db).create(budgetId, {
			accountId,
			categoryId,
			date: draft.date,
			amount: -1000,
			transferAccountId: tracking.id,
		});
		const [leg] = await api.list(tracking.id);
		expect(source.categoryId).toBe(categoryId);
		expect(
			(
				await api.bulk({
					action: "move_to_account",
					destinationAccountId: reserve.id,
					transactionIds: [leg.id],
				})
			).status,
		).toBe(200);
		expect(await api.get(source.id)).toEqual({
			...source,
			categoryId: null,
			categoryName: null,
		});
		expect(await api.get(leg.id)).toEqual({
			...leg,
			accountId: reserve.id,
			accountName: "Reserve",
		});
	});

	it("rejects a confirmation from before the selected row was moved and reconciled in another account", async () => {
		const api = await transactionApi();
		const accounts = new AccountService(db);
		const ledger = new TransactionService(db);
		const savings = accounts.create(budgetId, {
			name: "Savings",
			type: "savings",
		});
		const reserve = accounts.create(budgetId, {
			name: "Reserve",
			type: "savings",
		});
		const date = "2026-03-10";
		const row = ledger.create(budgetId, {
			accountId,
			date,
			amount: -3000,
			cleared: true,
		});
		vi.setSystemTime(new Date("2026-03-11T00:00:00Z"));
		accounts.reconcile(budgetId, { accountId, date, statementBalance: 7000 });
		const original = await api.get(row.id);
		const confirmedReconciledMoves = [
			{
				transactionId: row.id,
				sourceAccountId: accountId,
				version: original.reconciliationVersion,
			},
		];
		const move = {
			action: "move_to_account",
			transactionIds: [row.id],
			confirmedReconciledMoves,
		};
		expect(
			(await api.bulk({ ...move, destinationAccountId: savings.id })).status,
		).toBe(200);
		vi.setSystemTime(new Date("2026-03-12T00:00:00Z"));
		accounts.reconcile(budgetId, {
			accountId: savings.id,
			date,
			statementBalance: -3000,
		});
		const after = await api.get(row.id);
		expect(after.reconciled).toBe(true);
		expect(
			(await api.bulk({ ...move, destinationAccountId: reserve.id })).status,
		).toBe(409);
		// An old version is also stale when the source account is correct.
		expect(
			(
				await api.bulk({
					...move,
					destinationAccountId: reserve.id,
					confirmedReconciledMoves: [
						{ ...confirmedReconciledMoves[0], sourceAccountId: savings.id },
					],
				})
			).status,
		).toBe(409);
		expect(await api.list(savings.id)).toEqual([after]);
		expect(await api.list(reserve.id)).toEqual([]);
	});

	it.each(["ordinary", "split"] as const)(
		"rejects a move with an unselected reconciled %s transfer counterpart",
		async (kind) => {
			const api = await transactionApi();
			const accounts = new AccountService(db);
			const ledger = new TransactionService(db);
			const savings = accounts.create(budgetId, {
				name: "Savings",
				type: "savings",
			});
			const reserve = accounts.create(budgetId, {
				name: "Reserve",
				type: "savings",
			});
			const date = "2026-03-10";
			const source = ledger.create(budgetId, {
				accountId,
				date,
				amount: -3000,
				...(kind === "ordinary"
					? { transferAccountId: savings.id }
					: {
							splits: [
								{ amount: -1000 },
								{ transferAccountId: savings.id, amount: -2000 },
							],
						}),
			});
			const [leg] = await api.list(savings.id);
			expect((await api.patch(leg.id, { cleared: true })).status).toBe(200);
			accounts.reconcile(budgetId, {
				accountId: savings.id,
				date,
				statementBalance: kind === "ordinary" ? 3000 : 2000,
			});
			const counterpart = await api.get(leg.id);
			expect(counterpart.reconciled).toBe(true);
			expect(
				(
					await api.bulk({
						action: "move_to_account",
						destinationAccountId: reserve.id,
						transactionIds: [source.id],
					})
				).status,
			).toBe(409);
			expect(await api.get(source.id)).toEqual(source);
			expect(await api.get(leg.id)).toEqual(counterpart);
			expect(await api.list(reserve.id)).toEqual([]);
		},
	);

	it("rejects the whole move if split amounts no longer balance", async () => {
		const api = await transactionApi();
		const ledger = new TransactionService(db);
		const reserve = new AccountService(db).create(budgetId, {
			name: "Reserve",
			type: "savings",
		});
		const posting = { accountId, date: "2026-03-10", amount: -3000 };
		const ordinary = ledger.create(budgetId, posting);
		const split = ledger.create(budgetId, {
			...posting,
			splits: [{ amount: -1000 }, { amount: -2000 }],
		});
		db.update(schema.transactionSplit)
			.set({ amount: -500 })
			.where(eq(schema.transactionSplit.id, split.splits[0].id))
			.run();
		const before = await api.list(accountId);
		const response = await api.bulk({
			action: "move_to_account",
			destinationAccountId: reserve.id,
			transactionIds: [ordinary.id, split.id],
		});
		expect(response.status).toBe(400);
		expect(await api.list(accountId)).toEqual(before);
		expect(await api.list(reserve.id)).toEqual([]);
	});

	it("rejects the whole move if an entry or destination is no longer eligible", async () => {
		const api = await transactionApi();
		const ledger = new TransactionService(db);
		const accounts = new AccountService(db);
		const reserve = accounts.create(budgetId, {
			name: "Reserve",
			type: "savings",
		});
		const foreignBudget = new BudgetService(db).create(userId, {
			name: "Separate Budget",
			mode: "forecast",
		});
		const foreign = accounts.create(foreignBudget.id, {
			name: "Separate Checking",
			type: "checking",
		});
		const posting = { accountId, date: "2026-03-10", amount: -1000 };
		const row = ledger.create(budgetId, posting);
		const foreignRow = ledger.create(foreignBudget.id, {
			...posting,
			accountId: foreign.id,
		});
		const before = await api.list(accountId);
		const opening = before.find((row) => row.entryKind === "opening");
		if (!opening) throw new Error("Expected an opening balance");
		for (const [destinationAccountId, transactionIds, status] of [
			[foreign.id, [row.id], 404],
			[accountId, [row.id], 422],
			[reserve.id, [row.id, "missing"], 404],
			[reserve.id, [row.id, foreignRow.id], 404],
			[reserve.id, [row.id, opening.id], 422],
		] as const) {
			const response = await api.bulk({
				action: "move_to_account",
				destinationAccountId,
				transactionIds,
			});
			expect(response.status).toBe(status);
			expect(await api.list(accountId)).toEqual(before);
			expect(await api.list(reserve.id)).toEqual([]);
		}
		accounts.update(budgetId, reserve.id, { closed: true });
		expect(
			(
				await api.bulk({
					action: "move_to_account",
					destinationAccountId: reserve.id,
					transactionIds: [row.id],
				})
			).status,
		).toBe(409);
		expect(await api.list(accountId)).toEqual(before);
		expect(await api.get(foreignRow.id, foreignBudget.id)).toEqual(foreignRow);
	});

	it("rejects a move that would duplicate an import reference in the destination", async () => {
		const api = await transactionApi();
		const ledger = new TransactionService(db);
		const reserve = new AccountService(db).create(budgetId, {
			name: "Reserve",
			type: "savings",
		});
		const posting = { accountId, date: "2026-03-10", amount: -1000 };
		const ordinary = ledger.create(budgetId, posting);
		const imported = ledger.create(budgetId, posting);
		const existing = ledger.create(budgetId, {
			...posting,
			accountId: reserve.id,
		});
		for (const entry of [imported, existing]) {
			db.update(schema.transaction)
				.set({ importId: "same-reference" })
				.where(eq(schema.transaction.id, entry.id))
				.run();
		}
		const before = await api.list(accountId);
		const destinationBefore = await api.list(reserve.id);
		const response = await api.bulk({
			action: "move_to_account",
			destinationAccountId: reserve.id,
			transactionIds: [ordinary.id, imported.id],
		});
		expect(response.status).toBe(409);
		expect(await api.list(accountId)).toEqual(before);
		expect(await api.list(reserve.id)).toEqual(destinationBefore);
	});

	it("lets Owners and Editors set and clear only selected row memos, including on a reconciled split transfer counterpart", async () => {
		const api = await transactionApi("owner");
		const { draft, tracking, categoryId, tagId } = splitTransferFixture();
		const split = await api.create({
			...draft,
			memo: "Shopping",
			tagIds: [tagId],
		});
		expect(split.status).toBe(201);
		const { id: parentId } = (await split.json()) as TransactionDto;
		const [leg] = await api.list(tracking.id);
		expect(
			(await api.patch(leg.id, { cleared: true, tagIds: [tagId] })).status,
		).toBe(200);
		new AccountService(db).reconcile(budgetId, {
			accountId: tracking.id,
			date: draft.date,
			statementBalance: 6000,
		});
		const transfer = await api.create({
			accountId,
			date: draft.date,
			amount: -800,
			transferAccountId: tracking.id,
			categoryId,
			memo: "Keep on the other side",
		});
		expect(transfer.status).toBe(201);
		const { id: transferId, transferTransactionId: otherId } =
			(await transfer.json()) as TransactionDto;
		if (!otherId) throw new Error("Expected a paired transfer");
		const allIds = [parentId, leg.id, transferId];
		const readRows = () => Promise.all(allIds.map((id) => api.get(id)));
		const initialRows = await readRows();
		expect(initialRows[1].reconciled).toBe(true);
		const other = await api.get(otherId);
		expect(other.memo).toBe("Keep on the other side");
		let expectedRows = initialRows;
		for (const [role, transactionIds, memo] of [
			["owner", [parentId, transferId], "Shared memo"],
			["editor", [leg.id], "Reconciled deposit"],
			["editor", allIds, null],
		] as const) {
			api.setRole(role);
			const response = await api.bulk({
				action: "set_memo",
				transactionIds,
				memo,
			});
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({
				ok: true,
				count: transactionIds.length,
			});
			const updated = await readRows();
			expect(updated).toEqual(
				expectedRows.map((row) =>
					transactionIds.includes(row.id)
						? {
								...row,
								memo,
								...(row.reconciled
									? { reconciliationVersion: expect.any(Number) }
									: {}),
							}
						: row,
				),
			);
			expectedRows = updated;
			expect(await api.get(otherId)).toEqual(other);
		}
		api.setRole("viewer");
		const rejected = await api.bulk({
			action: "set_memo",
			transactionIds: allIds,
			memo: "Unauthorized",
		});
		expect(rejected.status).toBe(403);
		expect(await readRows()).toEqual(expectedRows);
	});

	it("edits an open account's selected transfer memo without touching its counterpart in a closed account", async () => {
		const api = await transactionApi();
		const accounts = new AccountService(db);
		const savings = accounts.create(budgetId, {
			name: "Savings",
			type: "savings",
		});
		const response = await api.create({
			accountId,
			date: "2026-03-10",
			amount: -1000,
			transferAccountId: savings.id,
			memo: "Original transfer",
		});
		expect(response.status).toBe(201);
		const transfer = (await response.json()) as TransactionDto;
		const otherId = transfer.transferTransactionId;
		if (!otherId) throw new Error("Expected a paired transfer");
		const other = await api.get(otherId);
		expect(accounts.update(budgetId, savings.id, { closed: true }).closed).toBe(
			true,
		);

		const update = { action: "set_memo", memo: "Updated transfer" };
		expect(
			(await api.bulk({ ...update, transactionIds: [transfer.id] })).status,
		).toBe(200);
		expect(await api.get(transfer.id)).toEqual({
			...transfer,
			memo: "Updated transfer",
		});
		expect(
			(await api.bulk({ ...update, transactionIds: [otherId] })).status,
		).toBe(409);
		expect(await api.get(otherId)).toEqual(other);
	});

	it("makes no memo writes when the selection includes a missing or out-of-Budget transaction", async () => {
		const api = await transactionApi();
		const service = new TransactionService(db);
		const draft = { date: "2026-03-10", amount: -1000, memo: "Original memo" };
		const local = service.create(budgetId, { ...draft, accountId });
		const foreignBudget = new BudgetService(db).create(userId, {
			name: "Separate Budget",
			mode: "zero_based",
		});
		const foreignAccount = new AccountService(db).create(foreignBudget.id, {
			name: "Checking",
			type: "checking",
		});
		const foreign = service.create(foreignBudget.id, {
			...draft,
			accountId: foreignAccount.id,
		});

		for (const invalidId of ["missing-transaction", foreign.id]) {
			const response = await api.bulk({
				action: "set_memo",
				transactionIds: [local.id, invalidId],
				memo: "Do not apply",
			});
			expect(response.status).toBe(404);
			expect((await api.get(local.id)).memo).toBe("Original memo");
			expect((await api.get(foreign.id, foreignBudget.id)).memo).toBe(
				"Original memo",
			);
		}
		const omittedMemo = await api.bulk({
			action: "set_memo",
			transactionIds: [local.id],
		});
		expect(omittedMemo.status).toBe(400);
		expect((await api.get(local.id)).memo).toBe("Original memo");
	});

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

	it("rejects bulk Add and Remove Tags atomically when any selected transaction is missing", async () => {
		const api = await transactionApi();
		const { draft, tagId } = splitTransferFixture();
		const response = await api.create({ ...draft, tagIds: [tagId] });
		expect(response.status).toBe(201);
		const parent = (await response.json()) as TransactionDto;
		expect(parent.tags).toMatchObject([{ id: tagId }]);
		const newTagId = generateId();
		db.insert(schema.tag)
			.values({ id: newTagId, budgetId, name: "Trip" })
			.run();
		const transactionIds = [parent.id, "missing-transaction"];

		for (const [action, id] of [
			["add_tags", newTagId],
			["remove_tags", tagId],
		]) {
			const rejected = await api.bulk({ action, transactionIds, tagIds: [id] });
			expect(rejected.status).toBe(404);
			expect(await api.get(parent.id)).toEqual(parent);
		}
	});

	it("rejects bulk review transitions without changing valid rows or clearing their review notes", async () => {
		const api = await transactionApi();
		const [opening] = await api.list(accountId);
		expect(opening.entryKind).toBe("opening");
		const service = new TransactionService(db);
		const draft = { accountId, date: "2026-03-10", amount: -1000 };
		const reviewed = service.create(budgetId, {
			...draft,
			reviewStatus: "reviewed",
		});
		const needsReview = service.create(budgetId, {
			...draft,
			reviewStatus: "needs_review",
			reviewNote: "Keep this note",
		});

		const rejectedFlag = await api.bulk({
			action: "set_review_status",
			transactionIds: [reviewed.id, opening.id],
			reviewStatus: "needs_review",
		});
		expect(rejectedFlag.status).toBe(422);
		expect(await api.get(reviewed.id)).toEqual(reviewed);
		const rejectedReview = await api.bulk({
			action: "set_review_status",
			transactionIds: [needsReview.id, "missing-transaction"],
			reviewStatus: "reviewed",
		});
		expect(rejectedReview.status).toBe(404);
		expect(await api.get(needsReview.id)).toEqual(needsReview);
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

	it("filters transactions by onBudget and entryKind and rejects invalid filter values", async () => {
		const { listHandler } = await loadHandlers("viewer");
		const accounts = new AccountService(db);
		const txService = new TransactionService(db);

		const trackingAccount = accounts.create(budgetId, {
			name: "Home Equity",
			type: "real_estate",
			onBudget: false,
			openingBalance: 250_000_00,
			openingDate: "2026-03-01",
		});

		const budgetNormal = txService.create(budgetId, {
			accountId,
			date: "2026-03-05",
			amount: -4_500,
			memo: "Budget normal",
		});
		const trackingNormal = txService.create(budgetId, {
			accountId: trackingAccount.id,
			date: "2026-03-06",
			amount: -1_200,
			memo: "Tracking normal",
		});
		const reconcileRes = accounts.reconcile(budgetId, {
			accountId,
			statementBalance: 20_000,
			date: "2026-03-07",
			createAdjustment: true,
		});
		expect(reconcileRes.adjustmentTransactionId).not.toBeNull();

		const fetchList = async (qs: string) => {
			const res = await listHandler({
				request: new Request(
					`http://localhost/api/budgets/${budgetId}/transactions?${qs}`,
				),
				params: { budgetId },
			} as Parameters<typeof listHandler>[0]);
			if (!(res instanceof Response)) throw new Error("Expected Response");
			return res;
		};

		const onBudgetNormalRes = await fetchList("onBudget=true&entryKind=normal");
		expect(onBudgetNormalRes.status).toBe(200);
		const onBudgetNormalBody =
			(await onBudgetNormalRes.json()) as TransactionListResponse;
		expect(onBudgetNormalBody.transactions.map((t) => t.id)).toEqual([
			budgetNormal.id,
		]);

		const trackingRes = await fetchList("onBudget=false&entryKind=normal");
		expect(trackingRes.status).toBe(200);
		const trackingBody = (await trackingRes.json()) as TransactionListResponse;
		expect(trackingBody.transactions.map((t) => t.id)).toEqual([
			trackingNormal.id,
		]);

		const adjustmentsRes = await fetchList("entryKind=adjustment");
		expect(adjustmentsRes.status).toBe(200);
		const adjustmentsBody =
			(await adjustmentsRes.json()) as TransactionListResponse;
		expect(adjustmentsBody.transactions.map((t) => t.id)).toEqual([
			reconcileRes.adjustmentTransactionId,
		]);

		const badOnBudget = await fetchList("onBudget=maybe");
		expect(badOnBudget.status).toBe(400);

		const badEntryKind = await fetchList("entryKind=bogus");
		expect(badEntryKind.status).toBe(400);

		// Multi-category (categoryIds) and uncategorized filtering across non-splits, splits, transfers, and pagination
		const cats = new CategoryService(db);
		const group = cats.createGroup(budgetId, { name: "Everyday" });
		const groceries = cats.createCategory(budgetId, group.id, {
			name: "Groceries",
		});
		const coffee = cats.createCategory(budgetId, group.id, {
			name: "Coffee",
		});
		const rent = cats.createCategory(budgetId, group.id, {
			name: "Rent",
		});
		const savings = accounts.create(budgetId, {
			name: "Savings",
			type: "savings",
			onBudget: true,
		});

		const txGroceries = txService.create(budgetId, {
			accountId,
			date: "2026-03-10",
			amount: -6_000,
			categoryId: groceries.id,
		});
		const txSplitCoffeeAndTransfer = txService.create(budgetId, {
			accountId,
			date: "2026-03-11",
			amount: -3_500,
			splits: [
				{ categoryId: coffee.id, amount: -1_500 },
				{ transferAccountId: savings.id, amount: -2_000 },
			],
		});
		const txSplitWithUncat = txService.create(budgetId, {
			accountId,
			date: "2026-03-12",
			amount: -4_000,
			splits: [
				{ categoryId: rent.id, amount: -2_500 },
				{ categoryId: null, amount: -1_500 },
			],
		});
		txService.create(budgetId, {
			accountId,
			transferAccountId: savings.id,
			date: "2026-03-13",
			amount: -5_000,
		});
		txService.create(budgetId, {
			accountId,
			date: "2026-03-14",
			amount: -20_000,
			categoryId: rent.id,
		});

		const multiCatRes = await fetchList(
			`categoryIds=${groceries.id}&categoryIds=${coffee.id}&onBudget=true&entryKind=normal`,
		);
		expect(multiCatRes.status).toBe(200);
		const multiCatBody = (await multiCatRes.json()) as TransactionListResponse;
		expect(multiCatBody.transactions.map((t) => t.id)).toEqual([
			txSplitCoffeeAndTransfer.id,
			txGroceries.id,
		]);

		const uncatRes = await fetchList(
			"uncategorized=true&onBudget=true&entryKind=normal",
		);
		expect(uncatRes.status).toBe(200);
		const uncatBody = (await uncatRes.json()) as TransactionListResponse;
		// Includes txSplitWithUncat and budgetNormal; excludes transfers and fully categorized splits!
		expect(uncatBody.transactions.map((t) => t.id)).toEqual([
			txSplitWithUncat.id,
			budgetNormal.id,
		]);

		// Paginated uncategorized (limit=1) returns the first matching row directly despite newer categorized/transfer rows
		const pagedUncatRes = await fetchList(
			"uncategorized=true&onBudget=true&entryKind=normal&limit=1",
		);
		expect(pagedUncatRes.status).toBe(200);
		const pagedUncatBody =
			(await pagedUncatRes.json()) as TransactionListResponse;
		expect(pagedUncatBody.transactions.map((t) => t.id)).toEqual([
			txSplitWithUncat.id,
		]);
		expect(pagedUncatBody.nextCursor).not.toBeNull();

		const badUncat = await fetchList("uncategorized=maybe");
		expect(badUncat.status).toBe(400);
	});

	it("links transactions to a Goal in Forecast Mode only, with 422 for a bad link", async () => {
		const api = await transactionApi();
		const goalId = generateId();
		db.insert(schema.goal)
			.values({
				id: goalId,
				budgetId,
				kind: "save_up",
				name: "Japan Trip",
				targetAmount: 800_000,
			})
			.run();
		const link = { goalId, goalLinkKind: "spend_from_goal" };
		const draft = { accountId, date: "2026-03-14", amount: -142_000 };
		const bulkLink = (transactionIds: string[], body: object = link) =>
			api.bulk({ action: "set_goal_link", transactionIds, ...body });

		setBudgetMode("zero_based");
		const plain = (await (await api.create(draft)).json()) as TransactionDto;
		const refusals = [
			await api.create({ ...draft, ...link }),
			await api.patch(plain.id, link),
			await bulkLink([plain.id]),
		];
		for (const response of refusals) {
			expect(response.status).toBe(422);
			expect(await response.json()).toMatchObject({
				error: "Goals are only available in Forecast Mode",
			});
		}

		setBudgetMode("forecast");
		expect((await api.patch(plain.id, { goalId })).status).toBe(422);
		expect((await bulkLink([plain.id], { goalId })).status).toBe(422);
		expect((await bulkLink([plain.id], {})).status).toBe(422);
		expect(
			(await api.patch(plain.id, { goalId, goalLinkKind: "other" })).status,
		).toBe(400);
		expect((await bulkLink([plain.id])).status).toBe(200);

		const { listHandler } = await loadHandlers("viewer");
		const listed = (await listHandler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/transactions?goalId=${goalId}`,
			),
			params: { budgetId },
		} as Parameters<typeof listHandler>[0])) as Response;
		const body = (await listed.json()) as TransactionListResponse;
		expect(body.transactions).toMatchObject([{ id: plain.id, ...link }]);
		expect((await bulkLink([plain.id])).status).toBe(403);
	});
});
