import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { monthsReportPeriod } from "@/lib/contracts/report-period";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { MemberService } from "@/lib/services/member-service";
import { PersonalAccessTokenService } from "@/lib/services/personal-access-token-service";
import { ReportService } from "@/lib/services/report-service";
import { mockConfig } from "../test-config";
import { createTestDb } from "../test-utils";

type Handler = (context: {
	request: Request;
	params: Record<string, string>;
}) => Promise<unknown>;

function handlersOf(route: {
	options: { server?: { handlers?: unknown } };
}): Record<string, Handler> {
	const handlers = route.options.server?.handlers;
	if (!handlers || typeof handlers === "function") {
		throw new Error("Missing route handlers");
	}
	return handlers as Record<string, Handler>;
}

describe("/api/v1 reports", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let ownerId: string;
	let otherId: string;

	function addUser(name: string, email: string): string {
		const id = generateId();
		db.insert(schema.user)
			.values({
				id,
				name,
				email,
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		return id;
	}

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		ownerId = addUser("Token Owner", "owner@example.com");
		otherId = addUser("Other Person", "other@example.com");
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
		vi.doUnmock("@/server/config");
	});

	async function loadApi() {
		mockConfig();
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: { api: { getSession: vi.fn(async () => null) } },
		}));
		const route = await import("@/routes/api/v1/$");
		const handler = handlersOf(route.Route).GET;
		return async (secret: string, path: string): Promise<Response> => {
			const response = await handler({
				request: new Request(`http://localhost/api/v1${path}`, {
					headers: { authorization: `Bearer ${secret}` },
				}),
				params: {},
			});
			if (!(response instanceof Response)) throw new Error("Expected Response");
			return response;
		};
	}

	function createToken(
		input: { capability?: "read" | "read_write"; budgetIds?: string[] } = {},
	): string {
		return new PersonalAccessTokenService(db).create(ownerId, {
			name: "Companion",
			capability: input.capability ?? "read",
			scopeMode: input.budgetIds ? "selected_budgets" : "all_budgets",
			budgetIds: input.budgetIds,
			expiry: "never",
		}).secret;
	}

	/**
	 * A fixed Budget owned by the token owner:
	 *
	 * - Feb: opening balance +1,000,000 in Checking, -30,000 on the Visa card
	 * - Mar: paycheck +500,000, Rent -150,000, Groceries -20,000 then a +5,000 refund
	 * - Apr: paycheck +500,000, Rent -150,000
	 * - a 401k tracking account holding +99,900 from Mar, which only net worth counts
	 */
	function seedBudget(currency = "USD"): string {
		const budgetId = new BudgetService(db).create(ownerId, {
			name: "Seeded",
			currency,
		}).id;
		const now = new Date();
		const checkingId = generateId();
		const cardId = generateId();
		const trackingId = generateId();
		const groupId = generateId();
		const rentId = generateId();
		const groceriesId = generateId();

		db.insert(schema.financialAccount)
			.values(
				[
					["Checking", "checking", true, checkingId],
					["Visa", "credit_card", true, cardId],
					["401k", "other_asset", false, trackingId],
				].map(([name, type, onBudget, id]) => ({
					id: id as string,
					budgetId,
					name: name as string,
					type: type as "checking" | "credit_card" | "other_asset",
					onBudget: onBudget as boolean,
					createdAt: now,
					updatedAt: now,
				})),
			)
			.run();
		db.insert(schema.categoryGroup)
			.values({
				id: groupId,
				budgetId,
				name: "Bills",
				sortOrder: 0,
				createdAt: now,
				updatedAt: now,
			})
			.run();
		db.insert(schema.category)
			.values(
				[
					[rentId, "Rent", 0],
					[groceriesId, "Groceries", 1],
				].map(([id, name, sortOrder]) => ({
					id: id as string,
					groupId,
					name: name as string,
					sortOrder: sortOrder as number,
					createdAt: now,
					updatedAt: now,
				})),
			)
			.run();

		const line = (
			accountId: string,
			date: string,
			amount: number,
			categoryId: string | null = null,
			entryKind: "normal" | "opening" = "normal",
		) => ({
			id: generateId(),
			accountId,
			date,
			amount,
			categoryId,
			entryKind,
			createdAt: now,
			updatedAt: now,
		});
		db.insert(schema.transaction)
			.values([
				line(checkingId, "2026-02-01", 1_000_000, null, "opening"),
				line(cardId, "2026-02-10", -30_000, null, "opening"),
				line(checkingId, "2026-03-01", 500_000),
				line(checkingId, "2026-03-05", -150_000, rentId),
				line(checkingId, "2026-03-09", -20_000, groceriesId),
				line(checkingId, "2026-03-12", 5_000, groceriesId),
				line(checkingId, "2026-04-01", 500_000),
				line(checkingId, "2026-04-05", -150_000, rentId),
				line(trackingId, "2026-03-20", 99_900, rentId),
			])
			.run();
		return budgetId;
	}

	const march = "start_month=2026-03&end_month=2026-03";
	const marchToApril = "start_month=2026-03&end_month=2026-04";

	it("worked example: a read token gets the spending, income-expense and net-worth totals the in-app reports show, in integer minor units", async () => {
		const call = await loadApi();
		const budgetId = seedBudget();
		const token = createToken({ capability: "read" });

		const spending = await call(
			token,
			`/budgets/${budgetId}/reports/spending?${march}`,
		);
		expect(spending.status).toBe(200);
		expect(await spending.json()).toEqual({
			data: {
				currency: "USD",
				minor_unit_exponent: 2,
				start_month: "2026-03",
				end_month: "2026-03",
				total: 165_000,
				items: [
					{
						category_id: expect.any(String),
						category_name: "Rent",
						amount: 150_000,
					},
					{
						category_id: expect.any(String),
						category_name: "Groceries",
						amount: 15_000,
					},
				],
			},
		});

		const incomeExpense = await call(
			token,
			`/budgets/${budgetId}/reports/income-expense?${marchToApril}`,
		);
		expect(incomeExpense.status).toBe(200);
		expect(await incomeExpense.json()).toEqual({
			data: {
				currency: "USD",
				minor_unit_exponent: 2,
				start_month: "2026-03",
				end_month: "2026-04",
				rows: [
					{
						month: "2026-03",
						income: 500_000,
						expenses: 165_000,
						net: 335_000,
					},
					{
						month: "2026-04",
						income: 500_000,
						expenses: 150_000,
						net: 350_000,
					},
				],
			},
		});

		const netWorth = await call(
			token,
			`/budgets/${budgetId}/reports/net-worth?${marchToApril}`,
		);
		expect(netWorth.status).toBe(200);
		expect(await netWorth.json()).toEqual({
			data: {
				currency: "USD",
				minor_unit_exponent: 2,
				start_month: "2026-03",
				end_month: "2026-04",
				points: [
					{
						month: "2026-03",
						assets: 1_434_900,
						liabilities: 30_000,
						net_worth: 1_404_900,
					},
					{
						month: "2026-04",
						assets: 1_784_900,
						liabilities: 30_000,
						net_worth: 1_754_900,
					},
				],
			},
		});
	});

	it("reports the same numbers as the report service the in-app reports use", async () => {
		const call = await loadApi();
		const budgetId = seedBudget();
		const token = createToken();
		const service = new ReportService(db);
		const [start, end] = ["2026-02", "2026-04"];
		const query = `start_month=${start}&end_month=${end}`;

		const spending = service.getSpendingBreakdown(
			budgetId,
			monthsReportPeriod(start, end),
		);
		const { data: apiSpending } = (await (
			await call(token, `/budgets/${budgetId}/reports/spending?${query}`)
		).json()) as { data: { total: number; items: Array<{ amount: number }> } };
		expect(apiSpending.total).toBe(spending.total);
		expect(apiSpending.items.map(({ amount }) => amount)).toEqual(
			spending.items.map(({ amount }) => amount),
		);

		const incomeExpense = service.getIncomeExpense(
			budgetId,
			monthsReportPeriod(start, end),
		);
		const { data: apiRows } = (await (
			await call(token, `/budgets/${budgetId}/reports/income-expense?${query}`)
		).json()) as { data: { rows: unknown[] } };
		expect(apiRows.rows).toEqual(incomeExpense.rows);

		const netWorth = await service.getNetWorth(
			budgetId,
			monthsReportPeriod(start, end),
		);
		const { data: apiPoints } = (await (
			await call(token, `/budgets/${budgetId}/reports/net-worth?${query}`)
		).json()) as {
			data: { points: Array<{ month: string; net_worth: number }> };
		};
		expect(apiPoints.points.map((p) => [p.month, p.net_worth])).toEqual(
			netWorth.points.map((p) => [p.month, p.netWorth]),
		);
	});

	it("counts Account Balance Snapshots in net worth, with a month-end point for every month asked for", async () => {
		const call = await loadApi();
		const budgetId = seedBudget();
		const tracking = db
			.select()
			.from(schema.financialAccount)
			.all()
			.find(({ name }) => name === "401k");
		db.insert(schema.accountBalanceSnapshot)
			.values({
				id: generateId(),
				accountId: tracking?.id ?? "",
				date: "2026-03-31",
				balance: 150_000,
			})
			.run();

		const response = await call(
			createToken(),
			`/budgets/${budgetId}/reports/net-worth?start_month=2026-03&end_month=2030-12`,
		);
		const { data } = (await response.json()) as {
			data: { points: Array<{ month: string }> };
		};
		// The current month and later ones have month-ends too, not a Today point.
		expect(data.points).toHaveLength(58);
		expect(data.points[0]).toEqual({
			month: "2026-03",
			assets: 1_485_000,
			liabilities: 30_000,
			net_worth: 1_455_000,
		});
		expect(data.points.at(-1)).toEqual({
			month: "2030-12",
			assets: 1_835_000,
			liabilities: 30_000,
			net_worth: 1_805_000,
		});
	});

	it("labels amounts with the Budget's currency and minor-unit exponent without rescaling them", async () => {
		const call = await loadApi();
		const budgetId = seedBudget("JPY");
		const token = createToken();

		const { data } = (await (
			await call(token, `/budgets/${budgetId}/reports/spending?${march}`)
		).json()) as { data: Record<string, unknown> };
		expect(data).toMatchObject({
			currency: "JPY",
			minor_unit_exponent: 0,
			total: 165_000,
		});
	});

	it("answers 404 for a Budget outside the token's scope or one the owner isn't a member of", async () => {
		const call = await loadApi();
		const inScope = seedBudget();
		const outOfScope = seedBudget();
		const foreign = new BudgetService(db).create(otherId, { name: "Theirs" });
		const token = createToken({ budgetIds: [inScope] });
		const allBudgets = createToken();

		for (const report of ["spending", "income-expense", "net-worth"]) {
			expect(
				(await call(token, `/budgets/${inScope}/reports/${report}?${march}`))
					.status,
			).toBe(200);
			for (const id of [outOfScope, foreign.id, "missing"]) {
				const target = id === outOfScope ? token : allBudgets;
				const response = await call(
					target,
					`/budgets/${id}/reports/${report}?${march}`,
				);
				expect(response.status).toBe(404);
				expect(await response.json()).toEqual({
					error: { code: "not_found", message: "Budget not found" },
				});
			}
		}
	});

	it("lets a Viewer's read token call every report", async () => {
		const call = await loadApi();
		const created = new BudgetService(db).create(otherId, { name: "Shared" });
		new MemberService(db).addByEmail(created.id, {
			email: "owner@example.com",
			role: "viewer",
		});
		const token = createToken();
		for (const report of ["spending", "income-expense", "net-worth"]) {
			expect(
				(await call(token, `/budgets/${created.id}/reports/${report}?${march}`))
					.status,
			).toBe(200);
		}
	});

	it("refuses a missing, malformed or reversed month range with 400 invalid_request", async () => {
		const call = await loadApi();
		const budgetId = seedBudget();
		const token = createToken();
		const queries = [
			"",
			"start_month=2026-03",
			"start_month=2026-13&end_month=2026-13",
			"start_month=2026-03&end_month=soon",
			"start_month=2026-05&end_month=2026-03",
			"start_month=0000-01&end_month=0000-02",
		];
		for (const report of ["spending", "income-expense", "net-worth"]) {
			for (const query of queries) {
				const response = await call(
					token,
					`/budgets/${budgetId}/reports/${report}?${query}`,
				);
				expect(response.status, `${report}?${query}`).toBe(400);
				expect(await response.json()).toMatchObject({
					error: { code: "invalid_request" },
				});
			}
		}
	});

	it("accepts a 60-month range and refuses 61 months, naming end_month", async () => {
		const call = await loadApi();
		const budgetId = seedBudget();
		const token = createToken();
		for (const report of ["spending", "income-expense", "net-worth"]) {
			const base = `/budgets/${budgetId}/reports/${report}`;
			expect(
				(await call(token, `${base}?start_month=2020-01&end_month=2024-12`))
					.status,
			).toBe(200);
			const response = await call(
				token,
				`${base}?start_month=2020-01&end_month=2025-01`,
			);
			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({
				error: {
					code: "invalid_request",
					message:
						"query.end_month: range must cover at most 60 months, counting start_month and end_month",
				},
			});
		}
	});

	it("names the public end_month field when the range is reversed", async () => {
		const call = await loadApi();
		const budgetId = seedBudget();
		const token = createToken();
		for (const report of ["spending", "income-expense", "net-worth"]) {
			const response = await call(
				token,
				`/budgets/${budgetId}/reports/${report}?start_month=2026-05&end_month=2026-03`,
			);
			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({
				error: {
					code: "invalid_request",
					message: "query.end_month: must not be before start_month",
				},
			});
		}
	});
});
