import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { handleApiV1Request } from "@/lib/api-v1/dispatch";
import { API_V1_ENDPOINTS } from "@/lib/api-v1/registry";
import type { BudgetMode } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { GoalService } from "@/lib/services/goal-service";
import { PersonalAccessTokenService } from "@/lib/services/personal-access-token-service";
import { testConfig } from "../test-config";
import { createTestDb } from "../test-utils";

// Reading Goals refreshes FX rates, which reads the instance config.
vi.mock("@/server/config", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/server/config")>()),
	getConfig: () => testConfig(),
}));

describe("/api/v1 Goals", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let ownerId: string;
	let secret: string;

	beforeEach(() => {
		db = createTestDb();
		ownerId = generateId();
		db.insert(schema.user)
			.values({
				id: ownerId,
				name: "Paula Owner",
				email: "owner@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		secret = token("read_write");
	});

	function token(capability: "read" | "read_write") {
		return new PersonalAccessTokenService(db).create(ownerId, {
			name: capability,
			capability,
			scopeMode: "all_budgets",
			expiry: "never",
		}).secret;
	}

	async function call(
		method: string,
		path: string,
		body?: unknown,
		bearer = secret,
	) {
		const response = await handleApiV1Request(
			db,
			API_V1_ENDPOINTS,
			new Request(`http://localhost/api/v1${path}`, {
				method,
				headers: { authorization: `Bearer ${bearer}` },
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
		);
		return { status: response.status, body: await response.json() };
	}

	function createBudget(mode: BudgetMode = "forecast", currency = "USD") {
		return new BudgetService(db).create(ownerId, {
			name: mode,
			mode,
			currency,
		}).id;
	}

	function creditCard(budgetId: string) {
		return new AccountService(db).create(budgetId, {
			name: "Visa",
			type: "credit_card",
			openingBalance: -50000,
		}).id;
	}

	function revisionOf(budgetId: string): number {
		return (
			db
				.select({ revision: schema.budget.revision })
				.from(schema.budget)
				.where(eq(schema.budget.id, budgetId))
				.get()?.revision ?? -1
		);
	}

	function saveUp(budgetId: string, name: string) {
		return new GoalService(db).create(
			budgetId,
			{ name, targetAmount: 100000 },
			"owner",
		).id;
	}

	it("creates, updates and lists a Save Up Goal in native minor units", async () => {
		const budgetId = createBudget("forecast", "JPY");
		const before = revisionOf(budgetId);

		const created = await call("POST", `/budgets/${budgetId}/goals`, {
			name: "Japan Trip",
			target_amount: 300000,
			target_date: "2030-04-01",
			monthly_planned: 25000,
		});

		expect(created.status).toBe(201);
		expect(created.body.data).toMatchObject({
			kind: "save_up",
			name: "Japan Trip",
			target_amount: 300000,
			target_date: "2030-04-01",
			monthly_planned: 25000,
			expected_annual_growth_bps: null,
			is_completed: false,
			is_archived: false,
			allocations: [],
			projection: {
				allocated: 0,
				net_funded: 0,
				remaining_to_target: 300000,
			},
			currency: "JPY",
			minor_unit_exponent: 0,
		});
		const afterCreate = revisionOf(budgetId);
		expect(afterCreate).toBeGreaterThan(before);
		const { id } = created.body.data;

		const updated = await call("PATCH", `/budgets/${budgetId}/goals/${id}`, {
			target_date: null,
			monthly_planned: 30000,
		});

		expect(updated.status).toBe(200);
		expect(updated.body.data).toMatchObject({
			id,
			name: "Japan Trip",
			target_amount: 300000,
			target_date: null,
			monthly_planned: 30000,
		});
		expect(revisionOf(budgetId)).toBeGreaterThan(afterCreate);

		const listed = await call("GET", `/budgets/${budgetId}/goals`);
		expect(listed.status).toBe(200);
		expect(listed.body).toEqual({
			data: [updated.body.data],
			deleted_ids: [],
			revision: revisionOf(budgetId),
		});
	});

	it("creates and updates a Pay Down Goal with its liability terms", async () => {
		const budgetId = createBudget();
		const accountId = creditCard(budgetId);

		const created = await call("POST", `/budgets/${budgetId}/goals`, {
			kind: "pay_down",
			name: "Card",
			liabilities: [
				{
					account_id: accountId,
					apr_basis_points: 2400,
					minimum_payment: 2500,
				},
			],
		});

		expect(created.status).toBe(201);
		expect(created.body.data).toMatchObject({
			kind: "pay_down",
			name: "Card",
			monthly_planned: 2500,
			liabilities: [
				{
					account_id: accountId,
					account_name: "Visa",
					debt_balance: 50000,
					tracking_path: "pay_down_goal",
					apr_basis_points: 2400,
					minimum_payment: 2500,
					monthly_escrow_fees: 0,
					expense_category_id: null,
				},
			],
			projection: {
				combined_debt_balance: 50000,
				combined_minimum_payment: 2500,
			},
		});
		const path = `/budgets/${budgetId}/goals/${created.body.data.id}`;

		// A rename alone leaves the plan as it is.
		const renamed = await call("PATCH", path, { name: "Visa payoff" });
		expect(renamed.status).toBe(200);
		expect(renamed.body.data).toMatchObject({ monthly_planned: 2500 });

		const updated = await call("PATCH", path, {
			monthly_planned: 10000,
			liabilities: [{ account_id: accountId, minimum_payment: 3000 }],
		});
		expect(updated.status).toBe(200);
		expect(updated.body.data).toMatchObject({
			name: "Visa payoff",
			monthly_planned: 10000,
			liabilities: [{ apr_basis_points: 2400, minimum_payment: 3000 }],
		});

		const before = revisionOf(budgetId);
		const belowMinimum = await call("PATCH", path, { monthly_planned: 100 });
		expect(belowMinimum.status).toBe(422);
		const wrongKind = await call("PATCH", path, { target_amount: 1 });
		expect(wrongKind.status).toBe(400);
		const wrongCreate = await call("POST", `/budgets/${budgetId}/goals`, {
			kind: "pay_down",
			name: "Other",
			target_amount: 1,
			liabilities: [{ account_id: accountId }],
		});
		expect(wrongCreate.status).toBe(400);
		expect(revisionOf(budgetId)).toBe(before);
	});

	it("serves a Loan Account's own terms over the link's, without counting a term edit as a Goal change", async () => {
		const budgetId = createBudget();
		const accounts = new AccountService(db);
		const loan = accounts.create(budgetId, {
			name: "Mortgage",
			type: "loan_mortgage",
			openingBalance: -900_000,
			loanTerms: {
				aprBasisPoints: 600,
				minimumPayment: 40_000,
				monthlyEscrowFees: 5_000,
			},
		}).id;
		const path = `/budgets/${budgetId}/goals`;

		const created = await call("POST", path, {
			kind: "pay_down",
			name: "House",
			liabilities: [
				{ account_id: loan, apr_basis_points: 500, minimum_payment: 30_000 },
			],
		});

		expect(created.status).toBe(201);
		expect(created.body.data).toMatchObject({
			monthly_planned: 40_000,
			liabilities: [
				{
					account_type: "loan_mortgage",
					has_loan_profile: true,
					apr_basis_points: 600,
					minimum_payment: 40_000,
					monthly_escrow_fees: 5_000,
				},
			],
		});

		const cursor = revisionOf(budgetId);
		accounts.update(budgetId, loan, { loanTerms: { aprBasisPoints: 650 } });
		const delta = await call("GET", `${path}?since_revision=${cursor}`);
		expect(delta.body.data).toEqual([]);
		const full = await call("GET", path);
		expect(full.body.data[0].liabilities[0].apr_basis_points).toBe(650);
	});

	it("answers 422 on a Zero-Based Budget and leaves its revision unchanged", async () => {
		const budgetId = createBudget("zero_based");
		const accountId = creditCard(budgetId);
		const before = revisionOf(budgetId);
		const path = `/budgets/${budgetId}/goals`;

		const results = [
			await call("GET", path),
			await call("POST", path, { name: "Trip", target_amount: 1000 }),
			await call("POST", path, {
				kind: "pay_down",
				name: "Card",
				liabilities: [{ account_id: accountId }],
			}),
			await call("PATCH", `${path}/unknown`, { name: "Trip" }),
		];

		expect(results.map(({ status }) => status)).toEqual([422, 422, 422, 422]);
		expect(revisionOf(budgetId)).toBe(before);
		expect(db.select().from(schema.goal).all()).toEqual([]);
	});

	it("refuses a read-only token, an invalid body and an unknown Goal", async () => {
		const budgetId = createBudget();
		const path = `/budgets/${budgetId}/goals`;
		const readOnly = await call(
			"POST",
			path,
			{ name: "Trip", target_amount: 1000 },
			token("read"),
		);
		const fractional = await call("POST", path, {
			name: "Trip",
			target_amount: 10.5,
		});
		const unknown = await call("PATCH", `${path}/unknown`, { name: "Trip" });
		const nothing = await call("PATCH", `${path}/${saveUp(budgetId, "Car")}`, {
			unknown_key: 1,
		});

		expect(readOnly.status).toBe(403);
		expect(fractional.status).toBe(400);
		expect(fractional.body.error.message).toMatch(/target_amount/);
		expect(unknown.status).toBe(404);
		expect(nothing.status).toBe(400);
		// Only the Goal the test itself made.
		expect(db.select().from(schema.goal).all()).toHaveLength(1);
	});

	it("syncs Goal changes and deletions made outside the API", async () => {
		const budgetId = createBudget();
		const service = new GoalService(db);
		const account = new AccountService(db).create(budgetId, {
			name: "Savings",
			type: "savings",
			openingBalance: 40000,
		});
		const trip = saveUp(budgetId, "Trip");
		const car = saveUp(budgetId, "Car");
		const path = `/budgets/${budgetId}/goals`;
		const changedSince = async (revision: number) => {
			const { body } = await call("GET", `${path}?since_revision=${revision}`);
			return {
				ids: body.data.map(({ id }: { id: string }) => id),
				deleted: body.deleted_ids,
				revision: body.revision as number,
			};
		};
		let cursor = (await call("GET", path)).body.revision as number;
		expect(await changedSince(cursor)).toEqual({
			ids: [],
			deleted: [],
			revision: cursor,
		});

		service.update(budgetId, car, { isArchived: true }, "owner");
		let next = await changedSince(cursor);
		expect(next.ids).toEqual([car]);
		expect(next.revision).toBeGreaterThan(cursor);
		cursor = next.revision;

		service.setAllocation(
			budgetId,
			trip,
			account.id,
			{ allocationMode: "fixed_amount", allocatedAmount: 15000 },
			"owner",
		);
		next = await changedSince(cursor);
		expect(next.ids).toEqual([trip]);
		cursor = next.revision;

		service.reorder(budgetId, { goalIds: [car, trip] }, "owner");
		next = await changedSince(cursor);
		expect(next.ids).toEqual([car, trip]);
		cursor = next.revision;

		service.delete(budgetId, trip, "owner");
		next = await changedSince(cursor);
		expect(next.ids).toEqual([]);
		expect(next.deleted).toEqual([trip]);
		expect(next.revision).toBeGreaterThan(cursor);
	});
});
