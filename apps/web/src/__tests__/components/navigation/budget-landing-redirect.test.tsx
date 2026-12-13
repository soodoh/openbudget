import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
	redirect,
	useParams,
} from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { BudgetLandingRedirect } from "@/components/navigation/budget-landing-redirect";
import type { BudgetMode } from "@/lib/contracts/common";
import {
	type DashboardPreferences,
	normalizeDashboardPreferences,
} from "@/lib/contracts/dashboard";
import { Route as ReflectRoute } from "@/routes/_authenticated/budgets/$budgetId/reflect";

afterEach(() => vi.unstubAllGlobals());

async function renderLandingRouter(
	initialPath: string,
	prefsResponse: DashboardPreferences | Response,
) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			if (url.endsWith("/dashboard/preferences")) {
				return prefsResponse instanceof Response
					? prefsResponse
					: Response.json(prefsResponse);
			}
			throw new Error(`Unexpected request ${url}`);
		}),
	);

	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const root = createRootRoute({
		component: () => (
			<QueryClientProvider client={client}>
				<Outlet />
			</QueryClientProvider>
		),
	});
	const budget = createRoute({
		getParentRoute: () => root,
		path: "budgets/$budgetId",
	});
	const router = createRouter({
		routeTree: root.addChildren([
			budget.addChildren([
				createRoute({
					getParentRoute: () => budget,
					path: "/",
					component: () => {
						const { budgetId } = useParams({ strict: false });
						return budgetId ? (
							<BudgetLandingRedirect budgetId={budgetId} />
						) : null;
					},
				}),
				createRoute({
					getParentRoute: () => budget,
					path: "dashboard",
					component: () => <h1>Dashboard View</h1>,
				}),
				createRoute({
					getParentRoute: () => budget,
					path: "budget",
					component: () => <h1>Budget Grid View</h1>,
				}),
				createRoute({
					getParentRoute: () => budget,
					path: "recurring",
					component: () => <h1>Recurring View</h1>,
				}),
				createRoute({
					getParentRoute: () => budget,
					path: "reports",
					component: () => <h1>Reports View</h1>,
				}),
				createRoute({
					getParentRoute: () => budget,
					path: "reflect",
					beforeLoad: ({ params }) => {
						throw redirect({
							to: "/budgets/$budgetId/reports",
							params,
							replace: true,
						});
					},
				}),
				createRoute({
					getParentRoute: () => budget,
					path: "accounts",
					component: () => <h1>All Accounts View</h1>,
				}),
			]),
		]),
		history: createMemoryHistory({ initialEntries: [initialPath] }),
	});
	await render(<RouterProvider router={router} />);
	return router;
}

function prefs(
	mode: BudgetMode,
	defaultLandingTab: DashboardPreferences["defaultLandingTab"] = "auto",
): DashboardPreferences {
	return normalizeDashboardPreferences({ defaultLandingTab }, mode);
}

it("redirects /budgets/$budgetId with auto preference to /budget in Zero-Based Mode", async () => {
	const router = await renderLandingRouter(
		"/budgets/zb-1",
		prefs("zero_based", "auto"),
	);
	await expect
		.element(page.getByRole("heading", { name: "Budget Grid View" }))
		.toBeVisible();
	expect(router.state.location.pathname).toBe("/budgets/zb-1/budget");
});

it("redirects /budgets/$budgetId with auto preference to /dashboard in Forecast Mode", async () => {
	const router = await renderLandingRouter(
		"/budgets/fc-1",
		prefs("forecast", "auto"),
	);
	await expect
		.element(page.getByRole("heading", { name: "Dashboard View" }))
		.toBeVisible();
	expect(router.state.location.pathname).toBe("/budgets/fc-1/dashboard");
});

it("honors explicit landing tab overrides over the Budget Mode default", async () => {
	const reportsRouter = await renderLandingRouter(
		"/budgets/zb-2",
		prefs("zero_based", "reports"),
	);
	await expect
		.element(page.getByRole("heading", { name: "Reports View" }))
		.toBeVisible();
	expect(reportsRouter.state.location.pathname).toBe("/budgets/zb-2/reports");
});

it("redirects Zero-Based Budget to /dashboard when the user overrides defaultLandingTab to dashboard", async () => {
	const router = await renderLandingRouter(
		"/budgets/zb-3",
		prefs("zero_based", "dashboard"),
	);
	await expect
		.element(page.getByRole("heading", { name: "Dashboard View" }))
		.toBeVisible();
	expect(router.state.location.pathname).toBe("/budgets/zb-3/dashboard");
});

it("shows an error alert when dashboard preferences fail to load", async () => {
	await renderLandingRouter(
		"/budgets/missing",
		Response.json({ error: "Forbidden" }, { status: 403 }),
	);
	await expect
		.element(page.getByRole("alert"))
		.toHaveTextContent("Unable to load this budget.");
});

it("redirects the legacy /budgets/$budgetId/reflect route cleanly to /budgets/$budgetId/reports", () => {
	let thrown: unknown;
	try {
		ReflectRoute.options.beforeLoad?.({
			params: { budgetId: "zb-1" },
		} as never);
	} catch (err) {
		thrown = err;
	}
	expect(thrown).toMatchObject({
		options: {
			to: "/budgets/$budgetId/reports",
			params: { budgetId: "zb-1" },
			replace: true,
		},
	});
});
