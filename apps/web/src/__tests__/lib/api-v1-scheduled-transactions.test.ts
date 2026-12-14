import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { handleApiV1Request } from "@/lib/api-v1/dispatch";
import { API_V1_ENDPOINTS } from "@/lib/api-v1/registry";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { MemberService } from "@/lib/services/member-service";
import { PayeeService } from "@/lib/services/payee-service";
import { PersonalAccessTokenService } from "@/lib/services/personal-access-token-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TagService } from "@/lib/services/tag-service";
import { createTestDb } from "../test-utils";

describe("/api/v1 scheduled transactions", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let ownerId: string;
	let budgetId: string;
	let checkingId: string;
	let savingsId: string;
	let groceriesId: string;
	let diningId: string;
	let secret: string;

	beforeEach(() => {
		db = createTestDb();
		ownerId = generateId();
		db.insert(schema.user)
			.values({
				id: ownerId,
				name: "Owner",
				email: "owner@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		budgetId = new BudgetService(db).create(ownerId, { name: "Home" }).id;
		const accounts = new AccountService(db);
		checkingId = accounts.create(budgetId, {
			name: "Checking",
			type: "checking",
		}).id;
		savingsId = accounts.create(budgetId, {
			name: "Savings",
			type: "savings",
		}).id;
		const categories = new CategoryService(db);
		const group = categories.createGroup(budgetId, { name: "Everyday" });
		groceriesId = categories.createCategory(budgetId, group.id, {
			name: "Groceries",
		}).id;
		diningId = categories.createCategory(budgetId, group.id, {
			name: "Dining",
		}).id;
		secret = new PersonalAccessTokenService(db).create(ownerId, {
			name: "Script",
			capability: "read_write",
			scopeMode: "all_budgets",
			expiry: "never",
		}).secret;
	});

	function callIn(
		inBudgetId: string,
		method: string,
		path: string,
		body?: unknown,
		token = secret,
	): Promise<Response> {
		return handleApiV1Request(
			db,
			API_V1_ENDPOINTS,
			new Request(`http://localhost/api/v1/budgets/${inBudgetId}${path}`, {
				method,
				headers: { authorization: `Bearer ${token}` },
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
		);
	}

	function call(
		method: string,
		path: string,
		body?: unknown,
		token = secret,
	): Promise<Response> {
		return callIn(budgetId, method, path, body, token);
	}

	async function create(body: Record<string, unknown> = {}) {
		const response = await call("POST", "/scheduled-transactions", {
			account_id: checkingId,
			frequency: "monthly",
			next_date: "2026-03-10",
			amount: -2_500,
			...body,
		});
		expect(response.status).toBe(201);
		return (await response.json()).data;
	}

	async function listAll(query = "") {
		const response = await call("GET", `/scheduled-transactions${query}`);
		expect(response.status).toBe(200);
		return response.json();
	}

	describe("create, read, update and delete", () => {
		it("creates a scheduled transaction, reads it back and lists it", async () => {
			const landlord = new PayeeService(db).findOrCreateByName(
				budgetId,
				"Landlord",
			);
			const created = await create({
				payee_id: landlord.id,
				category_id: groceriesId,
				memo: "Rent",
			});

			expect(created).toMatchObject({
				account_id: checkingId,
				transfer_account_id: null,
				frequency: "monthly",
				interval_days: null,
				next_date: "2026-03-10",
				end_date: null,
				anchor_day: 10,
				auto_post: true,
				status: "active",
				amount: -2_500,
				payee_id: landlord.id,
				payee_name: "Landlord",
				category_id: groceriesId,
				memo: "Rent",
				tag_ids: [],
				splits: [],
				currency: "USD",
				minor_unit_exponent: 2,
			});

			const fetched = await call(
				"GET",
				`/scheduled-transactions/${created.id}`,
			);
			expect(fetched.status).toBe(200);
			expect((await fetched.json()).data).toEqual(created);

			const listed = await listAll();
			expect(listed.data).toEqual([created]);
			expect(listed.deleted_ids).toEqual([]);
		});

		it("updates only the fields sent and deletes the schedule", async () => {
			const tag = new TagService(db).create(budgetId, { name: "Bills" });
			const created = await create({ memo: "Rent" });

			const patched = await call(
				"PATCH",
				`/scheduled-transactions/${created.id}`,
				{
					amount: -3_000,
					status: "paused",
					auto_post: false,
					end_date: "2026-12-10",
					tag_ids: [tag.id],
				},
			);
			expect(patched.status).toBe(200);
			expect((await patched.json()).data).toMatchObject({
				id: created.id,
				amount: -3_000,
				status: "paused",
				auto_post: false,
				end_date: "2026-12-10",
				tag_ids: [tag.id],
				memo: "Rent",
				next_date: "2026-03-10",
			});

			const cleared = await call(
				"PATCH",
				`/scheduled-transactions/${created.id}`,
				{ end_date: null, memo: null },
			);
			expect((await cleared.json()).data).toMatchObject({
				end_date: null,
				memo: null,
			});

			const deleted = await call(
				"DELETE",
				`/scheduled-transactions/${created.id}`,
			);
			expect(deleted.status).toBe(200);
			expect((await deleted.json()).data).toEqual({ id: created.id });
			expect(
				(await call("GET", `/scheduled-transactions/${created.id}`)).status,
			).toBe(404);
			expect((await listAll()).data).toEqual([]);
		});

		it("moves next_date only when expected_next_date is still current", async () => {
			const created = await create();

			const missingExpectation = await call(
				"PATCH",
				`/scheduled-transactions/${created.id}`,
				{ next_date: "2026-04-10" },
			);
			expect(missingExpectation.status).toBe(400);

			const stale = await call(
				"PATCH",
				`/scheduled-transactions/${created.id}`,
				{ next_date: "2026-04-10", expected_next_date: "2026-02-10" },
			);
			expect(stale.status).toBe(409);

			const moved = await call(
				"PATCH",
				`/scheduled-transactions/${created.id}`,
				{ next_date: "2026-04-10", expected_next_date: "2026-03-10" },
			);
			expect(moved.status).toBe(200);
			expect((await moved.json()).data.next_date).toBe("2026-04-10");
		});

		it("refuses a schedule that breaks a rule and anything outside the Budget", async () => {
			const custom = await call("POST", "/scheduled-transactions", {
				account_id: checkingId,
				frequency: "custom_days",
				next_date: "2026-03-10",
				amount: -100,
			});
			expect(custom.status).toBe(400);

			const unknownAccount = await call("POST", "/scheduled-transactions", {
				account_id: "missing",
				frequency: "monthly",
				next_date: "2026-03-10",
				amount: -100,
			});
			expect(unknownAccount.status).toBe(404);

			const otherBudget = new BudgetService(db).create(ownerId, {
				name: "Other",
			});
			const cash = new AccountService(db).create(otherBudget.id, {
				name: "Cash",
				type: "cash",
			});
			const foreign = new ScheduledTransactionService(db).create(
				otherBudget.id,
				{
					accountId: cash.id,
					frequency: "monthly",
					nextDate: "2026-03-10",
					amount: -1,
				},
			);
			expect(
				(await call("GET", `/scheduled-transactions/${foreign.id}`)).status,
			).toBe(404);
			expect(
				(
					await call("PATCH", `/scheduled-transactions/${foreign.id}`, {
						memo: "x",
					})
				).status,
			).toBe(404);
			expect(
				(await call("DELETE", `/scheduled-transactions/${foreign.id}`)).status,
			).toBe(404);
		});
	});

	describe("splits and transfers", () => {
		it("round-trips a split schedule and replaces its lines on update", async () => {
			const created = await create({
				amount: -10_000,
				category_id: null,
				splits: [
					{ category_id: groceriesId, amount: -7_500, memo: "Food" },
					{ category_id: diningId, amount: -2_500 },
				],
			});
			expect(created.category_id).toBeNull();
			expect(
				created.splits.map((line: { category_id: string; amount: number }) => [
					line.category_id,
					line.amount,
				]),
			).toEqual([
				[groceriesId, -7_500],
				[diningId, -2_500],
			]);
			expect(created.splits[0]).toMatchObject({
				memo: "Food",
				transfer_account_id: null,
				tag_ids: [],
			});

			const resplit = await call(
				"PATCH",
				`/scheduled-transactions/${created.id}`,
				{
					splits: [
						{ category_id: groceriesId, amount: -6_000 },
						{ transfer_account_id: savingsId, amount: -4_000 },
					],
				},
			);
			expect(resplit.status).toBe(200);
			const lines = (await resplit.json()).data.splits;
			expect(lines).toHaveLength(2);
			expect(lines[1]).toMatchObject({
				transfer_account_id: savingsId,
				amount: -4_000,
			});

			const unsplit = await call(
				"PATCH",
				`/scheduled-transactions/${created.id}`,
				{ splits: [], category_id: diningId },
			);
			expect((await unsplit.json()).data).toMatchObject({
				splits: [],
				category_id: diningId,
			});

			const deleted = await call(
				"DELETE",
				`/scheduled-transactions/${created.id}`,
			);
			expect(deleted.status).toBe(200);
			expect(
				(await call("GET", `/scheduled-transactions/${created.id}`)).status,
			).toBe(404);
			expect(
				db
					.select()
					.from(schema.scheduledTransactionSplit)
					.where(
						eq(
							schema.scheduledTransactionSplit.scheduledTransactionId,
							created.id,
						),
					)
					.all(),
			).toEqual([]);
		});

		it("refuses split lines that don't add up to the amount", async () => {
			const response = await call("POST", "/scheduled-transactions", {
				account_id: checkingId,
				frequency: "monthly",
				next_date: "2026-03-10",
				amount: -10_000,
				splits: [{ category_id: groceriesId, amount: -1_000 }],
			});
			expect(response.status).toBe(400);
			expect((await listAll()).data).toEqual([]);
		});

		it("creates, updates and deletes a Scheduled Transaction that makes a transfer", async () => {
			const created = await create({
				amount: -50_000,
				transfer_account_id: savingsId,
			});
			expect(created).toMatchObject({
				account_id: checkingId,
				transfer_account_id: savingsId,
				amount: -50_000,
				payee_id: null,
			});
			expect(
				(
					await (
						await call("GET", `/scheduled-transactions/${created.id}`)
					).json()
				).data.transfer_account_id,
			).toBe(savingsId);

			const changed = await call(
				"PATCH",
				`/scheduled-transactions/${created.id}`,
				{ amount: -60_000 },
			);
			expect(changed.status).toBe(200);
			expect((await changed.json()).data).toMatchObject({
				transfer_account_id: savingsId,
				amount: -60_000,
			});

			const cleared = await call(
				"PATCH",
				`/scheduled-transactions/${created.id}`,
				{ transfer_account_id: null, category_id: groceriesId },
			);
			expect(cleared.status).toBe(200);
			expect((await cleared.json()).data).toMatchObject({
				transfer_account_id: null,
				category_id: groceriesId,
				amount: -60_000,
			});

			const retransferred = await call(
				"PATCH",
				`/scheduled-transactions/${created.id}`,
				{ transfer_account_id: savingsId },
			);
			expect((await retransferred.json()).data.transfer_account_id).toBe(
				savingsId,
			);

			const deleted = await call(
				"DELETE",
				`/scheduled-transactions/${created.id}`,
			);
			expect(deleted.status).toBe(200);
			expect(
				(await call("GET", `/scheduled-transactions/${created.id}`)).status,
			).toBe(404);
		});

		it("answers 422 for a transfer to a Tracking Account that names no Category", async () => {
			const home = new AccountService(db).create(budgetId, {
				name: "House",
				type: "real_estate",
			});
			const body = {
				account_id: checkingId,
				frequency: "monthly",
				next_date: "2026-03-10",
				amount: -50_000,
				transfer_account_id: home.id,
			};

			const refused = await call("POST", "/scheduled-transactions", body);
			expect(refused.status).toBe(422);
			expect((await refused.json()).error.code).toBe("unprocessable_entity");
			expect((await listAll()).data).toEqual([]);

			const accepted = await call("POST", "/scheduled-transactions", {
				...body,
				category_id: groceriesId,
			});
			expect(accepted.status).toBe(201);
			const { id } = (await accepted.json()).data;

			const clearedCategory = await call(
				"PATCH",
				`/scheduled-transactions/${id}`,
				{ category_id: null },
			);
			expect(clearedCategory.status).toBe(422);
			expect(
				(await (await call("GET", `/scheduled-transactions/${id}`)).json()).data
					.category_id,
			).toBe(groceriesId);
		});
	});

	describe("scheduled tick", () => {
		it("posts a due occurrence of an API-created schedule like an app-created one", async () => {
			const viaApi = await create({
				next_date: "2026-03-10",
				amount: -2_500,
				memo: "via api",
			});
			const viaApp = new ScheduledTransactionService(db).create(budgetId, {
				accountId: checkingId,
				frequency: "monthly",
				nextDate: "2026-03-10",
				amount: -2_500,
				memo: "via app",
			});

			new ScheduledTransactionService(db).catchUp(
				budgetId,
				new Date("2026-03-11T12:00:00Z"),
			);

			const posted = (await (await call("GET", "/transactions")).json())
				.data as {
				memo: string | null;
				date: string;
				amount: number;
				review_status: string;
				scheduled_transaction_id: string;
			}[];
			expect(
				posted
					.map(({ scheduled_transaction_id, date, amount, review_status }) => ({
						scheduled_transaction_id,
						date,
						amount,
						review_status,
					}))
					.sort((a, b) =>
						a.scheduled_transaction_id.localeCompare(
							b.scheduled_transaction_id,
						),
					),
			).toEqual(
				[viaApi.id, viaApp.id].sort().map((scheduled_transaction_id) => ({
					scheduled_transaction_id,
					date: "2026-03-10",
					amount: -2_500,
					review_status: "needs_review",
				})),
			);
			expect(
				(await listAll()).data.map(
					(row: { next_date: string }) => row.next_date,
				),
			).toEqual(["2026-04-10", "2026-04-10"]);
		});
	});

	describe("Delta Sync", () => {
		it("lists created and updated schedules after the cursor, including split-only and tag-only edits", async () => {
			const tag = new TagService(db).create(budgetId, { name: "Bills" });
			const split = await create({
				amount: -10_000,
				splits: [
					{ category_id: groceriesId, amount: -6_000 },
					{ category_id: diningId, amount: -4_000 },
				],
			});
			const tagged = await create();
			const untouched = await create();

			const start = await listAll();
			expect(start.data).toHaveLength(3);
			const cursor = start.revision;

			const fresh = await create({ memo: "new" });
			await call("PATCH", `/scheduled-transactions/${split.id}`, {
				splits: [
					{ category_id: groceriesId, amount: -6_000 },
					{ category_id: diningId, amount: -4_000, memo: "Dessert" },
				],
			});
			await call("PATCH", `/scheduled-transactions/${tagged.id}`, {
				tag_ids: [tag.id],
			});

			const changed = await listAll(`?since_revision=${cursor}`);
			expect(changed.data.map((row: { id: string }) => row.id).sort()).toEqual(
				[fresh.id, split.id, tagged.id].sort(),
			);
			expect(
				changed.data.some((row: { id: string }) => row.id === untouched.id),
			).toBe(false);
			expect(changed.revision).toBeGreaterThan(cursor);
			expect(changed.deleted_ids).toEqual([]);
		});

		it("lists deleted schedules in deleted_ids after the cursor", async () => {
			const row = await create();
			const kept = await create();
			const cursor = (await listAll()).revision;
			await call("DELETE", `/scheduled-transactions/${row.id}`);

			const body = await listAll(`?since_revision=${cursor}`);
			expect(body.data).toEqual([]);
			expect(body.deleted_ids).toEqual([row.id]);
			expect(kept.id).not.toBe(row.id);
		});

		it("answers 410 once the cursor predates the retained deletes", async () => {
			db.update(schema.budget)
				.set({ revision: 10, minRetainedRevision: 5 })
				.where(eq(schema.budget.id, budgetId))
				.run();
			const response = await call(
				"GET",
				"/scheduled-transactions?since_revision=2",
			);
			expect(response.status).toBe(410);
		});
	});

	describe("access", () => {
		it("refuses writes from a read-only token and from a Viewer", async () => {
			const created = await create();
			const readOnly = new PersonalAccessTokenService(db).create(ownerId, {
				name: "Reader",
				capability: "read",
				scopeMode: "all_budgets",
				expiry: "never",
			}).secret;

			expect(
				(await call("GET", "/scheduled-transactions", undefined, readOnly))
					.status,
			).toBe(200);
			const writes: [string, string, unknown][] = [
				[
					"POST",
					"/scheduled-transactions",
					{
						account_id: checkingId,
						frequency: "monthly",
						next_date: "2026-03-10",
						amount: -1,
					},
				],
				["PATCH", `/scheduled-transactions/${created.id}`, { memo: "x" }],
				["DELETE", `/scheduled-transactions/${created.id}`, undefined],
			];
			for (const [method, path, body] of writes) {
				expect((await call(method, path, body, readOnly)).status).toBe(403);
			}

			const otherId = generateId();
			db.insert(schema.user)
				.values({ id: otherId, name: "Other", email: "other@example.com" })
				.run();
			const shared = new BudgetService(db).create(otherId, { name: "Shared" });
			new MemberService(db).addByEmail(shared.id, {
				email: "owner@example.com",
				role: "viewer",
			});
			expect((await listAll()).data).toHaveLength(1);

			const sharedAccount = new AccountService(db).create(shared.id, {
				name: "Joint",
				type: "checking",
			});
			const sharedSchedule = new ScheduledTransactionService(db).create(
				shared.id,
				{
					accountId: sharedAccount.id,
					frequency: "monthly",
					nextDate: "2026-03-10",
					amount: -1_000,
					memo: "Shared rent",
				},
			);
			const viewerWrites: [string, string, unknown][] = [
				[
					"POST",
					"/scheduled-transactions",
					{
						account_id: sharedAccount.id,
						frequency: "monthly",
						next_date: "2026-03-10",
						amount: -1,
					},
				],
				[
					"PATCH",
					`/scheduled-transactions/${sharedSchedule.id}`,
					{ memo: "changed", amount: -2 },
				],
				["DELETE", `/scheduled-transactions/${sharedSchedule.id}`, undefined],
			];
			for (const [method, path, body] of viewerWrites) {
				expect((await callIn(shared.id, method, path, body)).status).toBe(403);
			}

			const unchanged = await callIn(
				shared.id,
				"GET",
				`/scheduled-transactions/${sharedSchedule.id}`,
			);
			expect(unchanged.status).toBe(200);
			expect((await unchanged.json()).data).toMatchObject({
				memo: "Shared rent",
				amount: -1_000,
			});
			expect(
				(
					await (
						await callIn(shared.id, "GET", "/scheduled-transactions")
					).json()
				).data,
			).toHaveLength(1);
		});
	});
});
