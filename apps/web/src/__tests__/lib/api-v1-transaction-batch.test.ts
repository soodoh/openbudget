import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { handleApiV1Request } from "@/lib/api-v1/dispatch";
import { API_V1_ENDPOINTS } from "@/lib/api-v1/registry";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { PersonalAccessTokenService } from "@/lib/services/personal-access-token-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { createTestDb } from "../test-utils";

interface ApiTransaction {
	id: string;
	account_id: string;
	payee_name: string | null;
	category_id: string | null;
	review_status: string;
	import_id: string | null;
	splits: { category_id: string | null; amount: number }[];
}

describe("/api/v1 companion batch ingestion", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let budgetId: string;
	let checkingId: string;
	let cardId: string;
	let groceriesId: string;
	let diningId: string;
	let householdId: string;
	let secret: string;

	beforeEach(() => {
		db = createTestDb();
		const ownerId = generateId();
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
		cardId = accounts.create(budgetId, {
			name: "Apple Card",
			type: "credit_card",
		}).id;
		const categories = new CategoryService(db);
		const group = categories.createGroup(budgetId, { name: "Everyday" });
		groceriesId = categories.createCategory(budgetId, group.id, {
			name: "Groceries",
		}).id;
		diningId = categories.createCategory(budgetId, group.id, {
			name: "Dining",
		}).id;
		householdId = categories.createCategory(budgetId, group.id, {
			name: "Household",
		}).id;
		secret = new PersonalAccessTokenService(db).create(ownerId, {
			name: "FinanceKit companion",
			capability: "read_write",
			scopeMode: "all_budgets",
			expiry: "never",
		}).secret;
	});

	function post(body: unknown): Promise<Response> {
		return handleApiV1Request(
			db,
			API_V1_ENDPOINTS,
			new Request(`http://localhost/api/v1/budgets/${budgetId}/transactions`, {
				method: "POST",
				headers: { authorization: `Bearer ${secret}` },
				body: JSON.stringify(body),
			}),
		);
	}

	async function list(): Promise<ApiTransaction[]> {
		const response = await handleApiV1Request(
			db,
			API_V1_ENDPOINTS,
			new Request(`http://localhost/api/v1/budgets/${budgetId}/transactions`, {
				headers: { authorization: `Bearer ${secret}` },
			}),
		);
		expect(response.status).toBe(200);
		return (await response.json()).data;
	}

	function item(fields: Record<string, unknown>) {
		return {
			account_id: checkingId,
			date: "2026-03-10",
			amount: -1_000,
			...fields,
		};
	}

	it("applies Transaction Rules to import_id items without clobbering explicit splits, and dedupes a resend", async () => {
		new TransactionRuleService(db).create(
			budgetId,
			{
				name: "Coffee shops",
				conditions: [{ field: "payee", operator: "contains", value: "COFFEE" }],
				actions: {
					classification: { type: "setCategory", categoryId: diningId },
					setPayeeName: "Coffee",
					addTagIds: [],
					removeTagIds: [],
				},
			},
			"owner",
		);
		const batch = {
			transactions: [
				item({ import_id: "i1", payee_name: "COFFEE 123", amount: -450 }),
				item({
					import_id: "i2",
					payee_name: "COFFEE 456",
					amount: -3_000,
					splits: [
						{ category_id: groceriesId, amount: -2_000 },
						{ category_id: householdId, amount: -1_000 },
					],
				}),
				item({ payee_name: "COFFEE 789", amount: -500 }),
			],
		};

		const first = await post(batch);
		expect(first.status).toBe(201);
		expect(await first.json()).toEqual({
			created: 3,
			duplicates: 0,
			errors: [],
		});

		const rows = await list();
		const byImportId = (importId: string | null) =>
			rows.filter((row) => row.import_id === importId);
		const [a] = byImportId("i1");
		const [b] = byImportId("i2");
		const [c] = byImportId(null);
		expect(a).toMatchObject({
			payee_name: "Coffee",
			category_id: diningId,
			review_status: "needs_review",
		});
		expect(b).toMatchObject({
			payee_name: "Coffee",
			category_id: null,
			review_status: "needs_review",
		});
		expect(
			b.splits
				.map((line) => [line.category_id, line.amount])
				.sort((x, y) => Number(x[1]) - Number(y[1])),
		).toEqual([
			[groceriesId, -2_000],
			[householdId, -1_000],
		]);
		expect(c).toMatchObject({
			payee_name: "COFFEE 789",
			category_id: null,
			review_status: "needs_review",
		});

		const resent = await post(batch);
		expect(resent.status).toBe(201);
		expect(await resent.json()).toEqual({
			created: 1,
			duplicates: 2,
			errors: [],
		});
		expect(await list()).toHaveLength(4);
	});
	it("treats the same import_id on two different accounts as two transactions", async () => {
		const response = await post({
			transactions: [
				item({ account_id: checkingId, import_id: "fk-1" }),
				item({ account_id: cardId, import_id: "fk-1" }),
				item({ account_id: cardId, import_id: "fk-1" }),
			],
		});
		expect(await response.json()).toEqual({
			created: 2,
			duplicates: 1,
			errors: [],
		});
		const rows = await list();
		expect(rows.map((row) => row.account_id).sort()).toEqual(
			[checkingId, cardId].sort(),
		);
	});

	it("creates the valid items and reports each invalid one by its index", async () => {
		const response = await post({
			transactions: [
				item({ import_id: "ok-1" }),
				item({ import_id: "bad-shape", amount: "12.50" }),
				item({ import_id: "ok-2" }),
				item({
					import_id: "bad-split",
					amount: -1_000,
					splits: [{ category_id: diningId, amount: -1 }],
				}),
				item({ import_id: "bad-category", category_id: "missing" }),
			],
		});
		expect(response.status).toBe(201);
		const body = await response.json();
		expect(body).toMatchObject({ created: 2, duplicates: 0 });
		expect(body.errors).toEqual([
			{
				index: 1,
				import_id: "bad-shape",
				code: "invalid_request",
				message: expect.stringMatching(/^amount: /),
			},
			{
				index: 3,
				import_id: "bad-split",
				code: "invalid_request",
				message: expect.any(String),
			},
			{
				index: 4,
				import_id: "bad-category",
				code: "not_found",
				message: expect.any(String),
			},
		]);
		expect((await list()).map((row) => row.import_id).sort()).toEqual([
			"ok-1",
			"ok-2",
		]);
	});

	it("ingests a 500-item batch and refuses a 501-item batch whole", async () => {
		const items = (count: number, prefix: string) =>
			Array.from({ length: count }, (_, index) =>
				item({
					import_id: `${prefix}-${index}`,
					payee_name: `COFFEE ${index % 25}`,
					amount: -(index + 1),
				}),
			);

		const refused = await post({ transactions: items(501, "big") });
		expect(refused.status).toBe(422);
		expect((await refused.json()).error.code).toBe("batch_too_large");
		expect(await list()).toEqual([]);

		const started = performance.now();
		const accepted = await post({ transactions: items(500, "max") });
		const elapsed = performance.now() - started;
		expect(await accepted.json()).toEqual({
			created: 500,
			duplicates: 0,
			errors: [],
		});
		expect(await list()).toHaveLength(500);
		// Well inside a reverse proxy's usual 30-60s request timeout.
		expect(elapsed).toBeLessThan(10_000);
	});

	it("never creates two rows for one (account, import_id) under concurrent submissions", async () => {
		const batch = {
			transactions: [item({ import_id: "race" }), item({ import_id: "race" })],
		};
		const results = await Promise.all([post(batch), post(batch)]);
		const bodies = await Promise.all(results.map((r) => r.json()));
		expect(bodies.reduce((sum, body) => sum + body.created, 0)).toBe(1);
		expect(bodies.reduce((sum, body) => sum + body.duplicates, 0)).toBe(3);
		expect(await list()).toHaveLength(1);

		// The database itself refuses a second row, whatever the caller checked.
		const [row] = await list();
		expect(() =>
			db
				.insert(schema.transaction)
				.values({
					id: generateId(),
					accountId: checkingId,
					date: "2026-03-11",
					amount: -1,
					importId: "race",
					createdAt: new Date(),
					updatedAt: new Date(),
				})
				.run(),
		).toThrow(/UNIQUE/);
		expect(row.import_id).toBe("race");
	});

	it("answers a single create repeating an import_id with 409 and the existing transaction", async () => {
		const first = await post(item({ import_id: "solo", payee_name: "Shop" }));
		expect(first.status).toBe(201);
		const created = (await first.json()).data;
		expect(created).toMatchObject({
			import_id: "solo",
			review_status: "needs_review",
		});

		const again = await post(item({ import_id: "solo", payee_name: "Shop" }));
		expect(again.status).toBe(409);
		expect((await again.json()).error).toMatchObject({
			code: "duplicate_import_id",
			transaction_id: created.id,
		});
	});

	it("reports which shape a malformed body was meant to be", async () => {
		const single = await post({ account_id: checkingId, date: "2026-03-10" });
		expect(single.status).toBe(400);
		expect((await single.json()).error.message).toMatch(/^body: amount: /);

		const batch = await post({ transactions: "not a list" });
		expect(batch.status).toBe(400);
		expect((await batch.json()).error.message).toMatch(/^body: transactions: /);
	});
});
