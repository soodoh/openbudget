import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import { expect, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { AmountsWorkspace } from "@/__tests__/components/amounts-workspace";
import { AppShell } from "@/components/app-shell";
import { Reports } from "@/components/reports/reports";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { BudgetMode, BudgetRole } from "@/lib/contracts/common";
import type {
	IncomeExpenseReport,
	NetWorthPoint,
	SpendingBreakdownReport,
	SpendingTrendsReport,
} from "@/lib/contracts/planning";
import type {
	ReportComparison,
	ReportComparisonKind,
} from "@/lib/contracts/report-comparison";
import type { ReportDrillDown } from "@/lib/contracts/report-drill-down";
import { ThemeProvider } from "@/lib/theme";
import { Route as ReportsRoute } from "@/routes/_authenticated/budgets/$budgetId/reports";

export const MAY = { startDate: "2026-05-01", endDate: "2026-05-31" };

const ACCOUNTS = [
	{ id: "checking", name: "Checking", type: "checking", onBudget: true },
	{
		id: "savings",
		name: "Old Savings",
		type: "savings",
		onBudget: true,
		closed: true,
	},
	{ id: "visa", name: "Visa", type: "credit_card", onBudget: true },
	{ id: "house", name: "House", type: "real_estate", onBudget: false },
];

const category = (id: string, name: string, isHidden = false) => ({
	id,
	name,
	isHidden,
	linkedAccountId: null,
});
const GROUPS = [
	{
		id: "cards",
		name: "Credit Card Payments",
		isHidden: false,
		categories: [{ ...category("pay-visa", "Visa"), linkedAccountId: "visa" }],
	},
	{
		id: "food",
		name: "Food",
		isHidden: false,
		categories: [
			category("groceries", "Groceries"),
			category("dining", "Dining", true),
		],
	},
	{
		id: "home",
		name: "Home",
		isHidden: false,
		categories: [category("rent", "Rent")],
	},
];
const TAGS = [
	{ id: "vacation", name: "Vacation", isArchived: false },
	{ id: "reimbursable", name: "Reimbursable", isArchived: false },
	{ id: "work", name: "Work", isArchived: true },
];
export const ANA = { userId: "ana", name: "Ana" };
export const BEN = { userId: "ben", name: "Ben" };
const PAYEES = [
	{ id: "cafe", name: "Cafe", isHidden: false },
	{ id: "store-b", name: "Store B", isHidden: true },
];

export async function renderReports() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	await render(
		<QueryClientProvider client={client}>
			<AmountsWorkspace>
				<Reports
					budgetId="report-budget"
					currency="USD"
					timezone="America/Los_Angeles"
				/>
			</AmountsWorkspace>
		</QueryClientProvider>,
	);
}

/** Mounts the real page, as the generated route tree does, beside a stub Register. */
export async function renderReportsPage() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const root = createRootRoute({
		component: () => (
			<QueryClientProvider client={client}>
				<AmountsWorkspace>
					<Outlet />
				</AmountsWorkspace>
			</QueryClientProvider>
		),
	});
	const reports = ReportsRoute.update({
		id: "/budgets/$budgetId/reports",
		path: "/budgets/$budgetId/reports",
		getParentRoute: () => root,
	} as never);
	const register = createRoute({
		getParentRoute: () => root,
		path: "/budgets/$budgetId/accounts/$accountId",
		component: () => <h1>Register</h1>,
	});
	const router = createRouter({
		routeTree: root.addChildren([reports, register]),
		history: createMemoryHistory({
			initialEntries: ["/budgets/report-budget/reports"],
		}),
	});
	await render(<RouterProvider router={router} />);
	return router;
}

/** The report as the app lays it out, to test scrolling. */
export async function renderReportsInShell(width: number) {
	await page.viewport(width, 600);
	const { requests } = stubReports();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) =>
			url.includes("/reports/") ? requests(url) : Response.json([]),
		),
	);
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const router = createRouter({
		routeTree: createRootRoute({
			component: () => (
				<QueryClientProvider client={client}>
					<ThemeProvider initialTheme="light">
						<TooltipProvider>
							<AppShell
								user={{ id: "user", name: "Ana", email: "ana@example.com" }}
							>
								<Reports
									budgetId="report-budget"
									currency="USD"
									timezone="America/Los_Angeles"
								/>
							</AppShell>
						</TooltipProvider>
					</ThemeProvider>
				</QueryClientProvider>
			),
		}),
		history: createMemoryHistory(),
	});
	await render(<RouterProvider router={router} />);
	await expect
		.element(page.getByRole("table", { name: "Ranked spending categories" }))
		.toBeVisible();
}

const drillDownRow = {
	splitId: null,
	accountId: "checking",
	accountName: "Checking",
	payeeName: "Store A",
	isTransfer: false,
	categoryName: "Dining Out",
	memo: null,
	reviewStatus: "reviewed" as const,
	tags: [],
};
/** Three lines behind Dining Out's $120.50; the last is one line of a split. */
export const DRILL_DOWN: ReportDrillDown = {
	...MAY,
	total: 12050,
	count: 3,
	matchCount: 3,
	rows: [
		{
			...drillDownRow,
			id: "bought",
			transactionId: "bought",
			date: "2026-05-12",
			amount: -13050,
			memo: "Anniversary",
			reviewStatus: "needs_review",
			tags: [{ id: "trip", name: "Trip", color: "blue", isArchived: false }],
		},
		{
			...drillDownRow,
			id: "refund",
			transactionId: "refund",
			date: "2026-05-11",
			amount: 3000,
		},
		{
			...drillDownRow,
			id: "split-line",
			transactionId: "split-parent",
			splitId: "split-line",
			date: "2026-05-05",
			accountId: "visa",
			accountName: "Visa",
			payeeName: null,
			amount: -2000,
		},
	],
	nextCursor: null,
};

/** Income from Acme and spending on Dining Out, each in May 2026 alone. */
export function mayIncomeExpense(
	income: number,
	expenses: number,
): IncomeExpenseReport {
	const row = (amount: number) => ({ amounts: [amount], total: amount });
	const net = income - expenses;
	return {
		...MAY,
		rows: [{ month: "2026-05", income, expenses, net }],
		total: { income, expenses, net },
		incomeRows: income
			? [{ source: "payee", id: "acme", name: "Acme", ...row(income) }]
			: [],
		expenseGroups: expenses
			? [
					{
						groupId: "food",
						groupName: "Food",
						...row(expenses),
						categories: [
							{
								categoryId: "dining",
								categoryName: "Dining Out",
								...row(expenses),
							},
						],
					},
				]
			: [],
		uncategorizedExpenses: null,
	};
}

const MAY_NET_WORTH: NetWorthPoint[] = [
	{
		month: "2026-05",
		isToday: false,
		assets: 75000,
		liabilities: 20000,
		netWorth: 55000,
		families: [
			{ family: "cash", assets: 75000, liabilities: 0 },
			{ family: "credit_cards", assets: 0, liabilities: 20000 },
		],
	},
];

export const requestUrl = (report: string, query: string) =>
	`/api/budgets/report-budget/reports/${report}?${query}&comparison=prior_period`;

/**
 * Answers every report, for May 2026 or the custom dates asked for, the lists
 * the filters offer, and the drill-down with `drillDown`. The Budget is Ana's
 * alone, and Zero-Based, unless told otherwise.
 */
export function stubReports({
	role = "editor",
	members = [ANA],
	showAttributionOnSolo = false,
	mode = "zero_based",
	drillDown = () => DRILL_DOWN,
	incomeExpense = mayIncomeExpense(25000, 12050),
	trends = () => ({
		months: ["2026-05"],
		groups: [
			{
				id: "food",
				name: "Food",
				colorIndex: 0,
				amounts: [12050],
				categories: [
					{ id: "dining", name: "Dining Out", colorIndex: 0, amounts: [12050] },
				],
			},
		],
	}),
	positiveInflowCategories = [],
	netWorth = MAY_NET_WORTH,
	comparison,
}: {
	mode?: BudgetMode;
	role?: BudgetRole;
	members?: { userId: string; name: string }[];
	showAttributionOnSolo?: boolean;
	drillDown?: (params: URLSearchParams) => ReportDrillDown;
	incomeExpense?: IncomeExpenseReport;
	trends?: (
		params: URLSearchParams,
	) => Pick<SpendingTrendsReport, "months" | "groups">;
	positiveInflowCategories?: SpendingBreakdownReport["positiveInflowCategories"];
	netWorth?: NetWorthPoint[];
	/** Each report's headline comparison, by the kind the request asks for. */
	comparison?: (
		report: string,
		kind: ReportComparisonKind,
	) => ReportComparison | undefined;
} = {}) {
	const requests = vi.fn(async (url: string) => {
		const [path, query] = url.split("?");
		const params = new URLSearchParams(query);
		const range = {
			startDate: params.get("startDate") ?? MAY.startDate,
			endDate: params.get("endDate") ?? MAY.endDate,
		};
		if (path === "/api/budgets")
			return Response.json([
				{
					id: "report-budget",
					name: "Home",
					currency: "USD",
					mode,
					timezone: "America/Los_Angeles",
					role,
					members,
					showAttributionOnSolo,
				},
			]);
		if (path.endsWith("/drill-down")) return Response.json(drillDown(params));
		const compared = comparison?.(
			path.split("/").at(-1) ?? "",
			params.get("comparison") as ReportComparisonKind,
		);
		if (path.endsWith("/spending-trends"))
			return Response.json({
				...range,
				...trends(params),
				comparison: compared,
			});
		if (path.endsWith("/spending-breakdown"))
			return Response.json({
				...range,
				total: 12050,
				items: [
					{ categoryId: "dining", categoryName: "Dining Out", amount: 12050 },
				],
				positiveInflowCategories,
				comparison: compared,
			});
		if (path.endsWith("/income-expense"))
			return Response.json({
				...incomeExpense,
				...range,
				comparison: compared,
			});
		if (path.endsWith("/net-worth"))
			return Response.json({
				...range,
				points: netWorth,
				comparison: compared,
			});
		if (path.endsWith("/accounts")) return Response.json(ACCOUNTS);
		if (path.endsWith("/grid")) return Response.json({ groups: GROUPS });
		if (path.endsWith("/payees")) return Response.json(PAYEES);
		if (path.endsWith("/tags")) return Response.json(TAGS);
		throw new Error(`Unexpected request ${url}`);
	});
	vi.stubGlobal("fetch", requests);
	return {
		requests,
		urls: () => requests.mock.calls.map(([url]) => url),
	};
}
