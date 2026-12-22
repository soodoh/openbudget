import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { PayeeService } from "@/lib/services/payee-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

type Handler = (context: {
	request: Request;
	params: Record<string, string>;
}) => Promise<Response> | Response;

describe("/api/budgets/$budgetId/payees routes", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let budgetId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		userId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "API User",
				email: "api@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		budgetId = new BudgetService(db).create(userId, { name: "Household" }).id;
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	/**
	 * `enforceMinRole: false` lets a request through the route-level check so the
	 * service's own role guard is exercised.
	 */
	async function loadHandlers(
		role: BudgetRole,
		{ enforceMinRole = true }: { enforceMinRole?: boolean } = {},
	) {
		const requireBudgetAccess = vi.fn(
			async (_request: Request, _budgetId: string, minRole = "viewer") => {
				const rank = { viewer: 0, editor: 1, owner: 2 };
				if (enforceMinRole && rank[role] < rank[minRole as BudgetRole]) {
					throw Response.json({ error: "Forbidden" }, { status: 403 });
				}
				return { user: { id: userId }, budgetRole: role };
			},
		);
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({ requireBudgetAccess }));

		const [indexRoute, detailRoute, mergeRoute, bulkRoute] = await Promise.all([
			import("@/routes/api/budgets/$budgetId/payees/index"),
			import("@/routes/api/budgets/$budgetId/payees/$payeeId"),
			import("@/routes/api/budgets/$budgetId/payees/merge"),
			import("@/routes/api/budgets/$budgetId/payees/bulk"),
		]);
		const index = indexRoute.Route.options.server?.handlers as Record<
			"GET" | "POST",
			Handler
		>;
		const detail = detailRoute.Route.options.server?.handlers as Record<
			"GET" | "PATCH" | "DELETE",
			Handler
		>;
		const mergeHandlers = mergeRoute.Route.options.server?.handlers as Record<
			"POST",
			Handler
		>;
		const bulkHandlers = bulkRoute.Route.options.server?.handlers as Record<
			"POST",
			Handler
		>;
		const url = (path = "") =>
			`http://localhost/api/budgets/${budgetId}/payees${path}`;
		return {
			list: (query = "") =>
				index.GET({
					request: new Request(url(query)),
					params: { budgetId },
				}),
			create: (body: unknown) =>
				index.POST({
					request: new Request(url(), {
						method: "POST",
						body: JSON.stringify(body),
					}),
					params: { budgetId },
				}),
			rename: (payeeId: string, name: string) =>
				detail.PATCH({
					request: new Request(url(`/${payeeId}`), {
						method: "PATCH",
						body: JSON.stringify({ name }),
					}),
					params: { budgetId, payeeId },
				}),
			setHidden: (payeeId: string, isHidden: unknown) =>
				detail.PATCH({
					request: new Request(url(`/${payeeId}`), {
						method: "PATCH",
						body: JSON.stringify({ isHidden }),
					}),
					params: { budgetId, payeeId },
				}),
			merge: (body: unknown) =>
				mergeHandlers.POST({
					request: new Request(url("/merge"), {
						method: "POST",
						body: JSON.stringify(body),
					}),
					params: { budgetId },
				}),
			bulk: (body: unknown) =>
				bulkHandlers.POST({
					request: new Request(url("/bulk"), {
						method: "POST",
						body: JSON.stringify(body),
					}),
					params: { budgetId },
				}),
			remove: (payeeId: string) =>
				detail.DELETE({
					request: new Request(url(`/${payeeId}`), { method: "DELETE" }),
					params: { budgetId, payeeId },
				}),
		};
	}

	function seedPayee(name: string) {
		return new PayeeService(db).findOrCreateByName(budgetId, name);
	}

	it("lists payees with reference counts only when asked, keeping the autocomplete payload unchanged", async () => {
		const accountId = new AccountService(db).create(budgetId, {
			name: "Checking",
			type: "checking",
		}).id;
		const entry = new TransactionService(db).create(budgetId, {
			accountId,
			date: "2026-01-05",
			amount: -1200,
			payeeName: "Store",
		});
		const api = await loadHandlers("viewer");

		const plain = await api.list();
		expect(plain.status).toBe(200);
		expect(await plain.json()).toEqual([
			{
				id: entry.payeeId,
				budgetId,
				name: "Store",
				autoCategoryId: null,
				autoCategoryMode: "auto_learn",
				isHidden: false,
			},
		]);

		const withCounts = await api.list("?include=references");
		expect(withCounts.status).toBe(200);
		expect(await withCounts.json()).toEqual([
			{
				id: entry.payeeId,
				budgetId,
				name: "Store",
				autoCategoryId: null,
				autoCategoryMode: "auto_learn",
				isHidden: false,
				isSystem: false,
				references: {
					transactions: 1,
					splits: 0,
					scheduledTransactions: 0,
					scheduledSplits: 0,
					transactionRules: 0,
					total: 1,
				},
			},
		]);
	});

	it.each(["owner", "editor"] as const)(
		"lets an %s rename a payee and reports collisions and system payees as errors",
		async (role) => {
			const market = seedPayee("Market");
			const store = seedPayee("Store");
			const opening = seedPayee("Starting Balance");
			const api = await loadHandlers(role);

			const renamed = await api.rename(market.id, "Corner Market");
			expect(renamed.status).toBe(200);
			expect(await renamed.json()).toMatchObject({ name: "Corner Market" });

			const collision = await api.rename(market.id, "store");
			expect(collision.status).toBe(409);
			expect(await collision.json()).toEqual({
				error: 'A payee named "store" already exists',
				code: "payee_name_collision",
				existingPayee: { id: store.id, name: "Store" },
			});

			const system = await api.rename(opening.id, "Opening");
			expect(system.status).toBe(422);
			expect(await system.json()).toEqual({
				error: "System payees can't be renamed",
			});

			expect(
				new PayeeService(db).list(budgetId).map(({ name }) => name),
			).toEqual(["Corner Market", "Starting Balance", "Store"]);
		},
	);

	it.each(["owner", "editor"] as const)(
		"lets an %s merge payees into a survivor and refuses system payee sources",
		async (role) => {
			const accountId = new AccountService(db).create(budgetId, {
				name: "Checking",
				type: "checking",
			}).id;
			const entry = new TransactionService(db).create(budgetId, {
				accountId,
				date: "2026-01-05",
				amount: -450,
				payeeName: "STARBUCKS #1234",
			});
			const survivor = seedPayee("Starbucks Coffee");
			const opening = seedPayee("Starting Balance");
			const api = await loadHandlers(role);

			const merged = await api.merge({
				survivorId: survivor.id,
				sourceIds: [entry.payeeId],
			});
			expect(merged.status).toBe(200);
			expect(await merged.json()).toEqual(survivor);
			expect(
				new TransactionService(db).getById(budgetId, entry.id).payeeId,
			).toBe(survivor.id);

			const system = await api.merge({
				survivorId: survivor.id,
				sourceIds: [opening.id],
			});
			expect(system.status).toBe(422);
			expect((await api.merge({ survivorId: survivor.id })).status).toBe(400);
			expect(
				new PayeeService(db).list(budgetId).map(({ name }) => name),
			).toEqual(["Starbucks Coffee", "Starting Balance"]);
		},
	);

	it("forbids viewers from changing payees", async () => {
		const store = seedPayee("Store");
		const other = seedPayee("Other");
		const api = await loadHandlers("viewer");

		expect(
			(await api.merge({ survivorId: store.id, sourceIds: [other.id] })).status,
		).toBe(403);

		expect((await api.rename(store.id, "Renamed")).status).toBe(403);
		expect((await api.create({ name: "New" })).status).toBe(403);
		expect((await api.remove(store.id)).status).toBe(403);
		for (const action of ["hide", "delete"])
			expect(
				(await api.bulk({ action, payeeIds: [store.id, other.id] })).status,
			).toBe(403);
		expect(new PayeeService(db).list(budgetId)).toEqual([other, store]);
	});

	it("passes the caller's budget role to the service so viewers are refused even past the route check", async () => {
		const store = seedPayee("Store");
		const api = await loadHandlers("viewer", { enforceMinRole: false });

		const rename = await api.rename(store.id, "Renamed");
		expect(rename.status).toBe(403);
		const other = seedPayee("Other");
		expect(
			(await api.merge({ survivorId: store.id, sourceIds: [other.id] })).status,
		).toBe(403);
		expect((await api.create({ name: "New" })).status).toBe(403);
		expect((await api.remove(store.id)).status).toBe(403);
		for (const action of ["hide", "delete"])
			expect(
				(await api.bulk({ action, payeeIds: [store.id, other.id] })).status,
			).toBe(403);
		expect(new PayeeService(db).list(budgetId)).toEqual([other, store]);
	});

	describe("bulk hide and delete", () => {
		function seedReferenced(payeeName: string) {
			const accountId = new AccountService(db).create(budgetId, {
				name: "Checking",
				type: "checking",
			}).id;
			return new TransactionService(db).create(budgetId, {
				accountId,
				date: "2026-01-05",
				amount: -900,
				payeeName,
			});
		}

		it.each(["owner", "editor"] as const)(
			"lets an %s hide and delete selected payees",
			async (role) => {
				const oldCafe = seedPayee("Old Cafe");
				const diner = seedPayee("Diner");
				const api = await loadHandlers(role);

				const hidden = await api.bulk({
					action: "hide",
					payeeIds: [oldCafe.id, diner.id],
				});
				expect(hidden.status).toBe(200);
				expect(await hidden.json()).toEqual({ count: 2 });
				expect(new PayeeService(db).getById(budgetId, diner.id).isHidden).toBe(
					true,
				);

				const deleted = await api.bulk({
					action: "delete",
					payeeIds: [oldCafe.id, diner.id],
				});
				expect(deleted.status).toBe(200);
				expect(await deleted.json()).toEqual({ count: 2 });
				expect(new PayeeService(db).list(budgetId)).toEqual([]);
			},
		);

		it("refuses to delete referenced or system payees, in bulk or one at a time", async () => {
			const entry = seedReferenced("Gym");
			const opening = seedPayee("Starting Balance");
			const oldCafe = seedPayee("Old Cafe");
			const api = await loadHandlers("owner");

			const referenced = await api.bulk({
				action: "delete",
				payeeIds: [oldCafe.id, entry.payeeId],
			});
			expect(referenced.status).toBe(409);
			expect(await referenced.json()).toEqual({
				error: '"Gym" is still used and can\'t be deleted',
			});
			expect((await api.remove(entry.payeeId as string)).status).toBe(409);

			const system = await api.bulk({
				action: "delete",
				payeeIds: [opening.id],
			});
			expect(system.status).toBe(422);
			expect((await api.remove(opening.id)).status).toBe(422);
			expect((await api.bulk({ action: "rename", payeeIds: [] })).status).toBe(
				400,
			);

			expect(
				new PayeeService(db).list(budgetId).map(({ name }) => name),
			).toEqual(["Gym", "Old Cafe", "Starting Balance"]);
			expect(
				new TransactionService(db).getById(budgetId, entry.id).payeeId,
			).toBe(entry.payeeId);
		});

		it("refuses with 409 when single or bulk delete targets a Payee referenced by a Transaction Rule, while allowing setPayeeName-only Payees", async () => {
			const costco = seedPayee("Costco");
			const unused = seedPayee("Unused");
			const rules = new TransactionRuleService(db);
			const costcoRule = rules.create(
				budgetId,
				{
					name: "Costco rule",
					conditions: [
						{ field: "payee", operator: "is", payeeIds: [costco.id] },
					],
					actions: { setHidden: true },
				},
				"owner",
			);
			const nameRule = rules.create(
				budgetId,
				{
					name: "Name-only rule",
					conditions: [
						{
							field: "originalStatement",
							operator: "contains",
							value: "UNUSED",
						},
					],
					actions: { setPayeeName: "Unused" },
				},
				"owner",
			);
			const api = await loadHandlers("owner");

			const catalog = await api.list("?include=references");
			expect(await catalog.json()).toEqual([
				expect.objectContaining({
					id: costco.id,
					references: {
						transactions: 0,
						splits: 0,
						scheduledTransactions: 0,
						scheduledSplits: 0,
						transactionRules: 1,
						total: 1,
					},
				}),
				expect.objectContaining({
					id: unused.id,
					references: {
						transactions: 0,
						splits: 0,
						scheduledTransactions: 0,
						scheduledSplits: 0,
						transactionRules: 0,
						total: 0,
					},
				}),
			]);

			const bulkConflict = await api.bulk({
				action: "delete",
				payeeIds: [costco.id, unused.id],
			});
			expect(bulkConflict.status).toBe(409);
			expect(await bulkConflict.json()).toEqual({
				error: '"Costco" is still used and can\'t be deleted',
			});

			const singleConflict = await api.remove(costco.id);
			expect(singleConflict.status).toBe(409);

			const deleteUnused = await api.remove(unused.id);
			expect(deleteUnused.status).toBe(200);
			expect(
				new PayeeService(db).list(budgetId).map(({ name }) => name),
			).toEqual(["Costco"]);
			expect(rules.list(budgetId)).toEqual([costcoRule, nameRule]);
		});
	});

	describe("hide from autocomplete", () => {
		it.each(["owner", "editor"] as const)(
			"lets an %s hide a system payee and shows it as hidden in the catalog",
			async (role) => {
				const opening = seedPayee("Starting Balance");
				const api = await loadHandlers(role);

				const hidden = await api.setHidden(opening.id, true);
				expect(hidden.status).toBe(200);
				expect(await hidden.json()).toEqual({ ...opening, isHidden: true });
				expect(await (await api.list("?include=references")).json()).toEqual([
					expect.objectContaining({ id: opening.id, isHidden: true }),
				]);

				const invalid = await api.setHidden(opening.id, "yes");
				expect(invalid.status).toBe(400);
				expect(
					new PayeeService(db).getById(budgetId, opening.id).isHidden,
				).toBe(true);
			},
		);

		it.each([{ enforceMinRole: true }, { enforceMinRole: false }])(
			"refuses a viewer's hide with 403 (%o)",
			async (options) => {
				const store = seedPayee("Store");
				const api = await loadHandlers("viewer", options);

				expect((await api.setHidden(store.id, true)).status).toBe(403);
				expect(new PayeeService(db).getById(budgetId, store.id)).toEqual(store);
			},
		);
	});
});
