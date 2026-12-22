import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode } from "@/lib/contracts/common";
import type {
	IncomeExpenseReport,
	SpendingBreakdownReport,
	SpendingTrendsReport,
} from "@/lib/contracts/planning";
import type { ReportDrillDown } from "@/lib/contracts/report-drill-down";
import {
	type ReportFiltersInput,
	reportFiltersInput,
} from "@/lib/contracts/report-filters";
import type { SavedReport } from "@/lib/contracts/saved-reports";
import { BudgetService } from "@/lib/services/budget-service";
import { GoalService } from "@/lib/services/goal-service";
import { createTestDb } from "../test-utils";

let db: ReturnType<typeof createTestDb>;

beforeEach(() => {
	vi.resetModules();
	db = createTestDb();
	db.insert(schema.user)
		.values({ id: "owner", name: "owner", email: "owner@example.com" })
		.run();
	vi.doMock("@/db", () => ({ db }));
	vi.doMock("@/lib/auth", () => ({
		auth: { api: { getSession: async () => ({ user: { id: "owner" } }) } },
	}));
});

afterEach(() => {
	vi.doUnmock("@/db");
	vi.doUnmock("@/lib/auth");
});

const MAY = { startDate: "2026-05-01", endDate: "2026-05-31" };

function createBudget(mode: BudgetMode) {
	const { id: budgetId } = new BudgetService(db).create("owner", {
		name: "Household",
		mode,
		timezone: "America/Los_Angeles",
	});
	db.insert(schema.financialAccount)
		.values({ id: "checking", budgetId, name: "Checking", type: "checking" })
		.run();
	db.insert(schema.categoryGroup)
		.values({ id: "fun", budgetId, name: "Fun" })
		.run();
	db.insert(schema.category)
		.values({ id: "travel", groupId: "fun", name: "Travel" })
		.run();
	return budgetId;
}

function createGoal(budgetId: string, name: string): string {
	return new GoalService(db).create(
		budgetId,
		{ name, targetAmount: 500_000 },
		"owner",
	).id;
}

type Line = Partial<typeof schema.transaction.$inferInsert> & {
	id: string;
	amount: number;
};

function addTransactions(...lines: Line[]) {
	db.insert(schema.transaction)
		.values(
			lines.map((line) => ({
				accountId: "checking",
				date: "2026-05-10",
				...line,
			})),
		)
		.run();
}

const spend = (goalId: string) => ({
	goalId,
	goalLinkKind: "spend_from_goal" as const,
});

/** The ticket's worked example. */
function setupWorkedExample() {
	const budgetId = createBudget("forecast");
	const japan = createGoal(budgetId, "Japan Trip");
	addTransactions(
		{ id: "flights", amount: -142_000, categoryId: "travel", ...spend(japan) },
		{ id: "weekend", amount: -68_000, categoryId: "travel" },
		{
			id: "deposit",
			amount: 50_000,
			goalId: japan,
			goalLinkKind: "contribution",
		},
	);
	return { budgetId, japan };
}

type Handlers = Record<string, (context: unknown) => Promise<Response>>;

async function call(
	route: { Route: { options: { server?: { handlers?: unknown } } } },
	method: string,
	budgetId: string,
	{
		query = new URLSearchParams(),
		body,
		reportId,
	}: { query?: URLSearchParams; body?: unknown; reportId?: string } = {},
): Promise<Response> {
	const handlers = route.Route.options.server?.handlers as Handlers;
	return handlers[method]({
		request: new Request(`http://localhost/reports?${query}`, {
			method,
			...(body !== undefined && { body: JSON.stringify(body) }),
		}),
		params: { budgetId, ...(reportId && { reportId }) },
	});
}

type ReportName =
	| "spending-breakdown"
	| "spending-trends"
	| "income-expense"
	| "net-worth"
	| "drill-down"
	| "export";

const reportRoutes = {
	"spending-breakdown": () =>
		import("@/routes/api/budgets/$budgetId/reports/spending-breakdown"),
	"spending-trends": () =>
		import("@/routes/api/budgets/$budgetId/reports/spending-trends"),
	"income-expense": () =>
		import("@/routes/api/budgets/$budgetId/reports/income-expense"),
	"net-worth": () => import("@/routes/api/budgets/$budgetId/reports/net-worth"),
	"drill-down": () =>
		import("@/routes/api/budgets/$budgetId/reports/drill-down"),
	export: () => import("@/routes/api/budgets/$budgetId/reports/export"),
};

/** Asks for a May 2026 report with `filters`, written as a client sends them. */
async function request(
	budgetId: string,
	report: ReportName,
	filters: ReportFiltersInput,
	extra: Record<string, string> = {},
) {
	const query = new URLSearchParams({
		...MAY,
		filters: JSON.stringify(filters),
		...extra,
	});
	return call(await reportRoutes[report](), "GET", budgetId, { query });
}

async function read<T>(
	budgetId: string,
	report: ReportName,
	filters: ReportFiltersInput,
	extra: Record<string, string> = {},
): Promise<T> {
	const response = await request(budgetId, report, filters, extra);
	expect(response.status).toBe(200);
	return response.json();
}

const incomeExpense = (budgetId: string, filters: ReportFiltersInput) =>
	read<IncomeExpenseReport>(budgetId, "income-expense", filters);

const travelRow = (report: IncomeExpenseReport) =>
	report.expenseGroups
		.flatMap((group) => group.categories)
		.find((row) => row.categoryId === "travel")?.total;

it("worked example: Include Spend from Goal and the Goal filter each decide their own part", async () => {
	const { budgetId, japan } = setupWorkedExample();
	const goal = { include: { goalIds: [japan] } };

	const off = await incomeExpense(budgetId, {});
	expect(travelRow(off)).toBe(68_000);
	const on = await incomeExpense(budgetId, { includeSpendFromGoal: true });
	expect(travelRow(on)).toBe(210_000);
	expect((await incomeExpense(budgetId, goal)).total).toMatchObject({
		income: 50_000,
		expenses: 0,
	});
	const both = await incomeExpense(budgetId, {
		...goal,
		includeSpendFromGoal: true,
	});
	expect(travelRow(both)).toBe(142_000);
	expect(both.total).toMatchObject({ income: 50_000, expenses: 142_000 });

	const drawer = await read<ReportDrillDown>(
		budgetId,
		"drill-down",
		{ ...goal, includeSpendFromGoal: true },
		{
			target: JSON.stringify({
				role: "expense",
				filters: { include: { categoryIds: ["travel"] } },
			}),
		},
	);
	expect(drawer.total).toBe(142_000);
	expect(drawer.rows).toMatchObject([
		{
			transactionId: "flights",
			goalLink: {
				goalId: japan,
				goalName: "Japan Trip",
				goalLinkKind: "spend_from_goal",
			},
		},
	]);
});

it("counts Spend from Goal in Spending Breakdown, Spending Trends, the comparison and the export", async () => {
	const { budgetId, japan } = setupWorkedExample();
	addTransactions({
		id: "april",
		date: "2026-04-10",
		amount: -10_000,
		categoryId: "travel",
		...spend(japan),
	});
	const on = { includeSpendFromGoal: true };
	const prior = { comparison: "prior_period" };

	const breakdown = await read<SpendingBreakdownReport>(
		budgetId,
		"spending-breakdown",
		on,
		prior,
	);
	expect(breakdown.total).toBe(210_000);
	expect(breakdown.comparison).toMatchObject({
		current: { total: 210_000 },
		earlier: { total: 10_000 },
	});
	const trends = await read<SpendingTrendsReport>(
		budgetId,
		"spending-trends",
		on,
	);
	expect(trends.groups).toMatchObject([{ amounts: [210_000] }]);

	const exported = await request(budgetId, "export", on, {
		report: "spending_breakdown",
		format: "csv",
	});
	expect(await exported.text()).toContain("Total Spending,,,100%,2100.00");
});

it("says when the Goal filter leaves a report empty only because Spend from Goal is off", async () => {
	const { budgetId, japan } = setupWorkedExample();
	const goal = { include: { goalIds: [japan] } };
	const offers = async (report: ReportName, filters: ReportFiltersInput) =>
		(await read<{ spendFromGoalHidden?: boolean }>(budgetId, report, filters))
			.spendFromGoalHidden ?? false;

	expect(await offers("spending-breakdown", goal)).toBe(true);
	expect(await offers("spending-trends", goal)).toBe(true);
	// The contribution still shows as income, so the report isn't empty.
	expect(await offers("income-expense", goal)).toBe(false);
	db.delete(schema.transaction)
		.where(eq(schema.transaction.id, "deposit"))
		.run();
	expect(await offers("income-expense", goal)).toBe(true);

	// Turned on, there is nothing to offer.
	expect(
		await offers("spending-breakdown", {
			...goal,
			includeSpendFromGoal: true,
		}),
	).toBe(false);
	// Without a Goal filter the report isn't the filter's doing.
	db.delete(schema.transaction)
		.where(eq(schema.transaction.id, "weekend"))
		.run();
	expect(await offers("spending-breakdown", {})).toBe(false);
	// A Goal with nothing to show stays empty either way.
	const car = createGoal(budgetId, "Car");
	expect(
		await offers("spending-breakdown", { include: { goalIds: [car] } }),
	).toBe(false);
});

it("filters each split line by its own link, and includes or excludes archived Goals", async () => {
	const budgetId = createBudget("forecast");
	const japan = createGoal(budgetId, "Japan Trip");
	const car = createGoal(budgetId, "Car");
	addTransactions(
		{ id: "split", amount: -6_000 },
		{ id: "car-wash", amount: -500, categoryId: "travel", ...spend(car) },
		{ id: "unlinked", amount: -40, categoryId: "travel" },
	);
	db.insert(schema.transactionSplit)
		.values([
			{
				id: "japan-line",
				transactionId: "split",
				amount: -1_000,
				categoryId: "travel",
				...spend(japan),
			},
			{
				id: "car-line",
				transactionId: "split",
				amount: -2_000,
				categoryId: "travel",
				...spend(car),
			},
			{
				id: "plain-line",
				transactionId: "split",
				amount: -3_000,
				categoryId: "travel",
			},
		])
		.run();
	new GoalService(db).update(budgetId, japan, { isArchived: true }, "owner");
	const total = async (filters: ReportFiltersInput) =>
		(
			await incomeExpense(budgetId, {
				...filters,
				includeSpendFromGoal: true,
			})
		).total.expenses;

	expect(await total({ include: { goalIds: [japan] } })).toBe(1_000);
	expect(await total({ include: { goalIds: [japan, car] } })).toBe(3_500);
	expect(await total({ exclude: { goalIds: [japan] } })).toBe(5_540);
	expect(
		await total({
			include: { goalIds: [japan, car] },
			exclude: { goalIds: [car] },
		}),
	).toBe(1_000);
});

it("saves and loads both settings, and drops a deleted Goal like any deleted reference", async () => {
	const { budgetId, japan } = setupWorkedExample();
	const route = () =>
		import("@/routes/api/budgets/$budgetId/saved-reports/index");
	const filters = {
		include: { goalIds: [japan] },
		includeSpendFromGoal: true,
	};
	const input = {
		name: "Japan",
		reportType: "income_expense",
		groupingMode: "category",
		period: { kind: "fixed", ...MAY },
		filters,
	};
	const created = await call(await route(), "POST", budgetId, { body: input });
	expect(created.status).toBe(201);
	const list = async (): Promise<SavedReport[]> =>
		(await call(await route(), "GET", budgetId)).json();

	const [saved] = await list();
	expect(saved.filters).toEqual(reportFiltersInput.parse(filters));
	expect(saved.removedFilters).toEqual([]);

	new GoalService(db).delete(budgetId, japan, "owner");

	const [cleaned] = await list();
	expect(cleaned.filters).toEqual(
		reportFiltersInput.parse({ includeSpendFromGoal: true }),
	);
	expect(cleaned.removedFilters).toEqual(["goalIds"]);
	// Running the saved copy as stored names a Goal the Budget no longer has.
	const stale = await request(budgetId, "income-expense", filters);
	expect(stale.status).toBe(404);
	expect(await stale.json()).toEqual({ error: "Goal not found" });
});

it("refuses either setting on a saved Net Worth report, and ignores Include Spend from Goal when running it", async () => {
	const { budgetId, japan } = setupWorkedExample();
	const post = async (filters: ReportFiltersInput) =>
		call(
			await import("@/routes/api/budgets/$budgetId/saved-reports/index"),
			"POST",
			budgetId,
			{
				body: {
					name: "Worth",
					reportType: "net_worth",
					groupingMode: null,
					period: { kind: "fixed", ...MAY },
					filters,
				},
			},
		);

	expect((await post({ include: { goalIds: [japan] } })).status).toBe(422);
	expect((await post({ includeSpendFromGoal: true })).status).toBe(422);
	expect(
		(await request(budgetId, "net-worth", { includeSpendFromGoal: true }))
			.status,
	).toBe(200);
});

it.each([
	["a Goal filter", { include: { goalIds: ["any"] } }],
	["a Goal exclusion", { exclude: { goalIds: ["any"] } }],
	["Include Spend from Goal on", { includeSpendFromGoal: true }],
	["Include Spend from Goal off", { includeSpendFromGoal: false }],
])("answers 422 to %s in Zero-Based Mode", async (_, filters) => {
	const budgetId = createBudget("zero_based");
	const requests = [
		await request(budgetId, "spending-breakdown", filters),
		await request(budgetId, "spending-trends", filters),
		await request(budgetId, "income-expense", filters),
		await request(budgetId, "net-worth", filters),
		await request(budgetId, "drill-down", filters, { target: "{}" }),
		await request(budgetId, "export", filters, {
			report: "spending_breakdown",
			format: "csv",
		}),
		await call(
			await import("@/routes/api/budgets/$budgetId/saved-reports/index"),
			"POST",
			budgetId,
			{
				body: {
					name: "Mine",
					reportType: "spending_breakdown",
					groupingMode: null,
					period: { kind: "fixed", ...MAY },
					filters,
				},
			},
		),
	];

	expect(requests.map(({ status }) => status)).toEqual(requests.map(() => 422));
});
