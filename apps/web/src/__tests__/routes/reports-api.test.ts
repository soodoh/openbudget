import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { CashFlowReport } from "@/lib/contracts/cash-flow";
import type { IncomeExpenseReport } from "@/lib/contracts/planning";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { createTestDb } from "../test-utils";

type Handler = (args: {
	request: Request;
	params: Record<string, string>;
}) => Promise<unknown>;

const REPORTS = [
	"spending-breakdown",
	"spending-trends",
	"income-expense",
	"cash-flow",
	"net-worth",
] as const;
/** Every endpoint that reads a period and filters. */
const ENDPOINTS = [...REPORTS, "drill-down"] as const;

describe("in-app report routes", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let budgetId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		userId = generateId();
		const now = new Date();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Viewer",
				email: "viewer@example.com",
				emailVerified: false,
				createdAt: now,
				updatedAt: now,
			})
			.run();
		budgetId = new BudgetService(db).create(userId, {
			name: "Household",
			mode: "forecast",
		}).id;
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
	});

	async function loadHandler(
		report: (typeof ENDPOINTS)[number],
	): Promise<Handler> {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: {
				api: { getSession: vi.fn(async () => ({ user: { id: userId } })) },
			},
		}));
		const route = await import(
			`@/routes/api/budgets/$budgetId/reports/${report}`
		);
		const handlers = route.Route.options.server?.handlers as Record<
			string,
			Handler
		>;
		return handlers.GET;
	}

	async function get(
		handler: Handler,
		query: string,
		id = budgetId,
	): Promise<Response> {
		const response = await handler({
			request: new Request(
				`http://localhost/api/budgets/${id}/reports/x?${query}&target={}`,
			),
			params: { budgetId: id },
		});
		if (!(response instanceof Response)) throw new Error("Expected Response");
		return response;
	}

	it.each(ENDPOINTS)(
		"%s answers a preset or explicit dates with the resolved dates",
		async (report) => {
			const handler = await loadHandler(report);
			const lastYear = new Date().getUTCFullYear() - 1;

			const preset = await get(handler, "preset=last_year");
			expect(preset.status).toBe(200);
			expect(await preset.json()).toMatchObject({
				startDate: `${lastYear}-01-01`,
				endDate: `${lastYear}-12-31`,
			});

			const dates = await get(
				handler,
				"startDate=2020-01-15&endDate=2024-12-20",
			);
			expect(dates.status).toBe(200);
			expect(await dates.json()).toMatchObject({
				startDate: "2020-01-15",
				endDate: "2024-12-20",
			});
		},
	);

	it.each(ENDPOINTS)(
		"%s answers 400 for invalid, reversed and over-cap ranges",
		async (report) => {
			const handler = await loadHandler(report);
			for (const [query, message] of [
				["preset=next_month", "Unknown date preset"],
				["", "valid start and end date"],
				["startDate=2026-02-30&endDate=2026-03-01", "valid start and end date"],
				["startDate=2026-05-02&endDate=2026-05-01", "on or before"],
				["startDate=2020-01-31&endDate=2025-01-01", "60 months"],
			]) {
				const response = await get(handler, query);
				expect(response.status, query).toBe(400);
				expect(await response.json()).toEqual({
					error: expect.stringContaining(message),
				});
			}
		},
	);

	it.each(ENDPOINTS)(
		"%s lets a Viewer filter, and refuses malformed filters and other Budgets' IDs",
		async (report) => {
			const budgets = new BudgetService(db);
			const ownerId = generateId();
			db.insert(schema.user)
				.values({ id: ownerId, name: "Owner", email: "owner@example.com" })
				.run();
			const sharedId = budgets.create(ownerId, { name: "Shared" }).id;
			db.insert(schema.budgetMember)
				.values({
					id: generateId(),
					budgetId: sharedId,
					userId,
					role: "viewer",
				})
				.run();
			db.insert(schema.financialAccount)
				.values(
					[
						["shared-checking", sharedId],
						["own-checking", budgetId],
					].map(([id, accountBudgetId]) => ({
						id,
						budgetId: accountBudgetId,
						name: id,
						type: "checking" as const,
					})),
				)
				.run();
			const handler = await loadHandler(report);
			const request = (filters: string) =>
				get(
					handler,
					`${new URLSearchParams({ preset: "last_year", filters })}`,
					sharedId,
				);

			const filtered = await request(
				'{"include":{"accountFamilies":["cash"],"categoryIds":[null],"attributedUserIds":[null]},"exclude":{"accountIds":["shared-checking"],"payeeIds":[null]},"tagMatch":"all"}',
			);
			expect(filtered.status).toBe(200);
			// Attribution slices results; it never limits which member can ask.
			const others = await request(
				JSON.stringify({ include: { attributedUserIds: [ownerId] } }),
			);
			expect(others.status).toBe(200);

			for (const malformed of [
				"",
				"{",
				"null",
				'{"include":{"accountFamilies":["wallets"]}}',
				'{"include":{"payees":["x"]}}',
				'{"include":{"tagIds":[null]}}',
				'{"tagMatch":"exclude"}',
			]) {
				const response = await request(malformed);
				expect(response.status, malformed).toBe(400);
				expect(await response.json()).toEqual({
					error: "Invalid report filters",
				});
			}

			const foreign = await request(
				'{"exclude":{"accountIds":["own-checking"]}}',
			);
			expect(foreign.status).toBe(404);
			expect(await foreign.json()).toEqual({ error: "Account not found" });
		},
	);

	it.each(ENDPOINTS)(
		"%s takes a Flex Bucket filter in Forecast Mode, and answers 422 in Zero-Based Mode",
		async (report) => {
			const zeroBasedId = new BudgetService(db).create(userId, {
				name: "Envelopes",
			}).id;
			const handler = await loadHandler(report);
			const query = `${new URLSearchParams({
				preset: "last_year",
				filters: '{"include":{"flexBuckets":["fixed"]}}',
				// Only the drill-down reads it.
				target: "{}",
			})}`;

			expect((await get(handler, query)).status).toBe(200);
			const refused = await get(handler, query, zeroBasedId);
			expect(refused.status).toBe(422);
			expect(await refused.json()).toEqual({
				error: "The Flex Bucket filter is only available in Forecast Mode",
			});
		},
	);

	it.each(REPORTS)(
		"%s compares with the period asked for, and refuses an unknown one",
		async (report) => {
			const handler = await loadHandler(report);
			const comparisonFor = async (query: string) =>
				(await (await get(handler, `preset=last_month${query}`)).json())
					.comparison;

			expect(await comparisonFor("")).toBeUndefined();
			expect(await comparisonFor("&comparison=last_year")).toEqual({
				status: "no_earlier_data",
			});

			const unknown = await get(
				handler,
				"preset=last_month&comparison=last_week",
			);
			expect(unknown.status).toBe(400);
			expect(await unknown.json()).toEqual({ error: "Unknown comparison" });
		},
	);

	it("income-expense reads the income grouping, and refuses an unknown one", async () => {
		db.insert(schema.financialAccount)
			.values({ id: "checking", budgetId, name: "Checking", type: "checking" })
			.run();
		db.insert(schema.transaction)
			.values({
				id: "pay",
				accountId: "checking",
				date: "2026-03-01",
				amount: 5_000,
			})
			.run();
		const handler = await loadHandler("income-expense");
		const march = "startDate=2026-03-01&endDate=2026-03-31";
		const sources = async (query: string) => {
			const response = await get(handler, query);
			const { incomeRows } = (await response.json()) as IncomeExpenseReport;
			return incomeRows.map(({ source }) => source);
		};

		expect(await sources(march)).toEqual(["category"]);
		expect(await sources(`${march}&grouping=payee`)).toEqual(["payee"]);
		const refused = await get(handler, `${march}&grouping=account`);
		expect(refused.status).toBe(400);
		expect(await refused.json()).toEqual({ error: "Invalid report grouping" });
	});

	it("cash-flow reads the expense grouping, and refuses an unknown one", async () => {
		db.insert(schema.financialAccount)
			.values({ id: "checking", budgetId, name: "Checking", type: "checking" })
			.run();
		db.insert(schema.categoryGroup)
			.values({ id: "food", budgetId, name: "Food" })
			.run();
		db.insert(schema.category)
			.values({ id: "dining", groupId: "food", name: "Dining" })
			.run();
		db.insert(schema.transaction)
			.values({
				id: "dinner",
				accountId: "checking",
				date: "2026-03-01",
				amount: -5_000,
				categoryId: "dining",
			})
			.run();
		const handler = await loadHandler("cash-flow");
		const march = "startDate=2026-03-01&endDate=2026-03-31";
		const expenses = async (query: string) => {
			const response = await get(handler, query);
			const { nodes } = (await response.json()) as CashFlowReport;
			return nodes.filter(({ column }) => column === 2);
		};

		expect(await expenses(march)).toMatchObject([
			{ kind: "group", label: "Food", amount: 5_000 },
		]);
		expect(await expenses(`${march}&grouping=category`)).toMatchObject([
			{ kind: "category", label: "Dining", amount: 5_000 },
		]);
		const byBucket = await get(handler, `${march}&grouping=flex_bucket`);
		expect(((await byBucket.json()) as CashFlowReport).nodes).toMatchObject([
			{ kind: "deficit" },
			{ kind: "pool" },
			{ kind: "bucket", label: "Flex", column: 2 },
			{ kind: "group", label: "Food", column: 3 },
		]);
		const refused = await get(handler, `${march}&grouping=payee`);
		expect(refused.status).toBe(400);
		expect(await refused.json()).toEqual({ error: "Invalid report grouping" });
	});

	it.each([
		[
			"grouping=flex_bucket",
			"Flex Bucket grouping is only available in Forecast Mode",
		],
		[
			`filters=${encodeURIComponent('{"includeSpendFromGoal":true}')}`,
			"The Goal filter and Include Spend from Goal are only available in Forecast Mode",
		],
	])("cash-flow answers 422 to %s in Zero-Based Mode", async (query, error) => {
		db.update(schema.budget).set({ mode: "zero_based" }).run();
		const response = await get(
			await loadHandler("cash-flow"),
			`startDate=2026-03-01&endDate=2026-03-31&${query}`,
		);
		expect(response.status).toBe(422);
		expect(await response.json()).toEqual({ error });
	});

	it("drill-down reads its target, search and cursor, and refuses malformed ones", async () => {
		db.insert(schema.financialAccount)
			.values({ id: "checking", budgetId, name: "Checking", type: "checking" })
			.run();
		db.insert(schema.transaction)
			.values(
				[
					["rent", "2026-03-01", -90_000],
					["books", "2026-03-02", -2_000],
					["april", "2026-04-02", -500],
				].map(([memo, date, amount]) => ({
					id: String(memo),
					accountId: "checking",
					memo: String(memo),
					date: String(date),
					amount: Number(amount),
				})),
			)
			.run();
		const handler = await loadHandler("drill-down");
		const request = async (params: Record<string, string>) => {
			const response = await handler({
				request: new Request(
					`http://localhost/x?${new URLSearchParams({
						startDate: "2026-03-01",
						endDate: "2026-04-30",
						...params,
					})}`,
				),
				params: { budgetId },
			});
			if (!(response instanceof Response)) throw new Error("Expected Response");
			return response;
		};
		const target = '{"role":"expense","month":"2026-03"}';

		const found = await request({ target, search: "book" });
		expect(found.status).toBe(200);
		expect(await found.json()).toMatchObject({
			total: 92_000,
			count: 2,
			matchCount: 1,
			rows: [{ transactionId: "books", amount: -2_000 }],
		});

		const noTarget: Record<string, string> = {};
		for (const malformed of [
			noTarget,
			{ target: "{" },
			{ target: '{"role":"savings"}' },
			{ target: '{"month":"2026-13"}' },
			{ target: '{"payee":"x"}' },
		]) {
			const response = await request(malformed);
			expect(response.status, JSON.stringify(malformed)).toBe(400);
			expect(await response.json()).toEqual({
				error: "Invalid drill-down target",
			});
		}
		const badCursor = await request({ target, cursor: "x" });
		expect(badCursor.status).toBe(400);
	});
});
