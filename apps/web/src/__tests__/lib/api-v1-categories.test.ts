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
import { pruneSyncTombstones } from "@/lib/services/sync-tombstone-pruning";
import { createTestDb } from "../test-utils";

describe("/api/v1 category groups and categories", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let ownerId: string;
	let budgetId: string;
	let categories: CategoryService;
	let everydayId: string;
	let billsId: string;
	let groceriesId: string;
	let diningId: string;
	let secret: string;

	function addUser(email: string): string {
		const id = generateId();
		db.insert(schema.user)
			.values({
				id,
				name: email,
				email,
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		return id;
	}

	function token(userId: string, capability: "read" | "read_write"): string {
		return new PersonalAccessTokenService(db).create(userId, {
			name: "Script",
			capability,
			scopeMode: "all_budgets",
			expiry: "never",
		}).secret;
	}

	beforeEach(() => {
		db = createTestDb();
		ownerId = addUser("owner@example.com");
		budgetId = new BudgetService(db).create(ownerId, { name: "Home" }).id;
		categories = new CategoryService(db);
		everydayId = categories.createGroup(budgetId, { name: "Everyday" }).id;
		billsId = categories.createGroup(budgetId, { name: "Bills" }).id;
		groceriesId = categories.createCategory(budgetId, everydayId, {
			name: "Groceries",
		}).id;
		diningId = categories.createCategory(budgetId, everydayId, {
			name: "Dining",
		}).id;
		secret = token(ownerId, "read_write");
	});

	function call(
		method: string,
		path: string,
		body?: unknown,
		bearer = secret,
		inBudgetId = budgetId,
	): Promise<Response> {
		return handleApiV1Request(
			db,
			API_V1_ENDPOINTS,
			new Request(`http://localhost/api/v1/budgets/${inBudgetId}${path}`, {
				method,
				headers: { authorization: `Bearer ${bearer}` },
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
		);
	}

	async function read(path: string) {
		const response = await call("GET", path);
		expect(response.status).toBe(200);
		return response.json();
	}

	async function revision(): Promise<number> {
		return (await read("/categories")).revision;
	}

	const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

	describe("reading", () => {
		it("lists category groups and categories in budget order", async () => {
			const groups = await read("/category-groups");
			expect(groups.data).toEqual([
				{
					id: everydayId,
					name: "Everyday",
					kind: "expense",
					hidden: false,
					sort_order: 0,
				},
				{
					id: billsId,
					name: "Bills",
					kind: "expense",
					hidden: false,
					sort_order: 1,
				},
			]);
			expect(groups.deleted_ids).toEqual([]);

			const list = await read("/categories");
			expect(list.data).toEqual([
				{
					id: groceriesId,
					group_id: everydayId,
					name: "Groceries",
					notes: null,
					hidden: false,
					sort_order: 0,
					flex_bucket: null,
					linked_account_id: null,
				},
				expect.objectContaining({ id: diningId, sort_order: 1 }),
			]);
			expect(list.revision).toBe(groups.revision);
		});

		it("lists a credit card's payment category with the account it is linked to", async () => {
			const card = new AccountService(db).create(budgetId, {
				name: "Visa",
				type: "credit_card",
			});

			const groups = await read("/category-groups");
			const list = await read("/categories");

			const payment = list.data.find(
				(row: { linked_account_id: string | null }) =>
					row.linked_account_id === card.id,
			);
			expect(payment).toBeDefined();
			expect(
				groups.data.find((g: { id: string }) => g.id === payment.group_id).kind,
			).toBe("cc_payment");
		});
	});

	describe("Delta Sync", () => {
		it("lists a category deleted in the app in deleted_ids only, and not its unchanged group", async () => {
			const before = await revision();

			categories.deleteCategory(budgetId, groceriesId);

			const list = await read(`/categories?since_revision=${before}`);
			expect(list.deleted_ids).toEqual([groceriesId]);
			expect(ids(list.data)).not.toContain(groceriesId);
			const groups = await read(`/category-groups?since_revision=${before}`);
			expect(groups.data).toEqual([]);
			expect(groups.deleted_ids).toEqual([]);
		});

		it("returns only the groups and categories changed after the cursor", async () => {
			const before = await revision();

			categories.updateGroup(budgetId, billsId, { name: "Fixed bills" });
			categories.updateCategory(budgetId, diningId, { isHidden: true });

			const groups = await read(`/category-groups?since_revision=${before}`);
			expect(ids(groups.data)).toEqual([billsId]);
			const list = await read(`/categories?since_revision=${before}`);
			expect(ids(list.data)).toEqual([diningId]);
			expect(list.data[0].hidden).toBe(true);
			const none = await read(`/categories?since_revision=${list.revision}`);
			expect(none).toEqual({
				data: [],
				deleted_ids: [],
				revision: list.revision,
			});
		});

		it("lists a deleted group and the categories that went with it in each delta's deleted_ids", async () => {
			const before = await revision();

			categories.deleteGroup(budgetId, everydayId);

			const groups = await read(`/category-groups?since_revision=${before}`);
			expect(groups.deleted_ids).toEqual([everydayId]);
			const list = await read(`/categories?since_revision=${before}`);
			expect(list.deleted_ids.sort()).toEqual([groceriesId, diningId].sort());
			expect(list.data).toEqual([]);
		});

		it("answers 410 cursor_expired for both collections once the delete is pruned", async () => {
			const before = await revision();
			categories.deleteCategory(budgetId, groceriesId);
			pruneSyncTombstones(db, new Date(Date.now() + 91 * 24 * 60 * 60 * 1000));

			for (const path of ["/category-groups", "/categories"]) {
				const response = await call("GET", `${path}?since_revision=${before}`);
				expect(response.status, path).toBe(410);
				expect(await response.json()).toMatchObject({
					error: { code: "cursor_expired" },
				});
			}
		});
	});

	describe("writing", () => {
		it("creates a group and a category in it, then updates both", async () => {
			const groupResponse = await call("POST", "/category-groups", {
				name: "  Savings  ",
			});
			expect(groupResponse.status).toBe(201);
			const group = (await groupResponse.json()).data;
			expect(group).toMatchObject({
				name: "Savings",
				kind: "expense",
				sort_order: 2,
				hidden: false,
			});

			const categoryResponse = await call("POST", "/categories", {
				group_id: group.id,
				name: "Vacation",
			});
			expect(categoryResponse.status).toBe(201);
			const category = (await categoryResponse.json()).data;
			expect(category).toMatchObject({
				group_id: group.id,
				name: "Vacation",
				sort_order: 0,
			});

			const groupPatch = await call("PATCH", `/category-groups/${group.id}`, {
				name: "Goals",
				hidden: true,
			});
			expect(groupPatch.status).toBe(200);
			expect((await groupPatch.json()).data).toMatchObject({
				id: group.id,
				name: "Goals",
				hidden: true,
			});

			const categoryPatch = await call("PATCH", `/categories/${category.id}`, {
				name: "Travel",
				notes: "Summer",
				hidden: true,
			});
			expect(categoryPatch.status).toBe(200);
			const updated = (await categoryPatch.json()).data;
			expect(updated).toMatchObject({
				id: category.id,
				name: "Travel",
				notes: "Summer",
				hidden: true,
			});
			expect((await read("/categories")).data).toContainEqual(updated);
		});

		it("answers 400 for a blank name or a cc_payment group", async () => {
			expect(
				(await call("POST", "/category-groups", { name: "  " })).status,
			).toBe(400);
			expect(
				(
					await call("POST", "/category-groups", {
						name: "Cards",
						kind: "cc_payment",
					})
				).status,
			).toBe(400);
			expect(
				(await call("PATCH", `/categories/${diningId}`, { name: "" })).status,
			).toBe(400);
		});

		it("answers 400 for a PATCH with no field it can change", async () => {
			const before = await revision();

			for (const [path, body] of [
				[`/category-groups/${billsId}`, {}],
				[`/category-groups/${billsId}`, { sort_order: 3 }],
				[`/categories/${diningId}`, {}],
				[`/categories/${diningId}`, { group_id: billsId }],
			] as const) {
				const response = await call("PATCH", path, body);
				const label = `${path} ${JSON.stringify(body)}`;
				expect(response.status, label).toBe(400);
				expect(await response.json(), label).toMatchObject({
					error: {
						code: "invalid_request",
						message: "body: send at least one field to change",
					},
				});
			}
			expect(await revision()).toBe(before);
		});

		it("answers 422 for an income group or a Flex Bucket in a Zero-Based Budget", async () => {
			const before = await revision();

			const group = await call("POST", "/category-groups", {
				name: "Pay",
				kind: "income",
			});
			const category = await call("POST", "/categories", {
				group_id: billsId,
				name: "Rent",
				flex_bucket: "fixed",
			});

			expect(group.status).toBe(422);
			expect(category.status).toBe(422);
			expect(await revision()).toBe(before);
		});

		it("takes and reports a Flex Bucket on a Forecast expense category only", async () => {
			const forecastId = new BudgetService(db).create(ownerId, {
				name: "Plan",
				mode: "forecast",
			}).id;
			async function post(path: string, body: unknown) {
				const response = await call("POST", path, body, secret, forecastId);
				expect(response.status).toBe(201);
				return (await response.json()).data;
			}
			const spending = await post("/category-groups", { name: "Spending" });
			const income = await post("/category-groups", {
				name: "Pay",
				kind: "income",
			});

			const rent = await post("/categories", {
				group_id: spending.id,
				name: "Rent",
				flex_bucket: "fixed",
			});
			const salary = await post("/categories", {
				group_id: income.id,
				name: "Salary",
			});

			expect(rent.flex_bucket).toBe("fixed");
			expect(salary.flex_bucket).toBeNull();
		});

		it("answers 404 for a group or category of another Budget", async () => {
			const otherId = new BudgetService(db).create(ownerId, {
				name: "Other",
			}).id;
			const theirs = categories.createGroup(otherId, { name: "Theirs" });
			const theirCategory = categories.createCategory(otherId, theirs.id, {
				name: "Secret",
			});

			for (const [method, path, body] of [
				["PATCH", `/category-groups/${theirs.id}`, { name: "Mine" }],
				["PATCH", `/categories/${theirCategory.id}`, { name: "Mine" }],
				["POST", "/categories", { group_id: theirs.id, name: "Mine" }],
			] as const) {
				expect((await call(method, path, body)).status, path).toBe(404);
			}
		});

		it("refuses POST and PATCH to a Viewer and to a read token", async () => {
			const viewerId = addUser("viewer@example.com");
			new MemberService(db).addByEmail(budgetId, {
				email: "viewer@example.com",
				role: "viewer",
			});
			const before = await revision();

			for (const bearer of [
				token(viewerId, "read_write"),
				token(ownerId, "read"),
			]) {
				for (const [method, path, body] of [
					["POST", "/category-groups", { name: "New" }],
					["PATCH", `/category-groups/${billsId}`, { name: "New" }],
					["POST", "/categories", { group_id: billsId, name: "New" }],
					["PATCH", `/categories/${diningId}`, { name: "New" }],
				] as const) {
					const response = await call(method, path, body, bearer);
					expect(response.status, `${method} ${path}`).toBe(403);
				}
				expect(
					(await call("GET", "/categories", undefined, bearer)).status,
				).toBe(200);
			}
			expect(await revision()).toBe(before);
			expect(
				db
					.select({ name: schema.category.name })
					.from(schema.category)
					.where(eq(schema.category.id, diningId))
					.get()?.name,
			).toBe("Dining");
		});
	});
});
