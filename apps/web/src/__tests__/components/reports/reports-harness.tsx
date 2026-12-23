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
import { cashFlowStub } from "@/__tests__/components/reports/cash-flow-stub";
import { drillDownStub } from "@/__tests__/components/reports/drill-down-stub";
import { incomeExpenseStub } from "@/__tests__/components/reports/income-expense-stub";
import { netWorthStub } from "@/__tests__/components/reports/net-worth-stub";
import {
	MAY,
	type ReportHandler,
} from "@/__tests__/components/reports/report-stub";
import { savedReportsStub } from "@/__tests__/components/reports/saved-reports-stub";
import { spendingBreakdownStub } from "@/__tests__/components/reports/spending-breakdown-stub";
import { spendingTrendsStub } from "@/__tests__/components/reports/spending-trends-stub";
import { AppShell } from "@/components/app-shell";
import { Reports } from "@/components/reports/reports";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { BudgetMode, BudgetRole } from "@/lib/contracts/common";
import type { ReportType } from "@/lib/contracts/report-types";
import { ThemeProvider } from "@/lib/theme";
import { Route as ReportsRoute } from "@/routes/_authenticated/budgets/$budgetId/reports";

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
const GOALS = [
	{ id: "japan", name: "Japan Trip", isArchived: false },
	{ id: "car", name: "Old Car", isArchived: true },
];
const PAYEES = [
	{ id: "cafe", name: "Cafe", isHidden: false },
	{ id: "store-b", name: "Store B", isHidden: true },
];

export async function renderReports({
	mode = "zero_based",
}: {
	mode?: BudgetMode;
} = {}) {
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
					mode={mode}
					readOnly={false}
				/>
			</AmountsWorkspace>
		</QueryClientProvider>,
	);
}

/** Mounts the real page, as the generated route tree does, beside a stub Register. */
export async function renderReportsPage(search = "") {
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
			initialEntries: [`/budgets/report-budget/reports${search}`],
		}),
	});
	await render(<RouterProvider router={router} />);
	return router;
}

/** The report as the app lays it out, to test scrolling. */
export async function renderReportsInShell(
	width: number,
	{
		height = 600,
		reportType,
		overrides,
	}: {
		height?: number;
		reportType?: ReportType;
		overrides?: ReportOverrides;
	} = {},
) {
	await page.viewport(width, height);
	const { requests } = stubReports(overrides);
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
									mode="zero_based"
									readOnly={false}
									initialReportType={reportType}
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
	if (reportType) return;
	await expect
		.element(page.getByRole("table", { name: "Ranked spending categories" }))
		.toBeVisible();
}

export const requestUrl = (report: string, query: string) =>
	`/api/budgets/report-budget/reports/${report}?${query}&comparison=prior_period`;

/** One line per report; its types, default response and handler are its file's. */
const REPORT_STUBS = {
	"cash-flow": cashFlowStub,
	"drill-down": drillDownStub,
	"income-expense": incomeExpenseStub,
	"net-worth": netWorthStub,
	"spending-breakdown": spendingBreakdownStub,
	"spending-trends": spendingTrendsStub,
};
type ReportName = keyof typeof REPORT_STUBS;
type ReportOverrides = {
	[Name in ReportName]?: Parameters<(typeof REPORT_STUBS)[Name]>[0];
};

/**
 * Answers every report, for May 2026 or the custom dates asked for, and the
 * lists the filters offer. An override keyed by a report's name replaces what
 * its stub answers. The Budget is Ana's alone, and Zero-Based, unless told
 * otherwise.
 */
export function stubReports({
	role = "editor",
	members = [ANA],
	showAttributionOnSolo = false,
	mode = "zero_based",
	savedReports = savedReportsStub(),
	...overrides
}: {
	savedReports?: ReturnType<typeof savedReportsStub>;
	mode?: BudgetMode;
	role?: BudgetRole;
	members?: { userId: string; name: string }[];
	showAttributionOnSolo?: boolean;
} & ReportOverrides = {}) {
	const handlers = new Map(
		Object.entries(REPORT_STUBS).map(([name, stub]) => [
			`/api/budgets/report-budget/reports/${name}`,
			// TypeScript cannot pair each stub with its own override here.
			(stub as (override: unknown) => ReportHandler)(
				overrides[name as ReportName],
			),
		]),
	);
	const requests = vi.fn(async (url: string, init?: RequestInit) => {
		const [path, query] = url.split("?");
		const params = new URLSearchParams(query);
		const range = {
			startDate: params.get("startDate") ?? MAY.startDate,
			endDate: params.get("endDate") ?? MAY.endDate,
		};
		const report = handlers.get(path);
		if (report) return Response.json(report(params, range));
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
		if (path.endsWith("/accounts")) return Response.json(ACCOUNTS);
		if (path.endsWith("/grid")) return Response.json({ groups: GROUPS });
		if (path.endsWith("/payees")) return Response.json(PAYEES);
		if (path.endsWith("/tags")) return Response.json(TAGS);
		if (path.endsWith("/goals")) return Response.json({ goals: GOALS });
		if (path.includes("/saved-reports")) return savedReports(url, init);
		throw new Error(`Unexpected request ${url}`);
	});
	vi.stubGlobal("fetch", requests);
	return {
		requests,
		urls: () => requests.mock.calls.map(([url]) => url),
	};
}
