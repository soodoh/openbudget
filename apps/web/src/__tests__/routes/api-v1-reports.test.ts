import { eq, ne } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { CashFlowReport } from "@/lib/contracts/cash-flow";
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

type ApiBand = { id: string; amount: number };
interface ApiCashFlow {
	start_date: string;
	end_date: string;
	total_income: number;
	total_expenses: number;
	deficit: number;
	surplus: number;
	total_flow: number;
	savings_rate: number | null;
	nodes: ApiBand[];
	links: ApiBand[];
	groups: Array<{ categories: ApiBand[] }>;
	positive_inflow_categories: unknown[];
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

	/** `sessionUserId` signs a user in, for the in-app routes; v1 ignores it. */
	async function loadApi(sessionUserId?: string) {
		mockConfig();
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: {
				api: {
					getSession: vi.fn(async () =>
						sessionUserId ? { user: { id: sessionUserId } } : null,
					),
				},
			},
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
	const marchDays = "start_date=2026-03-01&end_date=2026-03-31";
	const marchToApril = "start_month=2026-03&end_month=2026-04";
	const everyReport = [
		`spending?${march}`,
		`income-expense?${march}`,
		`net-worth?${march}`,
		`cash-flow?${marchDays}`,
	];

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

		for (const path of everyReport) {
			expect(
				(await call(token, `/budgets/${inScope}/reports/${path}`)).status,
			).toBe(200);
			for (const id of [outOfScope, foreign.id, "missing"]) {
				const target = id === outOfScope ? token : allBudgets;
				const response = await call(target, `/budgets/${id}/reports/${path}`);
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
		for (const path of everyReport) {
			expect(
				(await call(token, `/budgets/${created.id}/reports/${path}`)).status,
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

	it("worked example: cash flow answers a read token with the flows and totals of the period, in integer minor units", async () => {
		const call = await loadApi();
		const budgetId = seedBudget();
		const token = createToken({ capability: "read" });

		const response = await call(
			token,
			`/budgets/${budgetId}/reports/cash-flow?${marchDays}`,
		);
		expect(response.status).toBe(200);
		const { data } = (await response.json()) as {
			data: Record<string, unknown>;
		};
		expect(data).toMatchObject({
			currency: "USD",
			minor_unit_exponent: 2,
			start_date: "2026-03-01",
			end_date: "2026-03-31",
			total_income: 500_000,
			total_expenses: 165_000,
			deficit: 0,
			surplus: 335_000,
			total_flow: 500_000,
			savings_rate: 0.67,
			spend_from_goal_hidden: false,
			positive_inflow_categories: [],
			excluded_counts: {
				transfers: 0,
				credit_card_payments: 0,
				pending: 0,
				hidden: 0,
				spend_from_goal: 0,
				spend_from_goal_amount: 0,
			},
		});
		expect(data.nodes).toMatchObject([
			{ id: "income:no-payee", kind: "income", column: 0, amount: 500_000 },
			{ id: "pool", kind: "pool", column: 1, amount: 500_000 },
			{ label: "Bills", kind: "group", column: 2, amount: 165_000 },
			{ kind: "savings", column: 2, amount: 335_000, percent_of_flow: 67 },
		]);
		expect(data.links).toMatchObject([
			{ source_id: "income:no-payee", target_id: "pool", amount: 500_000 },
			{ source_id: "pool", amount: 165_000, transaction_count: 3 },
			{ source_id: "pool", target_id: "savings", amount: 335_000 },
		]);
		expect(data.groups).toMatchObject([
			{
				group: { label: "Bills", amount: 165_000 },
				categories: [
					{ label: "Rent", amount: 150_000 },
					{ label: "Groceries", amount: 15_000 },
				],
			},
		]);
	});

	it.each([
		["no filters", {}],
		["a grouping", { grouping: "group_to_category" }],
		[
			"filters, over a preset",
			{ period: { preset: "all_time" }, filters: true },
		],
	] as const)(
		"cash flow matches the in-app report with %s",
		async (_name, options: {
			grouping?: string;
			period?: { preset: string };
			filters?: boolean;
		}) => {
			const call = await loadApi(ownerId);
			const budgetId = seedBudget();
			const rentId = db
				.select()
				.from(schema.category)
				.all()
				.find(({ name }) => name === "Rent")?.id;
			const appQuery = new URLSearchParams(
				options.period ?? { startDate: "2026-03-01", endDate: "2026-04-30" },
			);
			const apiQuery = new URLSearchParams(
				options.period ?? {
					start_date: "2026-03-01",
					end_date: "2026-04-30",
				},
			);
			if (options.grouping) {
				appQuery.set("grouping", options.grouping);
				apiQuery.set("grouping", options.grouping);
			}
			if (options.filters) {
				appQuery.set(
					"filters",
					JSON.stringify({ exclude: { categoryIds: [rentId] } }),
				);
				apiQuery.set(
					"filters",
					JSON.stringify({ exclude: { category_ids: [rentId] } }),
				);
			}

			const route = await import(
				"@/routes/api/budgets/$budgetId/reports/cash-flow"
			);
			const appResponse = await handlersOf(route.Route).GET({
				request: new Request(`http://localhost/cash-flow?${appQuery}`),
				params: { budgetId },
			});
			if (!(appResponse instanceof Response)) {
				throw new Error("Expected Response");
			}
			const app = (await appResponse.json()) as CashFlowReport;
			const { data } = (await (
				await call(
					createToken(),
					`/budgets/${budgetId}/reports/cash-flow?${apiQuery}`,
				)
			).json()) as { data: ApiCashFlow };

			expect(app.nodes.length).toBeGreaterThan(2);
			expect([
				data.start_date,
				data.end_date,
				data.total_income,
				data.total_expenses,
				data.deficit,
				data.surplus,
				data.total_flow,
				data.savings_rate,
			]).toEqual([
				app.startDate,
				app.endDate,
				app.totalIncome,
				app.totalExpenses,
				app.deficit,
				app.surplus,
				app.totalFlow,
				app.savingsRate,
			]);
			const bands = (nodes: Array<{ id: string; amount: number }>) =>
				nodes.map(({ id, amount }) => [id, amount]);
			expect(bands(data.nodes)).toEqual(bands(app.nodes));
			expect(bands(data.links)).toEqual(bands(app.links));
			expect(data.groups.map((g) => bands(g.categories))).toEqual(
				app.groups.map((g) => bands(g.categories)),
			);
		},
	);

	it("cash flow lists refunded-past-spending Categories apart, filtered like the bands", async () => {
		const call = await loadApi();
		const budgetId = seedBudget();
		const filters = JSON.stringify({ include: { category_ids: [null] } });
		const token = createToken();
		const refunded = "start_date=2026-03-12&end_date=2026-03-12";

		const all = (await (
			await call(token, `/budgets/${budgetId}/reports/cash-flow?${refunded}`)
		).json()) as { data: ApiCashFlow };
		expect(all.data.positive_inflow_categories).toEqual([
			{
				category_id: expect.any(String),
				category_name: "Groceries",
				group_name: "Bills",
				amount: 5_000,
				transaction_count: 1,
			},
		]);

		const uncategorized = (await (
			await call(
				token,
				`/budgets/${budgetId}/reports/cash-flow?${refunded}&${new URLSearchParams({ filters })}`,
			)
		).json()) as { data: ApiCashFlow };
		expect(uncategorized.data.positive_inflow_categories).toEqual([]);
	});

	it("cash flow refuses a bad period, grouping or filters with 400, naming the field", async () => {
		const call = await loadApi();
		const budgetId = seedBudget();
		const token = createToken();
		const filters = (value: string) =>
			`${marchDays}&${new URLSearchParams({ filters: value })}`;
		const cases = [
			["", "query.start_date: send preset, or both start_date and end_date"],
			[
				"start_date=2026-03-01",
				"query.end_date: send preset, or both start_date and end_date",
			],
			[
				`preset=ytd&${marchDays}`,
				"query.preset: send preset, or start_date and end_date, not both",
			],
			["preset=next_month", "query.preset: "],
			[
				"start_date=2026-02-30&end_date=2026-03-01",
				"query.start_date: expected YYYY-MM-DD",
			],
			[
				"start_date=2026-05-02&end_date=2026-05-01",
				"query.end_date: must not be before start_date",
			],
			[
				"start_date=2020-01-31&end_date=2025-01-01",
				"query.end_date: range must cover at most 60 months, counting partial months",
			],
			[`${marchDays}&grouping=payee`, "query.grouping: "],
			[filters("{"), "query.filters: invalid JSON"],
			[filters('{"include":{"categoryIds":[]}}'), "query.filters.include: "],
		];
		for (const [query, message] of cases) {
			const response = await call(
				token,
				`/budgets/${budgetId}/reports/cash-flow?${query}`,
			);
			expect(response.status, query).toBe(400);
			expect(await response.json()).toEqual({
				error: {
					code: "invalid_request",
					message: expect.stringContaining(message),
				},
			});
		}
	});

	it("cash flow refuses another Budget's IDs with 404 and Forecast Mode options with 422", async () => {
		const call = await loadApi();
		const budgetId = seedBudget();
		seedBudget();
		const token = createToken();
		const foreignCategory = db
			.select({ id: schema.category.id })
			.from(schema.category)
			.innerJoin(
				schema.categoryGroup,
				eq(schema.category.groupId, schema.categoryGroup.id),
			)
			.where(ne(schema.categoryGroup.budgetId, budgetId))
			.get();
		const get = (params: Record<string, string>) =>
			call(
				token,
				`/budgets/${budgetId}/reports/cash-flow?${marchDays}&${new URLSearchParams(params)}`,
			);

		const foreign = await get({
			filters: JSON.stringify({
				include: { category_ids: [foreignCategory?.id] },
			}),
		});
		expect(foreign.status).toBe(404);
		expect(await foreign.json()).toEqual({
			error: { code: "not_found", message: "Category not found" },
		});

		for (const params of [
			{ grouping: "flex_bucket" },
			{ filters: JSON.stringify({ include_spend_from_goal: true }) },
		] as Array<Record<string, string>>) {
			const response = await get(params);
			expect(response.status).toBe(422);
			expect(await response.json()).toMatchObject({
				error: { code: "unprocessable_entity" },
			});
		}
	});
});
