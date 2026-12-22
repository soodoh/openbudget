import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { handleApiV1Request } from "@/lib/api-v1/dispatch";
import { buildOpenApiDocument } from "@/lib/api-v1/openapi";
import { API_V1_ENDPOINTS } from "@/lib/api-v1/registry";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { MemberService } from "@/lib/services/member-service";
import { PersonalAccessTokenService } from "@/lib/services/personal-access-token-service";
import { pruneSyncTombstones } from "@/lib/services/sync-tombstone-pruning";
import { createTestDb } from "../test-utils";

describe("/api/v1 accounts", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let ownerId: string;
	let otherId: string;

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

	beforeEach(() => {
		db = createTestDb();
		ownerId = addUser("owner@example.com");
		otherId = addUser("other@example.com");
	});

	/** A Budget the token owner belongs to with `role`. */
	function budgetAs(role: "owner" | "editor" | "viewer") {
		if (role === "owner") {
			return {
				id: new BudgetService(db).create(ownerId, { name: "Mine" }).id,
				memberId: "",
			};
		}
		const { id } = new BudgetService(db).create(otherId, { name: "Shared" });
		const member = new MemberService(db).addByEmail(id, {
			email: "owner@example.com",
			role,
		});
		return { id, memberId: member.id };
	}

	function token(capability: "read" | "read_write"): string {
		return new PersonalAccessTokenService(db).create(ownerId, {
			name: "Script",
			capability,
			scopeMode: "all_budgets",
			expiry: "never",
		}).secret;
	}

	function call(
		secret: string,
		method: string,
		path: string,
		body?: unknown,
	): Promise<Response> {
		return handleApiV1Request(
			db,
			API_V1_ENDPOINTS,
			new Request(`http://localhost/api/v1${path}`, {
				method,
				headers: { authorization: `Bearer ${secret}` },
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
		);
	}

	function revisionOf(budgetId: string): number {
		const row = db
			.select({ revision: schema.budget.revision })
			.from(schema.budget)
			.where(eq(schema.budget.id, budgetId))
			.get();
		return row?.revision ?? -1;
	}

	describe("reading", () => {
		it("lists accounts with integer minor-unit balances, currency metadata and the Budget's revision", async () => {
			const budget = budgetAs("viewer");
			new AccountService(db).create(budget.id, {
				name: "Checking",
				type: "checking",
				openingBalance: 123456,
				openingDate: "2026-01-01",
			});

			const response = await call(
				token("read"),
				"GET",
				`/budgets/${budget.id}/accounts`,
			);

			expect(response.status).toBe(200);
			const body = await response.json();
			expect(body.revision).toBe(revisionOf(budget.id));
			expect(body.deleted_ids).toEqual([]);
			expect(body.data).toEqual([
				expect.objectContaining({
					name: "Checking",
					type: "checking",
					on_budget: true,
					closed: false,
					working_balance: 123456,
					cleared_balance: 123456,
					uncleared_balance: 0,
					currency: "USD",
					minor_unit_exponent: 2,
				}),
			]);
		});

		it("refuses accounts of a Budget outside the token's reach", async () => {
			const foreign = new BudgetService(db).create(otherId, { name: "Theirs" });
			const response = await call(
				token("read"),
				"GET",
				`/budgets/${foreign.id}/accounts`,
			);
			expect(response.status).toBe(404);
		});
	});

	describe("Delta Sync", () => {
		function seed() {
			const budget = budgetAs("viewer");
			const accounts = new AccountService(db);
			const create = (name: string) =>
				accounts.create(budget.id, { name, type: "checking" });
			return {
				budget,
				accounts,
				x: create("X"),
				y: create("Y"),
				z: create("Z"),
			};
		}

		it("reports an account renamed after the cursor in data and one deleted after it only in deleted_ids, never another Budget's tombstones", async () => {
			const { budget, accounts, x, y } = seed();
			const cursor = revisionOf(budget.id);

			// Another Budget deletes an account too.
			const other = new BudgetService(db).create(otherId, { name: "Other" });
			const stranger = new AccountService(db).create(other.id, {
				name: "Stranger",
				type: "cash",
			});
			new AccountService(db).delete(other.id, stranger.id);

			accounts.update(budget.id, x.id, { name: "X renamed" });
			accounts.update(budget.id, y.id, { name: "Y renamed" });
			accounts.delete(budget.id, y.id);

			const response = await call(
				token("read"),
				"GET",
				`/budgets/${budget.id}/accounts?since_revision=${cursor}`,
			);

			expect(response.status).toBe(200);
			const body = await response.json();
			expect(body.data.map((a: { id: string }) => a.id)).toEqual([x.id]);
			expect(body.data[0].name).toBe("X renamed");
			expect(body.deleted_ids).toEqual([y.id]);
			expect(body.revision).toBe(cursor + 3);
		});

		it("returns everything changed since a cursor of 0 and nothing at the current revision", async () => {
			const { budget } = seed();
			const secret = token("read");
			const all = await (
				await call(
					secret,
					"GET",
					`/budgets/${budget.id}/accounts?since_revision=0`,
				)
			).json();
			expect(all.data).toHaveLength(3);

			const none = await (
				await call(
					secret,
					"GET",
					`/budgets/${budget.id}/accounts?since_revision=${all.revision}`,
				)
			).json();
			expect(none).toEqual({
				data: [],
				deleted_ids: [],
				revision: all.revision,
			});
		});

		it("answers 410 cursor_expired once pruning has advanced minRetainedRevision past the cursor", async () => {
			const { budget, accounts, y } = seed();
			const cursor = revisionOf(budget.id);
			accounts.delete(budget.id, y.id);
			pruneSyncTombstones(db, new Date(Date.now() + 91 * 24 * 60 * 60 * 1000));
			const secret = token("read");

			const expired = await call(
				secret,
				"GET",
				`/budgets/${budget.id}/accounts?since_revision=${cursor}`,
			);
			expect(expired.status).toBe(410);
			expect(await expired.json()).toMatchObject({
				error: { code: "cursor_expired" },
			});

			// The pruned delete's revision is retained, so a cursor there is fine.
			const retained = await call(
				secret,
				"GET",
				`/budgets/${budget.id}/accounts?since_revision=${cursor + 1}`,
			);
			expect(retained.status).toBe(200);
			// A full read still works.
			expect(
				(await call(secret, "GET", `/budgets/${budget.id}/accounts`)).status,
			).toBe(200);
		});

		it("answers 400 for a since_revision that isn't a non-negative integer", async () => {
			const { budget } = seed();
			for (const bad of ["-1", "1.5", "abc", ""]) {
				const response = await call(
					token("read"),
					"GET",
					`/budgets/${budget.id}/accounts?since_revision=${bad}`,
				);
				expect(response.status, bad).toBe(400);
			}
		});
	});

	describe("writing", () => {
		it("creates an account for an Editor's read_write token, with an opening balance in minor units", async () => {
			const budget = budgetAs("editor");
			const response = await call(
				token("read_write"),
				"POST",
				`/budgets/${budget.id}/accounts`,
				{
					name: "Savings",
					type: "savings",
					opening_balance: 50000,
					opening_date: "2026-02-01",
				},
			);

			expect(response.status).toBe(201);
			const { data } = await response.json();
			expect(data).toMatchObject({
				name: "Savings",
				type: "savings",
				working_balance: 50000,
				currency: "USD",
				minor_unit_exponent: 2,
			});
			expect(new AccountService(db).getById(budget.id, data.id).name).toBe(
				"Savings",
			);
		});

		it("answers 400 for a non-integer opening balance and 422 for an on-budget tracking account", async () => {
			const budget = budgetAs("editor");
			const secret = token("read_write");
			const path = `/budgets/${budget.id}/accounts`;
			expect(
				(
					await call(secret, "POST", path, {
						name: "A",
						type: "checking",
						opening_balance: 12.5,
					})
				).status,
			).toBe(400);
			const tracking = await call(secret, "POST", path, {
				name: "House",
				type: "real_estate",
				on_budget: true,
			});
			expect(tracking.status).toBe(422);
			expect(await tracking.json()).toMatchObject({
				error: { code: "unprocessable_entity" },
			});
		});

		it("updates an account, and answers 404 for one in another Budget", async () => {
			const budget = budgetAs("editor");
			const account = new AccountService(db).create(budget.id, {
				name: "Old",
				type: "checking",
			});
			const secret = token("read_write");

			const response = await call(
				secret,
				"PATCH",
				`/budgets/${budget.id}/accounts/${account.id}`,
				{ name: "New", closed: true, sort_order: 4, notes: "Closed in May" },
			);
			expect(response.status).toBe(200);
			expect((await response.json()).data).toMatchObject({
				id: account.id,
				name: "New",
				closed: true,
				sort_order: 4,
				notes: "Closed in May",
			});

			const missing = await call(
				secret,
				"PATCH",
				`/budgets/${budget.id}/accounts/nope`,
				{ name: "x" },
			);
			expect(missing.status).toBe(404);
		});

		it("records a balance snapshot in native integer minor units, replacing the same day's", async () => {
			const budget = budgetAs("editor");
			const account = new AccountService(db).create(budget.id, {
				name: "Brokerage",
				type: "other_asset",
			});
			const secret = token("read_write");
			const path = `/budgets/${budget.id}/accounts/${account.id}/balance-snapshots`;

			const first = await call(secret, "POST", path, {
				date: "2026-03-31",
				balance: 1250099,
			});
			expect(first.status).toBe(200);
			expect((await first.json()).data).toMatchObject({
				account_id: account.id,
				date: "2026-03-31",
				balance: 1250099,
				source: "manual",
				currency: "USD",
				minor_unit_exponent: 2,
			});
			await call(secret, "POST", path, { date: "2026-03-31", balance: -5 });

			const rows = db
				.select()
				.from(schema.accountBalanceSnapshot)
				.where(eq(schema.accountBalanceSnapshot.accountId, account.id))
				.all();
			expect(rows.map((r) => r.balance)).toEqual([-5]);

			for (const balance of [12.34, "12.34"]) {
				expect(
					(await call(secret, "POST", path, { date: "2026-04-01", balance }))
						.status,
				).toBe(400);
			}
			expect(
				(
					await call(
						secret,
						"POST",
						`/budgets/${budget.id}/accounts/nope/balance-snapshots`,
						{ date: "2026-04-01", balance: 1 },
					)
				).status,
			).toBe(404);
		});
	});

	describe("role ceiling", () => {
		const draft = { name: "Nope", type: "checking" };

		it("creates a loan with zero terms that the app can then edit, and refuses one on budget", async () => {
			const budget = budgetAs("editor");
			const secret = token("read_write");
			const path = `/budgets/${budget.id}/accounts`;
			const loan = {
				name: "Car",
				type: "loan_auto",
				opening_balance: -900_000,
			};

			const response = await call(secret, "POST", path, loan);

			expect(response.status).toBe(201);
			const { data } = await response.json();
			expect(data).toMatchObject({
				type: "loan_auto",
				on_budget: false,
				working_balance: -900_000,
			});
			const accounts = new AccountService(db);
			expect(accounts.getById(budget.id, data.id).loanTerms).toEqual({
				aprBasisPoints: 0,
				minimumPayment: 0,
				monthlyEscrowFees: 0,
				paymentDueDay: 1,
			});
			accounts.update(budget.id, data.id, { loanTerms: { paymentDueDay: 9 } });
			expect(accounts.getById(budget.id, data.id).loanTerms).toMatchObject({
				paymentDueDay: 9,
			});

			expect(
				(await call(secret, "POST", path, { ...loan, on_budget: true })).status,
			).toBe(422);
		});

		it("refuses a Viewer's read_write token on every write", async () => {
			const budget = budgetAs("viewer");
			const account = new AccountService(db).create(budget.id, {
				name: "Existing",
				type: "checking",
			});
			const secret = token("read_write");
			const base = `/budgets/${budget.id}/accounts`;

			const attempts = [
				call(secret, "POST", base, draft),
				call(secret, "PATCH", `${base}/${account.id}`, { name: "x" }),
				call(secret, "POST", `${base}/${account.id}/balance-snapshots`, {
					date: "2026-01-01",
					balance: 1,
				}),
			];
			for (const response of await Promise.all(attempts)) {
				expect(response.status).toBe(403);
				expect(await response.json()).toMatchObject({
					error: { code: "forbidden" },
				});
			}
			expect(new AccountService(db).list(budget.id)).toHaveLength(1);
			expect(new AccountService(db).getById(budget.id, account.id).name).toBe(
				"Existing",
			);
		});

		it("lets an Editor write until they are demoted, then refuses the very next POST", async () => {
			const budget = budgetAs("editor");
			const secret = token("read_write");
			const path = `/budgets/${budget.id}/accounts`;

			expect((await call(secret, "POST", path, draft)).status).toBe(201);
			new MemberService(db).updateRole(budget.id, budget.memberId, "viewer");
			expect((await call(secret, "POST", path, draft)).status).toBe(403);
			expect(new AccountService(db).list(budget.id)).toHaveLength(1);
			expect((await call(secret, "GET", path)).status).toBe(200);
		});

		it("refuses a read token on any write, even an Owner's", async () => {
			const budget = budgetAs("owner");
			const account = new AccountService(db).create(budget.id, {
				name: "Existing",
				type: "checking",
			});
			const secret = token("read");
			const base = `/budgets/${budget.id}/accounts`;

			for (const response of [
				await call(secret, "POST", base, draft),
				await call(secret, "PATCH", `${base}/${account.id}`, { name: "x" }),
				await call(secret, "POST", `${base}/${account.id}/balance-snapshots`, {
					date: "2026-01-01",
					balance: 1,
				}),
			]) {
				expect(response.status).toBe(403);
				expect(await response.json()).toMatchObject({
					error: { code: "insufficient_scope" },
				});
			}
			expect(new AccountService(db).list(budget.id)).toHaveLength(1);
		});
	});

	describe("OpenAPI", () => {
		it("lists the account endpoints with the Delta Sync query and 410 response", () => {
			const doc = buildOpenApiDocument(API_V1_ENDPOINTS) as {
				paths: Record<string, Record<string, Record<string, unknown>>>;
			};
			const list = doc.paths["/budgets/{budgetId}/accounts"];
			expect(Object.keys(list).sort()).toEqual(["get", "post"]);
			expect(list.get.parameters).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						name: "since_revision",
						in: "query",
						required: false,
					}),
				]),
			);
			expect(Object.keys(list.get.responses as object)).toContain("410");
			expect(
				Object.keys(doc.paths["/budgets/{budgetId}/accounts/{accountId}"]),
			).toEqual(["patch"]);
			expect(
				Object.keys(
					doc.paths[
						"/budgets/{budgetId}/accounts/{accountId}/balance-snapshots"
					],
				),
			).toEqual(["post"]);
		});
	});
});
