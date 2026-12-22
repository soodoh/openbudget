import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode } from "@/lib/contracts/common";
import type { IncomeExpenseReport } from "@/lib/contracts/planning";
import {
	type ReportFiltersInput,
	reportFiltersInput,
	setReportFiltersParam,
} from "@/lib/contracts/report-filters";
import {
	type ReportPeriod,
	reportPeriodParams,
} from "@/lib/contracts/report-period";
import type { SavedReport } from "@/lib/contracts/saved-reports";
import { BudgetService } from "@/lib/services/budget-service";
import { createTestDb } from "../test-utils";

let db: ReturnType<typeof createTestDb>;
let activeUserId: string;

beforeEach(() => {
	vi.resetModules();
	db = createTestDb();
	activeUserId = "editor";
	db.insert(schema.user)
		.values(
			["owner", "editor", "viewer", "outsider"].map((id) => ({
				id,
				name: id,
				email: `${id}@example.com`,
			})),
		)
		.run();
	vi.doMock("@/db", () => ({ db }));
	vi.doMock("@/lib/auth", () => ({
		auth: { api: { getSession: async () => ({ user: { id: activeUserId } }) } },
	}));
});

afterEach(() => {
	vi.doUnmock("@/db");
	vi.doUnmock("@/lib/auth");
	vi.useRealTimers();
});

/** A Budget all three members share, whose IDs start with `prefix`. */
function setupBudget(mode: BudgetMode, prefix = "") {
	const { id: budgetId } = new BudgetService(db).create("owner", {
		name: "Household",
		mode,
		timezone: "America/Los_Angeles",
	});
	db.insert(schema.budgetMember)
		.values(
			(["editor", "viewer"] as const).map((role) => ({
				id: `${prefix}${role}`,
				budgetId,
				userId: role,
				role,
			})),
		)
		.run();
	const ids = {
		checking: `${prefix}checking`,
		food: `${prefix}food`,
		groceries: `${prefix}groceries`,
		rent: `${prefix}rent`,
		storeA: `${prefix}store-a`,
		storeB: `${prefix}store-b`,
		vacation: `${prefix}vacation`,
	};
	db.insert(schema.financialAccount)
		.values({ id: ids.checking, budgetId, name: "Checking", type: "checking" })
		.run();
	db.insert(schema.categoryGroup)
		.values([
			{ id: ids.food, budgetId, name: "Food" },
			{ id: `${prefix}home`, budgetId, name: "Home" },
		])
		.run();
	db.insert(schema.category)
		.values([
			{ id: ids.groceries, groupId: ids.food, name: "Groceries" },
			{ id: ids.rent, groupId: `${prefix}home`, name: "Rent" },
		])
		.run();
	db.insert(schema.payee)
		.values([
			{ id: ids.storeA, budgetId, name: "Store A" },
			{ id: ids.storeB, budgetId, name: "Store B" },
		])
		.run();
	db.insert(schema.tag)
		.values({ id: ids.vacation, budgetId, name: "Vacation" })
		.run();
	return { budgetId, ids };
}

async function respond(
	route: { Route: { options: { server?: { handlers?: unknown } } } },
	method: string,
	request: Request,
	budgetId: string,
): Promise<Response> {
	const handlers = route.Route.options.server?.handlers as Record<
		string,
		(context: unknown) => Promise<Response>
	>;
	try {
		return await handlers[method]({ request, params: { budgetId } });
	} catch (thrown) {
		if (thrown instanceof Response) return thrown;
		throw thrown;
	}
}

async function post(budgetId: string, body: unknown) {
	return respond(
		await import("@/routes/api/budgets/$budgetId/saved-reports/index"),
		"POST",
		new Request("http://localhost/saved-reports", {
			method: "POST",
			body: JSON.stringify(body),
		}),
		budgetId,
	);
}

async function get(budgetId: string) {
	return respond(
		await import("@/routes/api/budgets/$budgetId/saved-reports/index"),
		"GET",
		new Request("http://localhost/saved-reports"),
		budgetId,
	);
}

async function list(budgetId: string): Promise<SavedReport[]> {
	const response = await get(budgetId);
	expect(response.status).toBe(200);
	return response.json();
}

/** The Income vs. Expense report a member sees with this setup. */
async function incomeExpense(
	budgetId: string,
	{ period, filters }: Pick<SavedReport, "period" | "filters">,
): Promise<IncomeExpenseReport> {
	const params = reportPeriodParams(period);
	setReportFiltersParam(params, filters);
	const response = await respond(
		await import("@/routes/api/budgets/$budgetId/reports/income-expense"),
		"GET",
		new Request(`http://localhost/reports/income-expense?${params}`),
		budgetId,
	);
	expect(response.status).toBe(200);
	return response.json();
}

const THIS_MONTH: ReportPeriod = { kind: "relative", preset: "this_month" };
const setup = (overrides: Record<string, unknown> = {}) => ({
	name: "Food",
	reportType: "spending_breakdown",
	groupingMode: null,
	period: THIS_MONTH,
	filters: {},
	...overrides,
});

it("worked example: a relative report moves with today, a fixed one keeps its dates, and exploring leaves both as saved", async () => {
	vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-15T19:00:00Z") });
	const { budgetId, ids } = setupBudget("zero_based");
	const spend = (
		date: string,
		amount: number,
		payeeId: string,
		categoryId = ids.groceries,
	) => ({
		id: `${date}-${payeeId}-${categoryId}`,
		accountId: ids.checking,
		date,
		amount: -amount,
		payeeId,
		categoryId,
	});
	db.insert(schema.transaction)
		.values([
			spend("2026-01-09", 1, ids.storeA),
			spend("2026-01-10", 2_000, ids.storeA),
			spend("2026-02-20", 3_000, ids.storeA),
			spend("2026-02-20", 500, ids.storeB),
			spend("2026-02-21", 1, ids.storeA),
			spend("2026-03-31", 1, ids.storeA),
			spend("2026-04-01", 10_000, ids.storeA),
			spend("2026-05-15", 700, ids.storeB),
			spend("2026-06-02", 4_000, ids.storeA),
			spend("2026-06-02", 90_000, ids.storeA, ids.rent),
		])
		.run();
	const filters = {
		include: { categoryGroupIds: [ids.food] },
		exclude: { payeeIds: [ids.storeB] },
	};
	const saved = {
		reportType: "income_expense",
		groupingMode: "payee",
		filters,
	};
	const recent = await post(
		budgetId,
		setup({
			...saved,
			name: "Recent food",
			period: { kind: "relative", preset: "last_3_months" },
		}),
	);
	expect(recent.status).toBe(201);
	const winter = await post(
		budgetId,
		setup({
			...saved,
			name: "Winter food",
			period: {
				kind: "fixed",
				startDate: "2026-01-10",
				endDate: "2026-02-20",
			},
		}),
	);
	expect(winter.status).toBe(201);

	vi.setSystemTime(new Date("2026-06-02T19:00:00Z"));
	activeUserId = "viewer";
	const reports = await list(budgetId);
	expect(reports.map(({ name }) => name)).toEqual([
		"Recent food",
		"Winter food",
	]);
	const [first, second] = reports;
	expect(await incomeExpense(budgetId, first)).toMatchObject({
		startDate: "2026-04-01",
		endDate: "2026-06-30",
		total: { expenses: 14_000 },
	});
	expect(await incomeExpense(budgetId, second)).toMatchObject({
		startDate: "2026-01-10",
		endDate: "2026-02-20",
		total: { expenses: 5_000 },
	});

	const explored = reportFiltersInput.parse({ include: filters.include });
	expect(
		await incomeExpense(budgetId, { ...first, filters: explored }),
	).toMatchObject({ total: { expenses: 14_700 } });
	expect((await post(budgetId, { ...setup(), filters: explored })).status).toBe(
		403,
	);

	activeUserId = "editor";
	expect(await list(budgetId)).toEqual(reports);
	expect(reports[0].filters.exclude.payeeIds).toEqual([ids.storeB]);
});

const GROUPINGS = {
	zero_based: ["payee"],
	forecast: ["category", "payee"],
} as const;
const CASES = (["zero_based", "forecast"] as const).flatMap((mode) => [
	{ mode, reportType: "spending_breakdown", groupingMode: null },
	{ mode, reportType: "spending_trends", groupingMode: null },
	...GROUPINGS[mode].map((groupingMode) => ({
		mode,
		reportType: "income_expense",
		groupingMode,
	})),
	{ mode, reportType: "net_worth", groupingMode: null },
	{ mode, reportType: "cash_flow", groupingMode: null },
]);

it.each(CASES)(
	"$mode: keeps the type, grouping, period and every filter of $reportType by $groupingMode",
	async ({ mode, reportType, groupingMode }) => {
		const { budgetId, ids } = setupBudget(mode);
		const accountAndMember = {
			include: { accountFamilies: ["cash"], attributedUserIds: [null] },
			exclude: { accountIds: [ids.checking], attributedUserIds: ["viewer"] },
		} satisfies ReportFiltersInput;
		const filters: ReportFiltersInput =
			reportType === "net_worth"
				? accountAndMember
				: {
						include: {
							...accountAndMember.include,
							categoryGroupIds: [ids.food],
							categoryIds: [null],
							payeeIds: [ids.storeA],
							tagIds: [ids.vacation],
							...(mode === "forecast" && { flexBuckets: ["flex"] }),
						},
						exclude: {
							...accountAndMember.exclude,
							categoryIds: [ids.rent],
							payeeIds: [null, ids.storeB],
						},
						tagMatch: "all",
					};
		const input = {
			name: "Mine",
			reportType,
			groupingMode,
			period: { kind: "relative", preset: "last_30_days" },
			filters,
		};

		const response = await post(budgetId, input);

		expect(response.status).toBe(201);
		const saved = await response.json();
		expect(saved).toEqual({
			...input,
			id: expect.any(String),
			filters: reportFiltersInput.parse(filters),
		});
		activeUserId = "viewer";
		expect(await list(budgetId)).toEqual([saved]);
	},
);

it("stores a preset or dates, never both, and who saved it", async () => {
	const { budgetId } = setupBudget("zero_based");
	const dates = { startDate: "2026-01-10", endDate: "2026-02-20" };
	await post(
		budgetId,
		setup({
			name: "  Rolling  ",
			period: { kind: "relative", preset: "last_7_days", ...dates },
		}),
	);
	await post(
		budgetId,
		setup({ period: { kind: "fixed", preset: "ytd", ...dates } }),
	);

	const rows = db
		.select()
		.from(schema.savedReport)
		.orderBy(schema.savedReport.sortOrder)
		.all();
	expect(rows).toMatchObject([
		{
			name: "Rolling",
			dateRangeKind: "relative",
			datePreset: "last_7_days",
			startDate: null,
			endDate: null,
			sortOrder: 0,
			createdByUserId: "editor",
		},
		{
			dateRangeKind: "fixed",
			datePreset: null,
			...dates,
			sortOrder: 1,
			createdByUserId: "editor",
		},
	]);
});

it("keeps a Saved Report when the member who saved it is deleted", async () => {
	const { budgetId } = setupBudget("zero_based");
	const saved = await (await post(budgetId, setup())).json();

	db.delete(schema.user).where(eq(schema.user.id, "editor")).run();

	activeUserId = "owner";
	expect(await list(budgetId)).toEqual([saved]);
});

it.each<[string, BudgetMode, Record<string, unknown>]>([
	[
		"Category income in Zero-Based Mode",
		"zero_based",
		{ reportType: "income_expense", groupingMode: "category" },
	],
	[
		"Income vs. Expense without a grouping",
		"forecast",
		{ reportType: "income_expense", groupingMode: null },
	],
	[
		"a grouping on a report that has none",
		"forecast",
		{ reportType: "net_worth", groupingMode: "category" },
	],
	[
		"a Payee filter on Net Worth",
		"forecast",
		{ reportType: "net_worth", filters: { exclude: { payeeIds: [null] } } },
	],
	[
		"a Flex Bucket filter in Zero-Based Mode",
		"zero_based",
		{ filters: { include: { flexBuckets: ["flex"] } } },
	],
])("answers 422 for %s, and saves nothing", async (_, mode, overrides) => {
	const { budgetId } = setupBudget(mode);
	const response = await post(budgetId, setup(overrides));
	expect(response.status).toBe(422);
	expect(await response.json()).toEqual({ error: expect.any(String) });
	expect(await list(budgetId)).toEqual([]);
});

it.each<[string, Record<string, unknown>]>([
	["a blank name", { name: "  " }],
	["an over-long name", { name: "a".repeat(101) }],
	["an unknown type", { reportType: "age_of_money" }],
	["an unknown grouping", { groupingMode: "tag" }],
	["an unknown filter", { filters: { include: { colors: ["red"] } } }],
	["an unknown preset", { period: { kind: "relative", preset: "soon" } }],
	[
		"reversed dates",
		{
			period: { kind: "fixed", startDate: "2026-02-20", endDate: "2026-01-10" },
		},
	],
])("answers 400 for %s", async (_, overrides) => {
	const { budgetId } = setupBudget("zero_based");
	expect((await post(budgetId, setup(overrides))).status).toBe(400);
	expect(await list(budgetId)).toEqual([]);
});

it("keeps Saved Reports, and what their filters name, inside their Budget", async () => {
	const home = setupBudget("zero_based");
	const cabin = setupBudget("zero_based", "cabin-");
	const saved = await (await post(home.budgetId, setup())).json();

	expect(await list(cabin.budgetId)).toEqual([]);
	expect(await list(home.budgetId)).toEqual([saved]);
	const foreign = setup({
		filters: { include: { payeeIds: [cabin.ids.storeA] } },
	});
	expect((await post(home.budgetId, foreign)).status).toBe(404);

	activeUserId = "outsider";
	expect((await get(home.budgetId)).status).toBe(403);
	expect((await post(home.budgetId, setup())).status).toBe(403);
});

it("lets an Owner save, and refuses a Viewer", async () => {
	const { budgetId } = setupBudget("zero_based");
	activeUserId = "viewer";
	expect((await post(budgetId, setup())).status).toBe(403);
	activeUserId = "owner";
	expect((await post(budgetId, setup())).status).toBe(201);
	expect(await list(budgetId)).toHaveLength(1);
});
