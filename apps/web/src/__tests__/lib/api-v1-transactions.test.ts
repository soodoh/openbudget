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
import { PersonalAccessTokenService } from "@/lib/services/personal-access-token-service";
import { TagService } from "@/lib/services/tag-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

describe("/api/v1 transactions", () => {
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

	function call(
		method: string,
		path: string,
		body?: unknown,
		token = secret,
	): Promise<Response> {
		return handleApiV1Request(
			db,
			API_V1_ENDPOINTS,
			new Request(`http://localhost/api/v1/budgets/${budgetId}${path}`, {
				method,
				headers: { authorization: `Bearer ${token}` },
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
		);
	}

	async function create(body: Record<string, unknown>) {
		const response = await call("POST", "/transactions", {
			account_id: checkingId,
			date: "2026-03-10",
			amount: -2_500,
			...body,
		});
		expect(response.status).toBe(201);
		return (await response.json()).data;
	}

	function revision(): number {
		return (
			db
				.select({ revision: schema.budget.revision })
				.from(schema.budget)
				.where(eq(schema.budget.id, budgetId))
				.get()?.revision ?? -1
		);
	}

	describe("Review Queue", () => {
		it("puts an API-created transaction in the Review Queue unless it says reviewed", async () => {
			const queued = await create({ payee_name: "Corner Shop" });
			const reviewed = await create({ review_status: "reviewed" });

			expect(queued).toMatchObject({
				account_id: checkingId,
				date: "2026-03-10",
				amount: -2_500,
				payee_name: "Corner Shop",
				review_status: "needs_review",
				currency: "USD",
				minor_unit_exponent: 2,
			});
			expect(reviewed.review_status).toBe("reviewed");

			const listed = await call(
				"GET",
				"/transactions?review_status=needs_review",
			);
			expect(listed.status).toBe(200);
			const body = await listed.json();
			expect(body.data.map((row: { id: string }) => row.id)).toEqual([
				queued.id,
			]);
		});

		it("marks a queued transaction reviewed with PATCH", async () => {
			const queued = await create({});
			const response = await call("PATCH", `/transactions/${queued.id}`, {
				review_status: "reviewed",
			});
			expect(response.status).toBe(200);
			expect((await response.json()).data.review_status).toBe("reviewed");
		});
	});

	describe("splits", () => {
		it("round-trips a two-line split with its amounts and categories", async () => {
			const created = await create({
				amount: -10_000,
				splits: [
					{ category_id: groceriesId, amount: -7_500, memo: "Food" },
					{ category_id: diningId, amount: -2_500 },
				],
			});

			const response = await call("GET", `/transactions/${created.id}`);

			expect(response.status).toBe(200);
			const { data } = await response.json();
			expect(data.category_id).toBeNull();
			// Lines come back in id order, not necessarily the order sent.
			expect(data.splits).toHaveLength(2);
			expect(data.splits).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						category_id: groceriesId,
						amount: -7_500,
						memo: "Food",
					}),
					expect.objectContaining({ category_id: diningId, amount: -2_500 }),
				]),
			);
		});

		it("refuses split lines that don't add up to the amount", async () => {
			const response = await call("POST", "/transactions", {
				account_id: checkingId,
				date: "2026-03-10",
				amount: -10_000,
				splits: [{ category_id: groceriesId, amount: -1 }],
			});
			expect(response.status).toBe(400);
		});
	});

	describe("transfers", () => {
		it("creates both sides of a transfer and deleting one side removes both", async () => {
			const created = await create({
				amount: -50_000,
				transfer_account_id: savingsId,
			});
			expect(created.transfer_account_id).toBe(savingsId);
			const otherId = created.transfer_transaction_id;
			expect(otherId).toEqual(expect.any(String));

			const other = await (
				await call("GET", `/transactions/${otherId}`)
			).json();
			expect(other.data).toMatchObject({
				account_id: savingsId,
				amount: 50_000,
				transfer_account_id: checkingId,
				transfer_transaction_id: created.id,
			});

			const deleted = await call("DELETE", `/transactions/${otherId}`);
			expect(deleted.status).toBe(200);

			expect((await call("GET", `/transactions/${created.id}`)).status).toBe(
				404,
			);
			expect((await call("GET", `/transactions/${otherId}`)).status).toBe(404);
		});
	});

	describe("reconciled lock", () => {
		async function reconciledTransaction() {
			const row = await create({ cleared: true, memo: "Rent" });
			new TransactionService(db).reconcile(budgetId, {
				accountId: checkingId,
				date: "2026-03-31",
				statementBalance: -2_500,
			});
			return row as { id: string };
		}

		it("refuses to PATCH or DELETE a reconciled transaction without allow_reconciled_override", async () => {
			const r = await reconciledTransaction();
			const before = await (await call("GET", `/transactions/${r.id}`)).json();
			const revisionBefore = revision();

			const patched = await call("PATCH", `/transactions/${r.id}`, {
				memo: "Changed",
			});
			expect(patched.status).toBe(409);
			expect((await patched.json()).error.code).toBe("transaction_reconciled");
			expect(await (await call("GET", `/transactions/${r.id}`)).json()).toEqual(
				before,
			);
			expect(revision()).toBe(revisionBefore);

			const overridden = await call("PATCH", `/transactions/${r.id}`, {
				memo: "Changed",
				allow_reconciled_override: true,
			});
			expect(overridden.status).toBe(200);
			expect((await overridden.json()).data).toMatchObject({
				memo: "Changed",
				reconciled: true,
			});

			const deleted = await call("DELETE", `/transactions/${r.id}`);
			expect(deleted.status).toBe(409);
			expect((await call("GET", `/transactions/${r.id}`)).status).toBe(200);

			const forced = await call(
				"DELETE",
				`/transactions/${r.id}?allow_reconciled_override=true`,
			);
			expect(forced.status).toBe(200);
			expect((await call("GET", `/transactions/${r.id}`)).status).toBe(404);
		});
		it("answers 400 to a PATCH holding only allow_reconciled_override", async () => {
			const r = await reconciledTransaction();
			const revisionBefore = revision();

			const response = await call("PATCH", `/transactions/${r.id}`, {
				allow_reconciled_override: true,
			});

			expect(response.status).toBe(400);
			expect(revision()).toBe(revisionBefore);
		});

		it("refuses changes to a transfer whose other side is reconciled", async () => {
			const transfer = await create({
				amount: -1_000,
				transfer_account_id: savingsId,
			});
			const otherId = transfer.transfer_transaction_id;
			await call("PATCH", `/transactions/${otherId}`, { cleared: true });
			new TransactionService(db).reconcile(budgetId, {
				accountId: savingsId,
				date: "2026-03-31",
				statementBalance: 1_000,
			});

			const patched = await call("PATCH", `/transactions/${transfer.id}`, {
				memo: "Changed",
			});
			expect(patched.status).toBe(409);
			expect((await patched.json()).error.code).toBe("transaction_reconciled");

			const deleted = await call("DELETE", `/transactions/${transfer.id}`);
			expect(deleted.status).toBe(409);
			expect((await deleted.json()).error.code).toBe("transaction_reconciled");
		});

		it("unreconciles a transaction the override unclears", async () => {
			const r = await reconciledTransaction();
			const response = await call("PATCH", `/transactions/${r.id}`, {
				cleared: false,
				allow_reconciled_override: true,
			});
			expect(response.status).toBe(200);
			expect((await response.json()).data).toMatchObject({
				cleared: false,
				reconciled: false,
			});
		});
	});

	describe("Transaction Rules", () => {
		beforeEach(() => {
			new TransactionRuleService(db).create(
				budgetId,
				{
					name: "Cafe is Dining",
					conditions: [{ field: "payee", operator: "contains", value: "Cafe" }],
					actions: {
						classification: { type: "setCategory", categoryId: diningId },
						addTagIds: [],
						removeTagIds: [],
					},
				},
				"owner",
			);
		});

		it("doesn't run rules on a create without import_id unless apply_rules is true", async () => {
			const plain = await create({ payee_name: "Cafe Luna" });
			expect(plain.category_id).toBeNull();

			const ruled = await create({
				payee_name: "Cafe Luna",
				apply_rules: true,
			});
			expect(ruled.category_id).toBe(diningId);
			expect(ruled.review_status).toBe("needs_review");
		});

		it("keeps explicit split lines when apply_rules runs", async () => {
			const created = await create({
				payee_name: "Cafe Luna",
				amount: -3_000,
				apply_rules: true,
				splits: [
					{ category_id: groceriesId, amount: -1_000 },
					{ category_id: groceriesId, amount: -2_000 },
				],
			});
			expect(created.category_id).toBeNull();
			expect(
				created.splits.map((line: { category_id: string }) => line.category_id),
			).toEqual([groceriesId, groceriesId]);
		});
	});

	describe("Delta Sync", () => {
		it("reports split-only and tag-only edits as changes to the transaction", async () => {
			const tag = new TagService(db).create(budgetId, { name: "Trip" });
			const split = await create({
				amount: -10_000,
				splits: [
					{ category_id: groceriesId, amount: -6_000 },
					{ category_id: diningId, amount: -4_000 },
				],
			});
			const tagged = await create({});
			const untouched = await create({});

			const start = await (await call("GET", "/transactions")).json();
			expect(start.data).toHaveLength(3);
			const cursor = start.revision;

			const service = new TransactionService(db);
			const lines = service.getById(budgetId, split.id).splits;
			service.update(budgetId, split.id, {
				splits: [
					{ id: lines[0].id, categoryId: groceriesId, amount: -6_000 },
					{
						id: lines[1].id,
						categoryId: diningId,
						amount: -4_000,
						memo: "Dessert",
					},
				],
			});
			service.update(budgetId, tagged.id, { tagIds: [tag.id] });

			const changed = await (
				await call("GET", `/transactions?since_revision=${cursor}`)
			).json();
			expect(changed.data.map((row: { id: string }) => row.id).sort()).toEqual(
				[split.id, tagged.id].sort(),
			);
			expect(untouched.id).not.toBeUndefined();
			const taggedRow = changed.data.find(
				(row: { id: string }) => row.id === tagged.id,
			);
			expect(taggedRow.tag_ids).toEqual([tag.id]);
			expect(changed.revision).toBeGreaterThan(cursor);
			expect(changed.deleted_ids).toEqual([]);
		});

		it("lists deleted transactions in deleted_ids after the cursor", async () => {
			const row = await create({});
			const cursor = (await (await call("GET", "/transactions")).json())
				.revision;
			await call("DELETE", `/transactions/${row.id}`);

			const body = await (
				await call("GET", `/transactions?since_revision=${cursor}`)
			).json();
			expect(body.data).toEqual([]);
			expect(body.deleted_ids).toEqual([row.id]);
		});
	});

	describe("filters", () => {
		it("filters by account, date range and category, including split lines", async () => {
			const early = await create({ date: "2026-01-05", category_id: diningId });
			const split = await create({
				date: "2026-02-10",
				amount: -3_000,
				splits: [
					{ category_id: groceriesId, amount: -1_000 },
					{ category_id: diningId, amount: -2_000 },
				],
			});
			const savings = await create({
				account_id: savingsId,
				date: "2026-02-15",
				category_id: groceriesId,
			});

			const ids = async (query: string) =>
				(await (await call("GET", `/transactions?${query}`)).json()).data
					.map((row: { id: string }) => row.id)
					.sort();

			expect(await ids(`account_id=${savingsId}`)).toEqual([savings.id]);
			expect(await ids("start_date=2026-02-01&end_date=2026-02-12")).toEqual([
				split.id,
			]);
			expect(await ids(`category_id=${diningId}`)).toEqual(
				[early.id, split.id].sort(),
			);
		});
	});

	describe("access", () => {
		it("refuses writes from a read-only token and from a Viewer", async () => {
			const readOnly = new PersonalAccessTokenService(db).create(ownerId, {
				name: "Reader",
				capability: "read",
				scopeMode: "all_budgets",
				expiry: "never",
			}).secret;
			const response = await call(
				"POST",
				"/transactions",
				{ account_id: checkingId, date: "2026-03-10", amount: -1 },
				readOnly,
			);
			expect(response.status).toBe(403);

			const otherId = generateId();
			db.insert(schema.user)
				.values({ id: otherId, name: "Other", email: "other@example.com" })
				.run();
			const shared = new BudgetService(db).create(otherId, { name: "Shared" });
			new MemberService(db).addByEmail(shared.id, {
				email: "owner@example.com",
				role: "viewer",
			});
			const viewerWrite = await handleApiV1Request(
				db,
				API_V1_ENDPOINTS,
				new Request(
					`http://localhost/api/v1/budgets/${shared.id}/transactions/x`,
					{
						method: "DELETE",
						headers: { authorization: `Bearer ${secret}` },
					},
				),
			);
			expect(viewerWrite.status).toBe(403);
		});

		it("answers 404 for a transaction in another Budget", async () => {
			const otherBudget = new BudgetService(db).create(ownerId, {
				name: "Other",
			});
			const account = new AccountService(db).create(otherBudget.id, {
				name: "Cash",
				type: "cash",
			});
			const foreign = new TransactionService(db).create(otherBudget.id, {
				accountId: account.id,
				date: "2026-03-10",
				amount: -1,
			});
			expect((await call("GET", `/transactions/${foreign.id}`)).status).toBe(
				404,
			);
			expect(
				(await call("PATCH", `/transactions/${foreign.id}`, { memo: "x" }))
					.status,
			).toBe(404);
		});
	});
});
