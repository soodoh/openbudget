import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
	useParams,
} from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import {
	AmountsWorkspace,
	stubAmountsWorkspaceFetch,
} from "@/__tests__/components/amounts-workspace";
import { BudgetLandingRedirect } from "@/components/navigation/budget-landing-redirect";
import { BudgetSettings } from "@/components/settings/budget-settings";
import type { BankSyncOverview } from "@/lib/contracts/bank-sync";
import type { BudgetSummary } from "@/lib/contracts/budget";
import type { BudgetMode, BudgetRole } from "@/lib/contracts/common";
import {
	type DashboardPreferences,
	getDefaultDashboardPreferences,
	normalizeDashboardPreferences,
} from "@/lib/contracts/dashboard";
import type {
	FlexBucketSuggestion,
	FreshStartRolloverBalance,
} from "@/lib/contracts/forecast";
import type { FreshStartInvestmentAccount } from "@/lib/contracts/investments";
import type { BudgetMemberDto } from "@/lib/contracts/planning";
import { useBudgets } from "@/lib/hooks/use-budgets";

const original: BudgetSummary = {
	id: "original",
	name: "Household",
	currency: "USD",
	mode: "zero_based",
	timezone: "UTC",
	role: "owner",
};
const owner: BudgetMemberDto = {
	id: "o",
	budgetId: original.id,
	userId: "user-o",
	name: "Casey",
	email: "casey@example.com",
	role: "owner",
	avatarMode: "initials_color",
	avatarEmoji: null,
	hasAvatarImage: false,
};
const memberUrl = "/api/budgets/original/members";
const investmentAccountsUrl =
	"/api/budgets/original/fresh-start/investment-accounts";
const tagsUrl = "/api/budgets/original/tags";
const dashboardPrefsUrl = "/api/budgets/original/dashboard/preferences";
const defaultDashboardPrefs = (mode: BudgetMode = "zero_based") =>
	Response.json(getDefaultDashboardPreferences(mode));

async function renderSettings(options?: {
	useLandingResolver?: boolean;
	initialPath?: string;
	userId?: string;
	investmentAccounts?: FreshStartInvestmentAccount[];
}) {
	const userId = options?.userId ?? owner.userId;
	// An Owner's Sharing card lists pending invite links, and Fresh Start the open
	// Investment Accounts; none exist unless a test says so.
	const stubbedFetch = globalThis.fetch;
	vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
		if (!init?.method && url === `${memberUrl.replace("/members", "")}/invites`)
			return Promise.resolve(Response.json([]));
		if (!init?.method && url === investmentAccountsUrl)
			return Promise.resolve(Response.json(options?.investmentAccounts ?? []));
		return stubbedFetch(url, init);
	});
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
	const settings = createRoute({
		getParentRoute: () => budget,
		path: "settings",
		component: () => (
			<BudgetSettings
				budgetId={useParams({ strict: false }).budgetId ?? ""}
				userId={userId}
				signedInEmail={owner.email}
			/>
		),
	});
	const router = createRouter({
		routeTree: root.addChildren([
			createRoute({
				getParentRoute: () => root,
				path: "/",
				component: () => {
					const { data: budgets } = useBudgets();
					return (
						<>
							<h1>All Budgets</h1>
							{budgets?.map(({ id, name }) => (
								<p key={id}>{name}</p>
							))}
						</>
					);
				},
			}),
			budget.addChildren([
				createRoute({
					getParentRoute: () => budget,
					path: "/",
					component: () => {
						const { budgetId } = useParams({ strict: false });
						if (options?.useLandingResolver && budgetId) {
							return (
								<BudgetLandingRedirect userId={userId} budgetId={budgetId} />
							);
						}
						return <h1>Budget</h1>;
					},
				}),
				createRoute({
					getParentRoute: () => budget,
					path: "dashboard",
					component: () => <h1>Dashboard Workspace</h1>,
				}),
				createRoute({
					getParentRoute: () => budget,
					path: "budget",
					component: () => <h1>Budget Workspace</h1>,
				}),
				createRoute({
					getParentRoute: () => budget,
					path: "reports",
					component: () => <h1>Reports Workspace</h1>,
				}),
				settings,
				createRoute({
					getParentRoute: () => budget,
					path: "settings/payees",
					component: () => <h1>Payees Workspace</h1>,
				}),
				createRoute({
					getParentRoute: () => budget,
					path: "settings/rules",
					component: () => <h1>Rules Workspace</h1>,
				}),
				createRoute({
					getParentRoute: () => budget,
					path: "settings/bank-sync",
					component: () => <h1>Bank Sync Workspace</h1>,
				}),
				createRoute({
					getParentRoute: () => budget,
					path: "settings/market-data",
					component: () => <h1>Market Data Workspace</h1>,
				}),
			]),
		]),
		history: createMemoryHistory({
			initialEntries: [options?.initialPath ?? "/budgets/original/settings"],
		}),
	});
	const rendered = await render(
		<AmountsWorkspace>
			<RouterProvider router={router} />
		</AmountsWorkspace>,
	);
	return { router, client, unmount: rendered.unmount };
}

afterEach(() => vi.unstubAllGlobals());

it("requests a fresh copy without changing the original and opens the new budget", async () => {
	const fresh: BudgetSummary = {
		id: "fresh",
		name: "A Fresh Budget",
		currency: "USD",
		mode: "zero_based",
		timezone: "UTC",
		role: "owner",
	};
	const budgets = [original];
	const mutations = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (!init?.method && url === "/api/budgets")
				return Response.json(budgets);
			if (!init?.method && url === memberUrl) return Response.json([owner]);
			if (url === tagsUrl && (!init?.method || init.method === "GET"))
				return Response.json([]);
			if (url === dashboardPrefsUrl && (!init?.method || init.method === "GET"))
				return defaultDashboardPrefs();
			mutations(url, init?.method, JSON.parse(String(init?.body)));
			if (
				url !== "/api/budgets/original/fresh-start" ||
				init?.method !== "POST"
			)
				throw new Error(`Unexpected request ${url}`);
			budgets.push(fresh);
			return Response.json(fresh, { status: 201 });
		}),
	);
	const { client, router } = await renderSettings();
	await expect
		.element(page.getByText(/Your original budget stays untouched/))
		.toBeVisible();
	await page.getByRole("button", { name: "Fresh Start" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabelText("New Budget Name").fill(fresh.name);
	await dialog.getByLabelText("Start Month").fill("2026-06");
	await dialog.getByRole("button", { name: "Create Fresh Budget" }).click();
	await expect
		.element(page.getByRole("heading", { name: "Budget" }))
		.toBeVisible();
	expect(mutations).toHaveBeenCalledExactlyOnceWith(
		"/api/budgets/original/fresh-start",
		"POST",
		{ name: fresh.name, month: "2026-06", mode: "zero_based" },
	);
	expect(router.state.location.pathname).toBe("/budgets/fresh");
	expect(client.getQueryData(["budgets"])).toEqual([original, fresh]);
});

it("moves Bank Connections to the new budget only when the Owner checks the box", async () => {
	const fresh: BudgetSummary = { ...original, id: "fresh", name: "Moved" };
	const overview: BankSyncOverview = {
		status: { enabled: true },
		permissions: { canConfigure: true, canSync: true },
		connections: [
			{
				id: "connection",
				provider: "simplefin",
				displayName: "SimpleFIN (bridge.example.com)",
				status: "active",
				lastError: null,
				externalAccounts: [],
				providerErrors: [],
				syncIntervalMinutes: 360,
				lastSyncedAt: null,
				nextSyncAt: null,
				syncing: false,
				createdAt: "2026-06-01T00:00:00.000Z",
				updatedAt: "2026-06-01T00:00:00.000Z",
			},
		],
		links: [],
	};
	const mutations = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (!init?.method && url === "/api/budgets")
				return Response.json([original]);
			if (!init?.method && url === memberUrl) return Response.json([owner]);
			if (url === tagsUrl && !init?.method) return Response.json([]);
			if (url === dashboardPrefsUrl && (!init?.method || init.method === "GET"))
				return defaultDashboardPrefs();
			if (url === "/api/budgets/original/bank-sync" && init?.method === "GET")
				return Response.json(overview);
			if (
				url === "/api/budgets/original/fresh-start" &&
				init?.method === "POST"
			) {
				mutations(JSON.parse(String(init.body)));
				return Response.json(fresh, { status: 201 });
			}
			throw new Error(`Unexpected request ${url}`);
		}),
	);
	await renderSettings();
	await page.getByRole("button", { name: "Fresh Start" }).click();
	const dialog = page.getByRole("dialog");
	const move = dialog.getByRole("checkbox", {
		name: "Move bank connections to the new budget",
	});
	await expect.element(move).not.toBeChecked();
	await expect
		.element(dialog.getByText(/Household keeps its Bank Connections/))
		.toBeVisible();
	await move.click();
	await expect
		.element(dialog.getByText(/only the new budget syncs/))
		.toBeVisible();
	await dialog.getByLabelText("Start Month").fill("2026-06");
	await dialog.getByRole("button", { name: "Create Fresh Budget" }).click();

	await expect
		.element(page.getByRole("heading", { name: "Budget" }))
		.toBeVisible();
	expect(mutations).toHaveBeenCalledExactlyOnceWith({
		name: "Household Fresh Start",
		month: "2026-06",
		mode: "zero_based",
		moveBankConnections: true,
	});
});

it("offers no Bank Connection move when the budget has none", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (!init?.method && url === "/api/budgets")
				return Response.json([original]);
			if (!init?.method && url === memberUrl) return Response.json([owner]);
			if (url === tagsUrl && !init?.method) return Response.json([]);
			if (url === dashboardPrefsUrl && (!init?.method || init.method === "GET"))
				return defaultDashboardPrefs();
			if (url === "/api/budgets/original/bank-sync" && init?.method === "GET")
				return Response.json({
					status: { enabled: true },
					permissions: { canConfigure: true, canSync: true },
					connections: [],
					links: [],
				} satisfies BankSyncOverview);
			throw new Error(`Unexpected request ${url}`);
		}),
	);
	await renderSettings();
	await page.getByRole("button", { name: "Fresh Start" }).click();
	const dialog = page.getByRole("dialog");
	await expect
		.element(dialog.getByRole("button", { name: "Create Fresh Budget" }))
		.toBeVisible();
	await expect
		.element(
			dialog.getByRole("checkbox", {
				name: "Move bank connections to the new budget",
			}),
		)
		.not.toBeInTheDocument();
});

it("previews same-mode and cross-mode conversions when converting from Zero-Based Mode to Forecast Mode", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (!init?.method && url === "/api/budgets")
				return Response.json([original]);
			if (!init?.method && url === memberUrl) return Response.json([owner]);
			if (url === tagsUrl && (!init?.method || init.method === "GET"))
				return Response.json([]);
			if (url === dashboardPrefsUrl && (!init?.method || init.method === "GET"))
				return defaultDashboardPrefs();
			if (
				!init?.method &&
				url === "/api/budgets/original/fresh-start/flex-bucket-suggestions"
			)
				return Response.json([]);
			throw new Error(`Unexpected request ${url}`);
		}),
	);

	await renderSettings();
	await page.getByRole("button", { name: "Fresh Start" }).click();
	const dialog = page.getByRole("dialog");

	const zeroBasedRadio = dialog.getByRole("radio", {
		name: /Zero-Based Mode/,
	});
	const forecastRadio = dialog.getByRole("radio", {
		name: /Forecast Mode/,
	});
	await expect.element(zeroBasedRadio).toBeChecked();
	await expect.element(forecastRadio).not.toBeChecked();

	const preview = dialog.getByRole("region", { name: "Conversion preview" });

	// Same-mode Zero-Based preview
	await expect
		.element(preview.getByText(/^Saved Reports\..*closed accounts/))
		.toBeVisible();
	await expect
		.element(preview.getByText(/Credit Card Payment Categories.*Targets/i))
		.toBeVisible();
	await expect
		.element(
			preview.getByText(/positive cash opening balances feed Ready to Assign/i),
		)
		.toBeVisible();

	// Switch to Forecast Mode -> cross-mode preview
	await forecastRadio.click();
	await expect.element(forecastRadio).toBeChecked();
	await expect
		.element(
			preview.getByText(/Drops Credit Card Payment Categories.*Targets/i),
		)
		.toBeVisible();
	await expect
		.element(preview.getByText(/Paycheck, Interest & Dividends, Other Income/i))
		.toBeVisible();
	await expect
		.element(preview.getByText(/stay archived in Household/i))
		.toBeVisible();

	await expect
		.element(preview.getByText(/Suggests a Flex Bucket/i))
		.toBeVisible();
	await expect
		.element(preview.getByRole("note"))
		.toMatchTextContent("No Goals are created for you");
	await expect
		.element(dialog.getByRole("button", { name: "Next" }))
		.toBeVisible();
	await expect
		.element(dialog.getByRole("button", { name: "Create Fresh Budget" }))
		.not.toBeInTheDocument();
});

it("reviews suggested Flex Buckets before a Zero-Based to Forecast Fresh Start and submits the edited choices", async () => {
	const converted: BudgetSummary = {
		id: "fresh-forecast",
		name: "Household Forecast",
		currency: "USD",
		mode: "forecast",
		timezone: "UTC",
		role: "owner",
	};
	const suggestions: FlexBucketSuggestion[] = [
		{
			categoryId: "rent",
			name: "Rent",
			groupName: "Bills",
			suggestedBucket: "fixed",
		},
		{
			categoryId: "insurance",
			name: "Insurance",
			groupName: "Bills",
			suggestedBucket: "non_monthly",
		},
		{
			categoryId: "car-payment",
			name: "Car Payment",
			groupName: "Bills",
			suggestedBucket: "fixed",
		},
		{
			categoryId: "dining",
			name: "Dining",
			groupName: "Everyday",
			suggestedBucket: "flex",
		},
	];
	const budgets = [original];
	const mutations = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (!init?.method && url === "/api/budgets")
				return Response.json(budgets);
			if (!init?.method && url === memberUrl) return Response.json([owner]);
			if (url === tagsUrl && (!init?.method || init.method === "GET"))
				return Response.json([]);
			if (url === dashboardPrefsUrl && (!init?.method || init.method === "GET"))
				return defaultDashboardPrefs();
			if (
				!init?.method &&
				url === "/api/budgets/original/fresh-start/flex-bucket-suggestions"
			)
				return Response.json(suggestions);
			if (
				url === "/api/budgets/original/fresh-start" &&
				init?.method === "POST"
			) {
				mutations(JSON.parse(String(init.body)));
				budgets.push(converted);
				return Response.json(converted, { status: 201 });
			}
			throw new Error(`Unexpected request ${url}`);
		}),
	);

	const { router } = await renderSettings();
	await page.getByRole("button", { name: "Fresh Start" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabelText("New Budget Name").fill(converted.name);
	await dialog.getByLabelText("Start Month").fill("2026-07");
	await dialog.getByRole("radio", { name: /Forecast Mode/ }).click();
	await dialog.getByRole("button", { name: "Next" }).click();

	const review = dialog.getByRole("region", { name: "Flex Buckets" });
	const bucketFor = (name: string) =>
		review.getByRole("combobox", { name: `Flex Bucket for ${name}` });
	const shownBucket = (name: string) =>
		expect.poll(() => bucketFor(name).element().textContent);
	await shownBucket("Rent").toMatch(/^Fixed\b/);
	await shownBucket("Insurance").toMatch(/^Non-Monthly\b/);
	await shownBucket("Car Payment").toMatch(/^Fixed\b/);
	await shownBucket("Dining").toMatch(/^Flex\b/);

	await bucketFor("Dining").click();
	await page.getByRole("option", { name: "Non-Monthly" }).click();
	await shownBucket("Dining").toMatch(/^Non-Monthly\b/);

	await dialog.getByRole("button", { name: "Back" }).click();
	await expect
		.element(dialog.getByLabelText("New Budget Name"))
		.toHaveValue(converted.name);
	await dialog.getByRole("button", { name: "Next" }).click();
	await shownBucket("Dining").toMatch(/^Non-Monthly\b/);

	await dialog.getByRole("button", { name: "Create Fresh Budget" }).click();
	await expect
		.element(page.getByRole("heading", { name: "Budget" }))
		.toBeVisible();
	expect(mutations).toHaveBeenCalledExactlyOnceWith({
		name: converted.name,
		month: "2026-07",
		mode: "forecast",
		flexBuckets: {
			rent: "fixed",
			insurance: "non_monthly",
			"car-payment": "fixed",
			dining: "non_monthly",
		},
	});
	expect(router.state.location.pathname).toBe("/budgets/fresh-forecast");
});

it("reviews starting Rollover balances before a Forecast to Forecast Fresh Start, fills current balances, and submits the edits", async () => {
	const forecastOriginal: BudgetSummary = { ...original, mode: "forecast" };
	const fresh: BudgetSummary = {
		...forecastOriginal,
		id: "fresh-forecast",
		name: "Household 2027",
	};
	const balances: FreshStartRolloverBalance[] = [
		{
			target: { kind: "category", categoryId: "travel" },
			name: "Travel",
			groupName: "Living",
			currentBalance: 120000,
		},
		{
			target: { kind: "category", categoryId: "dining" },
			name: "Dining",
			groupName: "Living",
			currentBalance: -4000,
		},
		{
			target: { kind: "category_group", groupId: "kids" },
			name: "Kids",
			groupName: "Kids",
			currentBalance: 7500,
		},
		{
			target: { kind: "flex_budget" },
			name: "Flex Budget",
			groupName: null,
			currentBalance: 3000,
		},
	];
	const budgets = [forecastOriginal];
	const mutations = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (!init?.method && url === "/api/budgets")
				return Response.json(budgets);
			if (!init?.method && url === memberUrl) return Response.json([owner]);
			if (url === tagsUrl && (!init?.method || init.method === "GET"))
				return Response.json([]);
			if (url === dashboardPrefsUrl && (!init?.method || init.method === "GET"))
				return defaultDashboardPrefs();
			if (
				!init?.method &&
				url ===
					"/api/budgets/original/fresh-start/rollover-balances?month=2026-12"
			)
				return Response.json(balances);
			if (
				url === "/api/budgets/original/fresh-start" &&
				init?.method === "POST"
			) {
				mutations(JSON.parse(String(init.body)));
				budgets.push(fresh);
				return Response.json(fresh, { status: 201 });
			}
			throw new Error(`Unexpected request ${url}`);
		}),
	);

	const { router } = await renderSettings();
	await page.getByRole("button", { name: "Fresh Start" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabelText("New Budget Name").fill(fresh.name);
	await dialog.getByLabelText("Start Month").fill("2026-12");
	await dialog.getByRole("button", { name: "Next" }).click();

	const review = dialog.getByRole("region", { name: "Rollover balances" });
	const balanceFor = (name: string) =>
		review.getByRole("textbox", { name: `Starting balance for ${name}` });
	for (const name of ["Travel", "Dining", "Kids", "Flex Budget"]) {
		await expect.element(balanceFor(name)).toHaveValue("0.00");
	}
	await expect.element(review.getByText(/Current: \$1,200\.00/)).toBeVisible();
	await expect.element(review.getByText(/Current: -\$40\.00/)).toBeVisible();

	await review.getByRole("button", { name: "Use current balances" }).click();
	await expect.element(balanceFor("Travel")).toHaveValue("1200.00");
	await expect.element(balanceFor("Dining")).toHaveValue("-40.00");
	await expect.element(balanceFor("Kids")).toHaveValue("75.00");
	await expect.element(balanceFor("Flex Budget")).toHaveValue("30.00");
	await balanceFor("Dining").fill("0");

	await dialog.getByRole("button", { name: "Create Fresh Budget" }).click();
	await expect
		.element(page.getByRole("heading", { name: "Budget" }))
		.toBeVisible();
	expect(mutations).toHaveBeenCalledExactlyOnceWith({
		name: fresh.name,
		month: "2026-12",
		mode: "forecast",
		rolloverStartingBalances: {
			"category:travel": 120000,
			"category:dining": 0,
			"category_group:kids": 7500,
			flex_budget: 3000,
		},
	});
	expect(router.state.location.pathname).toBe("/budgets/fresh-forecast");
});

describe("Fresh Start's Investment Accounts review step", () => {
	const investmentAccounts: FreshStartInvestmentAccount[] = [
		{
			accountId: "ira",
			name: "Roth IRA",
			valuationMode: "holdings",
			holdingsCount: 2,
			cashSettlementBalance: 25_000,
			openingBalance: 0,
		},
		{
			accountId: "hsa",
			name: "HSA",
			valuationMode: "holdings",
			holdingsCount: 1,
			cashSettlementBalance: 0,
			openingBalance: 0,
		},
		{
			accountId: "401k",
			name: "Old 401k",
			valuationMode: "balance_only",
			holdingsCount: 0,
			cashSettlementBalance: 0,
			openingBalance: 1_500_000,
		},
	];

	function stubFreshStart(mode: BudgetMode) {
		const mutations = vi.fn();
		const budgets: BudgetSummary[] = [{ ...original, mode }];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init?: RequestInit) => {
				if (!init?.method) {
					if (url === "/api/budgets") return Response.json(budgets);
					if (url === memberUrl) return Response.json([owner]);
					if (url === tagsUrl) return Response.json([]);
					if (url.includes("/fresh-start/")) return Response.json([]);
				}
				if (url === dashboardPrefsUrl) return defaultDashboardPrefs(mode);
				if (
					url === "/api/budgets/original/fresh-start" &&
					init?.method === "POST"
				) {
					mutations(JSON.parse(String(init.body)));
					const fresh = { ...budgets[0], id: "fresh", name: "Fresh" };
					budgets.push(fresh);
					return Response.json(fresh, { status: 201 });
				}
				throw new Error(`Unexpected request ${url}`);
			}),
		);
		return mutations;
	}

	const modes = ["zero_based", "forecast"] as const;
	it.each(modes.flatMap((from) => modes.map((to) => ({ from, to }))))(
		"summarizes what carries over before creating the budget, $from → $to",
		async ({ from, to }) => {
			const mutations = stubFreshStart(from);
			await renderSettings({ investmentAccounts });
			await page.getByRole("button", { name: "Fresh Start" }).click();
			const dialog = page.getByRole("dialog");
			await dialog
				.getByRole("radio", {
					name: to === "forecast" ? /Forecast Mode/ : /Zero-Based Mode/,
				})
				.click();
			await dialog.getByRole("button", { name: "Next" }).click();
			// Into Forecast Mode, that mode's own review step comes first.
			if (to === "forecast")
				await dialog.getByRole("button", { name: "Next" }).click();

			const review = dialog.getByRole("region", {
				name: "Investment Accounts",
			});
			await expect
				.poll(() =>
					review
						.getByRole("listitem")
						.elements()
						.map((row) =>
							[...row.querySelectorAll("p")].map((p) => p.textContent),
						),
				)
				.toEqual([
					["Roth IRA", "Holdings · 2 Holdings · $250.00 cash settlement"],
					["HSA", "Holdings · 1 Holding · $0.00 cash settlement"],
					["Old 401k", "Balance Only · $15,000.00 opening balance"],
				]);
			await expect
				.element(
					review.getByText(
						/Investment Transactions and Account Balance Snapshots stay archived in Household/,
					),
				)
				.toBeVisible();
			expect(mutations).not.toHaveBeenCalled();

			await dialog.getByRole("button", { name: "Create Fresh Budget" }).click();
			await expect
				.element(page.getByRole("heading", { name: "Budget" }))
				.toBeVisible();
			expect(mutations).toHaveBeenCalledOnce();
		},
	);

	it("masks the amounts, not the Holding counts, while Hide Amounts is on", async () => {
		stubFreshStart("zero_based");
		stubAmountsWorkspaceFetch(
			globalThis.fetch as (
				url: string,
				init?: RequestInit,
			) => Promise<Response>,
		);
		await renderSettings({ investmentAccounts });
		await page.getByRole("button", { name: "Hide Amounts" }).click();
		await page.getByRole("button", { name: "Fresh Start" }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByRole("button", { name: "Next" }).click();

		const review = dialog.getByRole("region", { name: "Investment Accounts" });
		await expect
			.element(
				review.getByText("Holdings · 2 Holdings · •••••• cash settlement"),
			)
			.toBeVisible();
		await expect
			.element(review.getByText("Balance Only · •••••• opening balance"))
			.toBeVisible();
		expect(review.element().textContent).not.toMatch(/250|15,000|\$/);
	});

	it("reports accounts that could not be loaded instead of skipping the step", async () => {
		stubFreshStart("zero_based");
		const stubbed = globalThis.fetch;
		await renderSettings();
		vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
			url === investmentAccountsUrl
				? Promise.resolve(new Response(null, { status: 500 }))
				: stubbed(url, init),
		);
		await page.getByRole("button", { name: "Fresh Start" }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByRole("button", { name: "Next" }).click();
		await expect
			.element(dialog.getByRole("alert"))
			.toHaveTextContent("Failed to load Investment Accounts");
	});
});

it("defaults Fresh Start to Forecast Mode for Forecast budgets and previews conversion to Zero-Based Mode", async () => {
	const forecastOriginal: BudgetSummary = {
		...original,
		mode: "forecast",
	};
	const converted: BudgetSummary = {
		id: "fresh-zb",
		name: "Household Zero-Based",
		currency: "USD",
		mode: "zero_based",
		timezone: "UTC",
		role: "owner",
	};
	const budgets = [forecastOriginal];
	const mutations = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (!init?.method && url === "/api/budgets")
				return Response.json(budgets);
			if (!init?.method && url === memberUrl) return Response.json([owner]);
			if (url === tagsUrl && (!init?.method || init.method === "GET"))
				return Response.json([]);
			if (url === dashboardPrefsUrl && (!init?.method || init.method === "GET"))
				return defaultDashboardPrefs();
			if (
				url === "/api/budgets/original/fresh-start" &&
				init?.method === "POST"
			) {
				mutations(JSON.parse(String(init.body)));
				budgets.push(converted);
				return Response.json(converted, { status: 201 });
			}
			throw new Error(`Unexpected request ${url}`);
		}),
	);

	const { router } = await renderSettings();
	await page.getByRole("button", { name: "Fresh Start" }).click();
	const dialog = page.getByRole("dialog");

	const zeroBasedRadio = dialog.getByRole("radio", {
		name: /Zero-Based Mode/,
	});
	const forecastRadio = dialog.getByRole("radio", {
		name: /Forecast Mode/,
	});
	await expect.element(forecastRadio).toBeChecked();
	await expect.element(zeroBasedRadio).not.toBeChecked();

	const preview = dialog.getByRole("region", { name: "Conversion preview" });

	// Same-mode Forecast preview, followed by the Rollover balances step
	await expect
		.element(
			preview.getByText(
				/^Active Save Up and Pay Down Goals with their Fund Allocations/,
			),
		)
		.toBeVisible();
	await expect
		.element(preview.getByText(/archived Goals.*stay archived in Household/))
		.toBeVisible();
	await expect.element(preview.getByRole("note")).not.toBeInTheDocument();
	await expect
		.element(preview.getByText(/^Saved Reports\..*closed accounts/))
		.toBeVisible();
	await expect
		.element(preview.getByText(/Income Category Groups and Categories/i))
		.toBeVisible();
	await expect
		.element(dialog.getByRole("button", { name: "Next" }))
		.toBeVisible();

	// Switch to Zero-Based Mode -> cross-mode preview with no review step
	await zeroBasedRadio.click();
	await expect.element(zeroBasedRadio).toBeChecked();
	await expect
		.element(preview.getByRole("note"))
		.toMatchTextContent(
			"Goals and Fund Allocations stay archived in Household.",
		);
	await expect
		.element(preview.getByText(/^Active Save Up and Pay Down Goals/))
		.not.toBeInTheDocument();
	await expect
		.element(dialog.getByRole("button", { name: "Next" }))
		.not.toBeInTheDocument();
	await expect
		.element(
			preview.getByText(
				/Flex Bucket and income Category filters.*Saved Reports/,
			),
		)
		.toBeVisible();
	await expect
		.element(preview.getByText(/Drops Income Category Groups/i))
		.toBeVisible();
	await expect
		.element(
			preview.getByText(
				/Credit Card Payment Categories for open credit card Budget Accounts/i,
			),
		)
		.toBeVisible();
	await expect
		.element(
			preview.getByText(
				/Positive cash opening balances route to Ready to Assign/i,
			),
		)
		.toBeVisible();

	await dialog.getByLabelText("New Budget Name").fill(converted.name);
	await dialog.getByLabelText("Start Month").fill("2026-08");
	await dialog.getByRole("button", { name: "Create Fresh Budget" }).click();

	await expect
		.element(page.getByRole("heading", { name: "Budget" }))
		.toBeVisible();
	expect(mutations).toHaveBeenCalledExactlyOnceWith({
		name: converted.name,
		month: "2026-08",
		mode: "zero_based",
	});
	expect(router.state.location.pathname).toBe("/budgets/fresh-zb");
});

it("lets owners add, change and remove members and preserves server feedback", async () => {
	const sam: BudgetMemberDto = {
		...owner,
		id: "s",
		userId: "user-s",
		name: "Sam",
		email: "sam@example.com",
		role: "editor",
	};
	let members = [owner];
	const memberMutations = vi.fn();
	const fetchMembers = vi.fn(async (url: string, init?: RequestInit) => {
		if (!init?.method && url === "/api/budgets")
			return Response.json([original]);
		if (!init?.method && url === memberUrl) return Response.json(members);
		if (url === tagsUrl && (!init?.method || init.method === "GET"))
			return Response.json([]);
		if (url === dashboardPrefsUrl && (!init?.method || init.method === "GET"))
			return defaultDashboardPrefs();
		const body = init?.body ? JSON.parse(String(init.body)) : undefined;
		memberMutations(url, init?.method, body);
		if (url === memberUrl && init?.method === "POST") {
			if (body.email !== sam.email)
				return Response.json({ error: "User not found" }, { status: 404 });
			members = [owner, { ...sam, role: body.role }];
			return Response.json(members[1], { status: 201 });
		}
		if (url === `${memberUrl}/o`)
			return Response.json(
				{
					error:
						init?.method === "DELETE"
							? "Cannot remove the last owner"
							: "Cannot demote the last owner",
				},
				{ status: 409 },
			);
		if (url === `${memberUrl}/s` && init?.method === "PATCH") {
			members = [owner, { ...sam, role: body.role }];
			return Response.json({ ok: true });
		}
		if (url === `${memberUrl}/s` && init?.method === "DELETE") {
			members = [owner];
			return Response.json({ ok: true });
		}
		throw new Error(`Unexpected request ${url}`);
	});
	vi.stubGlobal("fetch", fetchMembers);
	await renderSettings();
	const caseyRole = page.getByRole("combobox", { name: /Role for Casey/ });
	const removeCasey = page.getByRole("button", { name: /Remove Casey/ });
	await removeCasey.click();
	await expect
		.element(page.getByRole("alert"))
		.toHaveTextContent("Cannot remove the last owner");
	await caseyRole.click();
	await page.getByRole("option", { name: "Viewer" }).click();
	await expect
		.element(page.getByRole("alert"))
		.toHaveTextContent("Cannot demote the last owner");
	await expect.element(caseyRole).toMatchTextContent(/Owner/);
	const email = page.getByLabelText("Email address");
	await email.fill("missing@example.com");
	await page.getByRole("button", { name: "Add Member" }).click();
	await expect
		.element(page.getByRole("alert"))
		.toHaveTextContent("No registered user found with that email address.");
	await email.fill(sam.email);
	await page.getByRole("combobox", { name: "Role", exact: true }).click();
	await page.getByRole("option", { name: "Editor" }).click();
	await page.getByRole("button", { name: "Add Member" }).click();
	const samRole = page.getByRole("combobox", { name: /Role for Sam/ });
	await expect.element(samRole).toMatchTextContent(/Editor/);
	await samRole.click();
	await page.getByRole("option", { name: "Viewer" }).click();
	await expect.element(samRole).toMatchTextContent(/Viewer/);
	await page.getByRole("button", { name: /Remove Sam/ }).click();
	await expect.element(page.getByText(sam.email)).not.toBeInTheDocument();
	expect(memberMutations).toHaveBeenCalledWith(memberUrl, "POST", {
		email: sam.email,
		role: "editor",
	});
	expect(memberMutations).toHaveBeenCalledWith(`${memberUrl}/s`, "PATCH", {
		role: "viewer",
	});
	expect(memberMutations).toHaveBeenCalledWith(
		`${memberUrl}/s`,
		"DELETE",
		undefined,
	);
	expect(
		fetchMembers.mock.calls.filter(([url]) => url === "/api/budgets"),
	).toHaveLength(4);
});

it("returns to all budgets when one of two owners removes themselves", async () => {
	const coOwner: BudgetMemberDto = {
		...owner,
		id: "co-owner",
		userId: "user-co-owner",
		name: "Sam",
		email: "sam@example.com",
	};
	const refreshBudgets = Promise.withResolvers<void>();
	let removed = false;
	const fetchMembers = vi.fn((url: string, init?: RequestInit) => {
		if (url === "/api/budgets") {
			return removed
				? refreshBudgets.promise.then(() => Response.json([]))
				: Promise.resolve(Response.json([original]));
		}
		if (url === memberUrl) {
			return Promise.resolve(
				removed
					? Response.json({ error: "Forbidden" }, { status: 403 })
					: Response.json([owner, coOwner]),
			);
		}
		if (url === tagsUrl) return Promise.resolve(Response.json([]));
		if (url === dashboardPrefsUrl)
			return Promise.resolve(defaultDashboardPrefs());
		if (url === `${memberUrl}/${owner.id}` && init?.method === "DELETE") {
			removed = true;
			return Promise.resolve(Response.json({ ok: true }));
		}
		throw new Error(`Unexpected request ${url}`);
	});
	vi.stubGlobal("fetch", fetchMembers);
	const { router, client } = await renderSettings();
	try {
		await expect.element(page.getByText(coOwner.email)).toBeVisible();
		await page.getByRole("button", { name: /Remove Casey/ }).click();
		await expect
			.element(page.getByRole("heading", { name: "All Budgets" }))
			.toBeVisible();
		expect(router.state.location.pathname).toBe("/");
		expect(removed).toBe(true);
	} finally {
		refreshBudgets.resolve();
	}
	await expect.poll(() => client.getQueryData(["budgets"])).toEqual([]);
});

it.each(["viewer", "editor"] as const)(
	"enforces %s role access and leaves the read-only member list visible",
	async (role: BudgetRole) => {
		let budget = { ...original, role };
		const changes = vi.fn();
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init?: RequestInit) => {
				if (url === "/api/budgets") return Response.json([budget]);
				if (url === memberUrl) return Response.json([owner]);
				if (url === tagsUrl) return Response.json([]);
				if (url === dashboardPrefsUrl) return defaultDashboardPrefs();
				if (url === "/api/budgets/original" && init?.method === "PATCH") {
					const input = JSON.parse(String(init.body));
					changes(input);
					budget = { ...budget, ...input };
					return Response.json(budget);
				}
				throw new Error(`Unexpected request ${url}`);
			}),
		);
		await renderSettings();
		await expect
			.element(page.getByText("Only owners can manage sharing."))
			.toBeVisible();
		await expect.element(page.getByText(owner.email)).toBeVisible();
		await expect
			.element(
				page.getByRole("button", {
					name: /Fresh Start|Delete Budget|Add Member|Remove Casey|Create invite link|Transfer Ownership/,
				}),
			)
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("heading", { name: "Invite link" }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: "Leave Budget" }))
			.toBeEnabled();
		await expect
			.element(page.getByRole("combobox", { name: /Role for Casey/ }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("button", { name: "Backup (JSON)" }))
			.toBeEnabled();
		const name = page.getByLabelText("Budget Name");
		const currency = page.getByRole("combobox", { name: "Currency" });
		const timezone = page.getByRole("combobox", { name: "Timezone" });
		const save = page.getByRole("button", { name: "Save Changes" });
		await expect
			.element(page.getByText("Zero-Based Mode", { exact: true }))
			.toBeVisible();
		await expect
			.element(
				page.getByRole("link", {
					name: "Want to switch modes? Use Fresh Start",
				}),
			)
			.not.toBeInTheDocument();
		await expect.element(timezone).toBeDisabled();
		await expect.element(timezone).toMatchTextContent(/UTC/);
		if (role === "viewer") {
			await expect.element(name).toBeDisabled();
			await expect.element(currency).toBeDisabled();
			await expect.element(save).toBeDisabled();
			expect(changes).not.toHaveBeenCalled();
		} else {
			await name.fill("Edited Household");
			await currency.click();
			await page.getByRole("option", { name: "EUR — Euro (€)" }).click();
			await save.click();
			await expect.element(page.getByText("Settings saved.")).toBeVisible();
			expect(changes).toHaveBeenCalledExactlyOnceWith({
				name: "Edited Household",
				currency: "EUR",
			});
		}
	},
);

it("requires the exact budget name before deleting and returns to the dashboard", async () => {
	let budgets = [original];
	const deleted = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (url === "/api/budgets") return Response.json(budgets);
			if (url === memberUrl) return Response.json([owner]);
			if (url === tagsUrl) return Response.json([]);
			if (url === dashboardPrefsUrl) return defaultDashboardPrefs();
			if (url === "/api/budgets/original" && init?.method === "DELETE") {
				deleted();
				budgets = [];
				return Response.json({ ok: true });
			}
			throw new Error(`Unexpected request ${url}`);
		}),
	);
	const { router } = await renderSettings();
	await page
		.getByRole("button", { name: "Delete Budget", exact: true })
		.click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabelText("Budget Name").fill("household");
	const confirm = dialog.getByRole("button", {
		name: "Permanently Delete Budget",
	});
	await expect.element(confirm).toBeDisabled();
	await dialog.getByLabelText("Budget Name").fill(original.name);
	await confirm.click();
	await expect
		.element(page.getByRole("heading", { name: "All Budgets" }))
		.toBeVisible();
	expect(deleted).toHaveBeenCalledOnce();
	expect(router.state.location.pathname).toBe("/");
});

it("downloads each export format with its server-provided filename", async () => {
	const budget = { ...original, role: "viewer" };
	const downloads = vi.fn();
	const anchorClick = vi
		.spyOn(HTMLAnchorElement.prototype, "click")
		.mockImplementation(function (this: HTMLAnchorElement) {
			downloads(this.download);
		});
	const exports = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			if (url === "/api/budgets") return Response.json([budget]);
			if (url === memberUrl) return Response.json([owner]);
			if (url === tagsUrl) return Response.json([]);
			if (url === dashboardPrefsUrl) return defaultDashboardPrefs();
			if (url.startsWith("/api/budgets/original/exports?format=")) {
				const format = url.split("=")[1];
				exports(format);
				return new Response("original budget data", {
					headers: {
						"Content-Disposition": `attachment; filename="openbudget.${format}"`,
					},
				});
			}
			throw new Error(`Unexpected request ${url}`);
		}),
	);
	try {
		await renderSettings();
		await page.getByRole("button", { name: "Transactions (CSV)" }).click();
		await page
			.getByRole("button", { name: "Budget Assignments (CSV)" })
			.click();
		await page.getByRole("button", { name: "Backup (JSON)" }).click();
		await expect
			.poll(() => downloads.mock.calls.map(([filename]) => filename))
			.toEqual([
				"openbudget.csv",
				"openbudget.assignments-csv",
				"openbudget.json",
			]);
		expect(exports.mock.calls.map(([format]) => format)).toEqual([
			"csv",
			"assignments-csv",
			"json",
		]);
	} finally {
		anchorClick.mockRestore();
	}
});

it("describes the JSON backup as metadata-only and names what it leaves out", async () => {
	stubAmountsWorkspaceFetch(async (url) => {
		if (url === "/api/budgets") return Response.json([original]);
		if (url === memberUrl) return Response.json([owner]);
		if (url === tagsUrl) return Response.json([]);
		if (url === dashboardPrefsUrl) return defaultDashboardPrefs();
		throw new Error(`Unexpected request ${url}`);
	});
	await renderSettings();
	await expect
		.element(page.getByText(/metadata-only backup/i))
		.toMatchTextContent(
			/secrets, Bank Connections, memberships and binary Attachments/,
		);
});

it("disables every download button while Hide Amounts is enabled", async () => {
	stubAmountsWorkspaceFetch(async (url) => {
		if (url === "/api/budgets") return Response.json([original]);
		if (url === memberUrl) return Response.json([owner]);
		if (url === tagsUrl) return Response.json([]);
		if (url === dashboardPrefsUrl) return defaultDashboardPrefs();
		throw new Error(`Unexpected request ${url}`);
	});
	await renderSettings();
	const toggle = page.getByRole("button", { name: "Hide Amounts" });
	const transactions = page.getByRole("button", { name: "Transactions (CSV)" });
	const assignments = page.getByRole("button", {
		name: "Budget Assignments (CSV)",
	});
	const backup = page.getByRole("button", {
		name: "Backup (JSON)",
	});
	await expect.element(transactions).toBeEnabled();
	await toggle.click();
	await expect.element(transactions).toBeDisabled();
	await expect.element(assignments).toBeDisabled();
	await expect.element(backup).toBeDisabled();
	await toggle.click();
	await expect.element(transactions).toBeEnabled();
	await expect.element(assignments).toBeEnabled();
	await expect.element(backup).toBeEnabled();
});

it.each([
	{ mode: "zero_based" as const, label: "Zero-Based Mode" },
	{ mode: "forecast" as const, label: "Forecast Mode" },
])(
	"displays $label as a read-only badge and directs owners to Fresh Start via the helper link",
	async ({ mode, label }) => {
		const budget: BudgetSummary = { ...original, mode };
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) => {
				if (url === "/api/budgets") return Response.json([budget]);
				if (url === memberUrl) return Response.json([owner]);
				if (url === tagsUrl) return Response.json([]);
				if (url === dashboardPrefsUrl) return defaultDashboardPrefs();
				throw new Error(`Unexpected request ${url}`);
			}),
		);
		await renderSettings();
		await expect.element(page.getByText("Budget Mode")).toBeVisible();
		await expect.element(page.getByText(label, { exact: true })).toBeVisible();
		const helperLink = page.getByRole("link", {
			name: "Want to switch modes? Use Fresh Start",
		});
		await expect.element(helperLink).toBeVisible();
		await expect.element(helperLink).toHaveAttribute("href", "#fresh-start");
		expect(document.getElementById("fresh-start")).not.toBeNull();
		await expect
			.element(page.getByRole("button", { name: "Fresh Start" }))
			.toBeVisible();
	},
);

it("lets owners update the budget timezone and reflects the saved value", async () => {
	let budget: BudgetSummary = { ...original, timezone: "UTC" };
	const changes = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (!init?.method && url === "/api/budgets")
				return Response.json([budget]);
			if (!init?.method && url === memberUrl) return Response.json([owner]);
			if (url === tagsUrl && (!init?.method || init.method === "GET"))
				return Response.json([]);
			if (url === dashboardPrefsUrl && (!init?.method || init.method === "GET"))
				return defaultDashboardPrefs();
			if (url === "/api/budgets/original" && init?.method === "PATCH") {
				const input = JSON.parse(String(init.body));
				changes(input);
				budget = { ...budget, ...input };
				return Response.json(budget);
			}
			throw new Error(`Unexpected request ${url}`);
		}),
	);
	await renderSettings();
	const timezone = page.getByRole("combobox", { name: "Timezone" });
	await expect.element(timezone).toBeEnabled();
	await expect.element(timezone).toMatchTextContent(/UTC/);
	await timezone.click();
	await page
		.getByRole("option", { name: "America/New_York", exact: true })
		.click();
	await page.getByRole("button", { name: "Save Changes" }).click();
	await expect.element(page.getByText("Settings saved.")).toBeVisible();
	await expect.element(timezone).toMatchTextContent(/America\/New_York/);
	expect(changes).toHaveBeenCalledExactlyOnceWith({
		timezone: "America/New_York",
	});
});

it("opens the Payees workspace from Budget Settings", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			if (url === "/api/budgets")
				return Response.json([{ ...original, role: "viewer" }]);
			if (url === memberUrl) return Response.json([owner]);
			if (url === tagsUrl) return Response.json([]);
			if (url === dashboardPrefsUrl) return defaultDashboardPrefs();
			throw new Error(`Unexpected request ${url}`);
		}),
	);
	const { router } = await renderSettings();

	await page.getByRole("link", { name: "Manage Payees" }).click();

	await expect
		.element(page.getByRole("heading", { name: "Payees Workspace" }))
		.toBeVisible();
	expect(router.state.location.pathname).toBe(
		"/budgets/original/settings/payees",
	);
});

it("opens Transaction Rules from Budget Settings", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			if (url === "/api/budgets")
				return Response.json([{ ...original, role: "viewer" }]);
			if (url === memberUrl) return Response.json([owner]);
			if (url === tagsUrl) return Response.json([]);
			if (url === dashboardPrefsUrl) return defaultDashboardPrefs();
			throw new Error(`Unexpected request ${url}`);
		}),
	);
	const { router } = await renderSettings();

	await page.getByRole("link", { name: "Manage Rules" }).click();

	await expect
		.element(page.getByRole("heading", { name: "Rules Workspace" }))
		.toBeVisible();
	expect(router.state.location.pathname).toBe(
		"/budgets/original/settings/rules",
	);
});

it.each(["owner", "editor", "viewer"] as const)(
	"lets %s open Bank Sync from Budget Settings",
	async (role) => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) => {
				if (url === "/api/budgets")
					return Response.json([{ ...original, role }]);
				if (url === memberUrl) return Response.json([owner]);
				if (url === tagsUrl) return Response.json([]);
				if (url === dashboardPrefsUrl) return defaultDashboardPrefs();
				throw new Error(`Unexpected request ${url}`);
			}),
		);
		const { router } = await renderSettings();

		await page.getByRole("link", { name: "Manage Bank Sync" }).click();

		await expect
			.element(page.getByRole("heading", { name: "Bank Sync Workspace" }))
			.toBeVisible();
		expect(router.state.location.pathname).toBe(
			"/budgets/original/settings/bank-sync",
		);
	},
);

it.each(["owner", "editor", "viewer"] as const)(
	"lets %s open Market Data from Budget Settings",
	async (role) => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) => {
				if (url === "/api/budgets")
					return Response.json([{ ...original, role }]);
				if (url === memberUrl) return Response.json([owner]);
				if (url === tagsUrl) return Response.json([]);
				if (url === dashboardPrefsUrl) return defaultDashboardPrefs();
				throw new Error(`Unexpected request ${url}`);
			}),
		);
		const { router } = await renderSettings();

		await page.getByRole("link", { name: "Manage Market Data" }).click();

		await expect
			.element(page.getByRole("heading", { name: "Market Data Workspace" }))
			.toBeVisible();
		expect(router.state.location.pathname).toBe(
			"/budgets/original/settings/market-data",
		);
	},
);

it("offers Reset account Member Attribution to Shared on a solo Budget when showAttributionOnSolo is enabled", async () => {
	const soloWithAttribution: BudgetSummary = {
		...original,
		showAttributionOnSolo: true,
	};
	const fresh: BudgetSummary = {
		...soloWithAttribution,
		id: "fresh-solo",
		name: "Solo Reset",
	};
	const budgets = [soloWithAttribution];
	const mutations = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (!init?.method && url === "/api/budgets")
				return Response.json(budgets);
			if (!init?.method && url === memberUrl) return Response.json([owner]);
			if (url === tagsUrl && (!init?.method || init.method === "GET"))
				return Response.json([]);
			if (url === dashboardPrefsUrl && (!init?.method || init.method === "GET"))
				return defaultDashboardPrefs();
			if (
				url === "/api/budgets/original/fresh-start" &&
				init?.method === "POST"
			) {
				mutations(JSON.parse(String(init.body)));
				budgets.push(fresh);
				return Response.json(fresh, { status: 201 });
			}
			throw new Error(`Unexpected request ${url}`);
		}),
	);

	await renderSettings();
	await page.getByRole("button", { name: "Fresh Start" }).click();
	const dialog = page.getByRole("dialog");
	const reset = dialog.getByRole("checkbox", {
		name: "Reset account Member Attribution to Shared",
	});
	await expect.element(reset).toBeVisible();
	await expect
		.element(
			dialog.getByText("Each open account keeps its Member Attribution."),
		)
		.toBeVisible();
	await reset.click();
	await expect
		.element(dialog.getByText(/Saved Reports lose their filters for members/))
		.toBeVisible();
	await dialog.getByLabelText("New Budget Name").fill(fresh.name);
	await dialog.getByLabelText("Start Month").fill("2026-09");
	await dialog.getByRole("button", { name: "Create Fresh Budget" }).click();

	await expect
		.element(page.getByRole("heading", { name: "Budget" }))
		.toBeVisible();
	expect(mutations).toHaveBeenCalledExactlyOnceWith({
		name: fresh.name,
		month: "2026-09",
		mode: "zero_based",
		resetMemberAttribution: true,
	});
});

it("persists an Owner's landing tab override across reloads, applies it on /budgets/$budgetId, and resets to mode defaults", async () => {
	let stored: DashboardPreferences =
		getDefaultDashboardPreferences("zero_based");
	const writes = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (url === "/api/budgets") return Response.json([original]);
			if (url === memberUrl) return Response.json([owner]);
			if (url === tagsUrl) return Response.json([]);
			if (url === dashboardPrefsUrl && (!init?.method || init.method === "GET"))
				return Response.json(stored);
			if (url === dashboardPrefsUrl && init?.method === "PUT") {
				const body = JSON.parse(String(init.body));
				writes("PUT", body);
				stored = normalizeDashboardPreferences(
					{ ...stored, ...body },
					"zero_based",
				);
				return Response.json(stored);
			}
			if (url === `${dashboardPrefsUrl}/reset` && init?.method === "POST") {
				writes("POST", "reset");
				stored = getDefaultDashboardPreferences("zero_based");
				return Response.json(stored);
			}
			throw new Error(`Unexpected request ${url}`);
		}),
	);

	const firstRender = await renderSettings({ useLandingResolver: true });
	const landingTab = page.getByRole("combobox", {
		name: "Default Landing Tab",
	});
	await expect.element(landingTab).toMatchTextContent(/Auto \(Budget\)/);

	await landingTab.click();
	await page.getByRole("option", { name: "Reports", exact: true }).click();
	await expect.element(page.getByText("Landing tab saved.")).toBeVisible();
	await expect.element(landingTab).toMatchTextContent(/Reports/);
	expect(writes).toHaveBeenCalledWith("PUT", { defaultLandingTab: "reports" });

	// Simulate a fresh reload on Settings and confirm Reports persisted.
	await firstRender.unmount();
	firstRender.router.history.destroy();
	const reloaded = await renderSettings({ useLandingResolver: true });
	await expect
		.element(page.getByRole("combobox", { name: "Default Landing Tab" }))
		.toMatchTextContent(/Reports/);

	// Opening /budgets/original now lands on Reports instead of Zero-Based's Budget default.
	await reloaded.router.navigate({
		to: "/budgets/$budgetId",
		params: { budgetId: "original" },
	});
	await expect
		.element(page.getByRole("heading", { name: "Reports Workspace" }))
		.toBeVisible();
	expect(reloaded.router.state.location.pathname).toBe(
		"/budgets/original/reports",
	);

	// Navigate back to Settings and reset to mode defaults.
	await reloaded.router.navigate({
		to: "/budgets/$budgetId/settings",
		params: { budgetId: "original" },
	});
	await page.getByRole("button", { name: "Reset to Mode Defaults" }).click();
	await expect
		.element(page.getByText("Dashboard preferences reset to mode defaults."))
		.toBeVisible();
	await expect
		.element(page.getByRole("combobox", { name: "Default Landing Tab" }))
		.toMatchTextContent(/Auto \(Budget\)/);
	expect(writes).toHaveBeenCalledWith("POST", "reset");

	await reloaded.router.navigate({
		to: "/budgets/$budgetId",
		params: { budgetId: "original" },
	});
	await expect
		.element(page.getByRole("heading", { name: "Budget Workspace" }))
		.toBeVisible();
	expect(reloaded.router.state.location.pathname).toBe(
		"/budgets/original/budget",
	);
});

it("lets a Viewer edit and persist their personal landing tab while keeping General Settings read-only", async () => {
	const viewerBudget: BudgetSummary = { ...original, role: "viewer" };
	let stored: DashboardPreferences =
		getDefaultDashboardPreferences("zero_based");
	const writes = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (url === "/api/budgets") return Response.json([viewerBudget]);
			if (url === memberUrl) return Response.json([owner]);
			if (url === tagsUrl) return Response.json([]);
			if (url === dashboardPrefsUrl && (!init?.method || init.method === "GET"))
				return Response.json(stored);
			if (url === dashboardPrefsUrl && init?.method === "PUT") {
				const body = JSON.parse(String(init.body));
				writes(body);
				stored = normalizeDashboardPreferences(
					{ ...stored, ...body },
					"zero_based",
				);
				return Response.json(stored);
			}
			throw new Error(`Unexpected request ${url}`);
		}),
	);

	const { router } = await renderSettings({ useLandingResolver: true });

	// General budget settings stay read-only for Viewer.
	await expect.element(page.getByLabelText("Budget Name")).toBeDisabled();
	await expect
		.element(page.getByRole("combobox", { name: "Currency" }))
		.toBeDisabled();
	await expect
		.element(page.getByRole("combobox", { name: "Timezone" }))
		.toBeDisabled();
	await expect
		.element(page.getByRole("button", { name: "Save Changes" }))
		.toBeDisabled();

	// Personal Dashboard & Landing Tab card stays editable for Viewer.
	const landingTab = page.getByRole("combobox", {
		name: "Default Landing Tab",
	});
	await expect.element(landingTab).toBeEnabled();
	await landingTab.click();
	await page.getByRole("option", { name: "Dashboard", exact: true }).click();
	await expect.element(page.getByText("Landing tab saved.")).toBeVisible();
	await expect.element(landingTab).toMatchTextContent(/Dashboard/);
	expect(writes).toHaveBeenCalledExactlyOnceWith({
		defaultLandingTab: "dashboard",
	});

	await router.navigate({
		to: "/budgets/$budgetId",
		params: { budgetId: "original" },
	});
	await expect
		.element(page.getByRole("heading", { name: "Dashboard Workspace" }))
		.toBeVisible();
	expect(router.state.location.pathname).toBe("/budgets/original/dashboard");
});
