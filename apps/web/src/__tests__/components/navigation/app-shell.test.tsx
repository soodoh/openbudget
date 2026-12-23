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
	useSearch,
} from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { AppShell } from "@/components/app-shell";
import { TransactionRegister } from "@/components/register/transaction-register";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { BudgetSummary } from "@/lib/contracts/budget";
import type {
	AccountSummary,
	CreateAccountInput,
	TransactionDto,
	UpdateTransactionInput,
} from "@/lib/contracts/ledger";
import type { ScheduledTransactionDto } from "@/lib/contracts/planning";
import { ThemeProvider } from "@/lib/theme";
import { makeAccount } from "../../account-fixture";

const budgets: BudgetSummary[] = [
	{
		id: "a",
		name: "Household",
		currency: "USD",
		mode: "zero_based",
		timezone: "UTC",
		role: "owner",
	},
	{
		id: "b",
		name: "Travel",
		currency: "JPY",
		mode: "zero_based",
		timezone: "UTC",
		role: "owner",
	},
];

function account(
	budgetId: string,
	name: string,
	balance: number,
	overrides: Partial<AccountSummary> = {},
): AccountSummary {
	return makeAccount({
		id: name.toLowerCase(),
		budgetId,
		name,
		workingBalance: balance,
		clearedBalance: balance,
		...overrides,
	});
}

const marketTransaction: TransactionDto = {
	id: "market",
	accountId: "checking",
	accountName: "Checking",
	date: "2026-04-05",
	amount: -4_567,
	payeeId: null,
	payeeName: "Market",
	categoryId: null,
	categoryName: null,
	memo: null,
	originalStatement: null,
	cleared: false,
	reconciled: false,
	reviewStatus: "reviewed",
	reviewerId: null,
	reviewNote: null,
	isHidden: false,
	transferTransactionId: null,
	scheduledTransactionId: null,
	importId: null,
	entryKind: "normal",
	tags: [],
	splits: [],
};

function TestAccountRegister() {
	const { budgetId, accountId } = useParams({ strict: false });
	const { transactionId } = useSearch({ strict: false });
	return budgetId && accountId ? (
		<TransactionRegister
			budgetId={budgetId}
			accountId={accountId}
			focusedTransactionId={transactionId}
		/>
	) : null;
}

async function renderShell(width = 1280, withRegister = false) {
	await page.viewport(width, 800);
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const root = createRootRoute({
		component: () => (
			<QueryClientProvider client={client}>
				<ThemeProvider initialTheme="light">
					<TooltipProvider>
						<AppShell
							user={{
								id: "test-user",
								name: "Test User",
								email: "test@example.com",
							}}
						>
							<Outlet />
						</AppShell>
					</TooltipProvider>
				</ThemeProvider>
			</QueryClientProvider>
		),
	});
	const budget = createRoute({
		getParentRoute: () => root,
		path: "budgets/$budgetId",
	});
	const accountRoute = createRoute({
		getParentRoute: () => budget,
		path: "accounts/$accountId",
		validateSearch: ({ transactionId }: { transactionId?: string }) => ({
			transactionId,
		}),
		component: withRegister ? TestAccountRegister : undefined,
	});
	const router = createRouter({
		routeTree: root.addChildren([
			createRoute({ getParentRoute: () => root, path: "/" }),
			createRoute({
				getParentRoute: () => root,
				path: "account/personal-access-tokens",
			}),
			budget.addChildren([
				createRoute({ getParentRoute: () => budget, path: "/" }),
				createRoute({ getParentRoute: () => budget, path: "dashboard" }),
				createRoute({ getParentRoute: () => budget, path: "budget" }),
				createRoute({ getParentRoute: () => budget, path: "goals" }),
				createRoute({ getParentRoute: () => budget, path: "loans" }),
				createRoute({ getParentRoute: () => budget, path: "reports" }),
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
				createRoute({ getParentRoute: () => budget, path: "recurring" }),
				createRoute({ getParentRoute: () => budget, path: "review" }),
				createRoute({ getParentRoute: () => budget, path: "investments" }),
				createRoute({
					getParentRoute: () => budget,
					path: "investments/$accountId",
				}),
				createRoute({ getParentRoute: () => budget, path: "settings" }),
				createRoute({ getParentRoute: () => budget, path: "accounts" }),
				accountRoute,
			]),
		]),
		history: createMemoryHistory({ initialEntries: ["/budgets/a"] }),
	});
	await render(<RouterProvider router={router} />);
	return router;
}

/** An empty Review Queue, so the nav badge stays hidden. */
const noReview = {
	total: 0,
	assignedToMe: 0,
	anyone: 0,
	byReviewer: [],
	groups: { uncategorized: 0, matchedImports: 0, transfers: 0 },
};

function stubWorkspaceFetch(respond: (url: string) => Response) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (
				[
					"/api/settings/hide-amounts",
					"/api/settings/differentiate-without-color",
				].includes(url) &&
				init?.method === "PUT"
			)
				return Response.json(JSON.parse(String(init.body)));
			if (init?.method && init.method !== "GET")
				throw new Error(`Unexpected write ${url}`);
			if (url.endsWith("/starred-accounts")) return Response.json([]);
			if (url.endsWith("/review-queue/summary")) return Response.json(noReview);
			return respond(url);
		}),
	);
}

afterEach(() => vi.unstubAllGlobals());

it("scopes account names, totals and breadcrumbs to the newly selected budget while its accounts load", async () => {
	const travelAccounts = Promise.withResolvers<Response>();
	vi.stubGlobal(
		"fetch",
		vi.fn((url: string) => {
			if (url === "/api/budgets")
				return Promise.resolve(Response.json(budgets));
			if (url === "/api/budgets/a/accounts")
				return Promise.resolve(
					Response.json([
						account("a", "Checking", 12500),
						account("a", "Wallet", 2500),
						account("a", "Investments", 5000, {
							onBudget: false,
							type: "other_asset",
						}),
						account("a", "Old Bank", -350, { closed: true }),
					]),
				);
			if (url === "/api/budgets/b/accounts") return travelAccounts.promise;
			if (url.endsWith("/starred-accounts"))
				return Promise.resolve(Response.json([]));
			if (url.endsWith("/review-queue/summary"))
				return Promise.resolve(Response.json(noReview));
			throw new Error(`Unexpected request ${url}`);
		}),
	);
	const router = await renderShell();
	const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
	await expect.element(breadcrumb).toMatchTextContent(/Household\s*Budget/);
	await expect
		.element(page.getByRole("link", { name: "Checking $125.00" }))
		.toBeVisible();
	await expect
		.element(page.getByText("$150.00", { exact: true }))
		.toBeVisible();
	await expect
		.element(page.getByRole("link", { name: "Investments $50.00" }))
		.toBeVisible();
	await expect
		.element(page.getByRole("link", { name: /Old Bank/ }))
		.not.toBeInTheDocument();
	await page.getByRole("button", { name: "Closed Accounts -$3.50" }).click();
	await expect
		.element(page.getByRole("link", { name: "Old Bank -$3.50" }))
		.toBeVisible();
	await page.getByRole("link", { name: "Checking $125.00" }).click();
	await expect.element(breadcrumb).toMatchTextContent(/Household\s*Checking/);
	await page
		.getByRole("button", { name: "Switch budget: Household (USD)" })
		.click();
	await page.getByRole("menuitem", { name: "Travel JPY" }).click();
	await expect.element(breadcrumb).toMatchTextContent(/Travel\s*Budget/);
	await expect.element(page.getByText("Loading accounts")).toBeInTheDocument();
	await expect
		.element(
			page.getByRole("link", { name: /Checking \$|Investments \$|Old Bank/ }),
		)
		.not.toBeInTheDocument();
	await expect
		.element(page.getByText("$150.00", { exact: true }))
		.not.toBeInTheDocument();
	travelAccounts.resolve(Response.json([account("b", "Trip Cash", 8800)]));
	await expect
		.element(page.getByRole("link", { name: "Trip Cash ¥8,800" }))
		.toBeVisible();
	await page
		.getByRole("button", { name: "Switch budget: Travel (JPY)" })
		.click();
	await page.getByRole("menuitem", { name: "All Budgets" }).click();
	await expect.element(breadcrumb).toMatchTextContent(/OpenBudget\s*Budgets/);
	expect(router.state.location.pathname).toBe("/");
});

it.each([1280, 390])(
	"centers the header divider beside the sidebar button at %ipx",
	async (width) => {
		stubWorkspaceFetch((url) => {
			if (url === "/api/budgets") return Response.json(budgets);
			if (url === "/api/budgets/a/accounts") return Response.json([]);
			throw new Error(`Unexpected request ${url}`);
		});
		await renderShell(width);
		const divider = page.getByRole("separator");
		await expect.element(divider).toBeVisible();
		const toggle = page
			.getByRole("main")
			.getByRole("button", { name: "Toggle Sidebar" });
		const center = (element: Element) => {
			const { top, height } = element.getBoundingClientRect();
			return top + height / 2;
		};

		expect(divider.element().getBoundingClientRect().height).toBe(16);
		expect(center(divider.element())).toBeCloseTo(center(toggle.element()), 0);
	},
);

it("opens Account Settings from the user menu and names it in the breadcrumb", async () => {
	stubWorkspaceFetch((url) => {
		if (url === "/api/budgets") return Response.json(budgets);
		if (url === "/api/budgets/a/accounts") return Response.json([]);
		throw new Error(`Unexpected request ${url}`);
	});
	const router = await renderShell();
	await page.getByRole("button", { name: /Test User/ }).click();
	await page.getByRole("menuitem", { name: "Account Settings" }).click();

	await expect
		.poll(() => router.state.location.pathname)
		.toBe("/account/personal-access-tokens");
	await expect
		.element(page.getByRole("navigation", { name: "Breadcrumb" }))
		.toMatchTextContent(/OpenBudget\s*Account Settings/);
});

it("opens the Recurring page from the workspace navigation", async () => {
	stubWorkspaceFetch((url) => {
		if (url === "/api/budgets") return Response.json(budgets);
		if (url === "/api/budgets/a/accounts") return Response.json([]);
		throw new Error(`Unexpected request ${url}`);
	});
	const router = await renderShell();
	const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });

	await page.getByRole("link", { name: "Recurring", exact: true }).click();

	await expect.element(breadcrumb).toMatchTextContent(/Household\s*Recurring/);
	expect(router.state.location.pathname).toBe("/budgets/a/recurring");
});

it("displays refreshed workspace navigation labels, retires Plan and Reflect, and redirects /reflect to /reports", async () => {
	stubWorkspaceFetch((url) => {
		if (url === "/api/budgets") return Response.json(budgets);
		if (url === "/api/budgets/a/accounts") return Response.json([]);
		throw new Error(`Unexpected request ${url}`);
	});
	const router = await renderShell();
	const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });

	const expectedLinks = [
		["Dashboard", "/budgets/a/dashboard"],
		["Budget", "/budgets/a/budget"],
		["Recurring", "/budgets/a/recurring"],
		["Reports", "/budgets/a/reports"],
		["Review", "/budgets/a/review"],
		["All Accounts", "/budgets/a/accounts"],
		["Settings", "/budgets/a/settings"],
	] as const;

	for (const [label] of expectedLinks) {
		await expect
			.element(page.getByRole("link", { name: label, exact: true }))
			.toBeVisible();
	}
	await expect
		.element(page.getByRole("link", { name: "Plan", exact: true }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("link", { name: "Reflect", exact: true }))
		.not.toBeInTheDocument();

	for (const [label, path] of expectedLinks) {
		await page.getByRole("link", { name: label, exact: true }).click();
		expect(router.state.location.pathname).toBe(path);
		await expect
			.element(breadcrumb)
			.toMatchTextContent(new RegExp(`Household\\s*${label}`));
	}

	await router.navigate({
		to: "/budgets/$budgetId/reflect",
		params: { budgetId: "a" },
	});
	expect(router.state.location.pathname).toBe("/budgets/a/reports");
	await expect.element(breadcrumb).toMatchTextContent(/Household\s*Reports/);
});

it("lets a Viewer star either account kind, collapse Starred, and open each Register without moving the original links", async () => {
	const stars = new Set<string>();
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		switch (url.split("?")[0]) {
			case "/api/budgets":
				return Response.json([{ ...budgets[0], role: "viewer" }]);
			case "/api/budgets/a/accounts":
				return Response.json([
					account("a", "Checking", 12500),
					account("a", "Brokerage", 5000, {
						onBudget: false,
						type: "other_asset",
					}),
				]);
			case "/api/budgets/a/starred-accounts": {
				if (init?.method === "PUT") {
					const { accountId, starred } = JSON.parse(String(init.body));
					if (starred) stars.add(accountId);
					else stars.delete(accountId);
					return Response.json({ ok: true });
				}
				return Response.json([...stars]);
			}
			case "/api/budgets/a/grid":
				return Response.json({ currency: "USD", groups: [] });
			case "/api/budgets/a/transactions":
				return Response.json({
					transactions: [],
					nextCursor: null,
					hiddenCount: 0,
				});
			case "/api/budgets/a/tags":
			case "/api/budgets/a/payees":
			case "/api/budgets/a/imports/mappings":
			case "/api/budgets/a/bank-sync/pending":
			case "/api/budgets/a/scheduled-transactions":
			case "/api/budgets/a/accounts/brokerage/snapshots":
				return Response.json([]);
			default:
				throw new Error(`Unexpected request ${url}`);
		}
	});
	const router = await renderShell(1280, true);
	const budgetAccounts = page.getByRole("list", { name: "Budget Accounts" });
	const trackingAccounts = page.getByRole("list", {
		name: "Tracking Accounts",
	});
	await budgetAccounts.getByRole("button", { name: "Star Checking" }).click();
	await trackingAccounts
		.getByRole("button", { name: "Star Brokerage" })
		.click();

	const starred = page.getByRole("list", { name: "Starred" });
	const toggle = page.getByRole("button", { name: "Starred", exact: true });
	await expect
		.element(starred.getByRole("link", { name: /Brokerage/ }))
		.toBeVisible();
	await toggle.click();
	await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
	await expect.element(starred).not.toBeInTheDocument();
	await expect
		.element(budgetAccounts.getByRole("link", { name: /Checking/ }))
		.toBeVisible();
	await expect
		.element(trackingAccounts.getByRole("link", { name: /Brokerage/ }))
		.toBeVisible();
	await toggle.click();
	for (const [name, id] of [
		["Checking", "checking"],
		["Brokerage", "brokerage"],
	]) {
		await starred.getByRole("link", { name: new RegExp(name) }).click();
		await expect
			.element(page.getByRole("heading", { name, exact: true }))
			.toBeVisible();
		expect(router.state.location.pathname).toBe(`/budgets/a/accounts/${id}`);
	}
	await starred.getByRole("button", { name: "Unstar Checking" }).click();
	await expect
		.element(starred.getByRole("link", { name: /Checking/ }))
		.not.toBeInTheDocument();
	await expect
		.element(budgetAccounts.getByRole("button", { name: "Star Checking" }))
		.toBeEnabled();
});

it("lets a Viewer mask and restore positive, negative, and zero sidebar balances without enabling edits", async () => {
	stubWorkspaceFetch((url) => {
		if (url === "/api/budgets")
			return Response.json([{ ...budgets[0], role: "viewer" }]);
		if (url === "/api/budgets/a/accounts")
			return Response.json([
				account("a", "Checking", 12500),
				account("a", "Credit Card", -3400),
				account("a", "Wallet", 0),
			]);
		throw new Error(`Unexpected request ${url}`);
	});
	await renderShell();
	const toggle = page.getByRole("button", {
		name: "Hide Amounts",
		exact: true,
	});
	await expect
		.element(page.getByRole("link", { name: "Checking $125.00" }))
		.toBeVisible();
	await toggle.click();
	await expect.element(toggle).toHaveAttribute("aria-pressed", "true");
	for (const name of ["Checking", "Credit Card", "Wallet"]) {
		await expect
			.element(page.getByRole("link", { name: `${name} ••••••` }))
			.toBeVisible();
	}
	await expect
		.element(page.getByText("$91.00", { exact: true }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("button", { name: "Add Account" }))
		.not.toBeInTheDocument();
	await toggle.click();
	await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
	await expect
		.element(page.getByRole("link", { name: "Credit Card -$34.00" }))
		.toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Add Account" }))
		.not.toBeInTheDocument();
});

it("lets a Viewer add or remove a non-color cue on the Needs Review badge", async () => {
	const needsReview: TransactionDto = {
		...marketTransaction,
		id: "fuel",
		payeeName: "Fuel",
		reviewStatus: "needs_review",
	};
	stubWorkspaceFetch((url) => {
		switch (url.split("?")[0]) {
			case "/api/budgets":
				return Response.json([{ ...budgets[0], role: "viewer" }]);
			case "/api/budgets/a/accounts":
				return Response.json([account("a", "Checking", 0)]);
			case "/api/budgets/a/transactions":
				return Response.json({
					transactions: [marketTransaction, needsReview],
					nextCursor: null,
				});
			case "/api/budgets/a/grid":
				return Response.json({ currency: "USD", groups: [] });
			case "/api/budgets/a/tags":
			case "/api/budgets/a/payees":
			case "/api/budgets/a/imports/mappings":
			case "/api/budgets/a/bank-sync/pending":
			case "/api/budgets/a/scheduled-transactions":
				return Response.json([]);
			default:
				throw new Error(`Unexpected request ${url}`);
		}
	});
	await renderShell(1280, true);
	await page.getByRole("link", { name: "Checking $0.00" }).click();
	const needsBadge = page.getByTestId("review-status-badge-fuel");
	const reviewedBadge = page.getByTestId("review-status-badge-market");
	const toggle = page.getByRole("button", {
		name: "Differentiate Without Color",
	});
	await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
	await expect.element(needsBadge).toHaveTextContent("Needs Review");
	expect(needsBadge.element().querySelector("svg")).toBeNull();
	await expect.element(reviewedBadge).not.toBeInTheDocument();

	await toggle.click();
	await expect.element(toggle).toHaveAttribute("aria-pressed", "true");
	await expect.element(needsBadge).toHaveTextContent("Needs Review");
	await expect.element(reviewedBadge).not.toBeInTheDocument();
	const icon = needsBadge.element().querySelector("svg");
	expect(icon?.getBoundingClientRect().width ?? 0).toBeGreaterThan(0);
	expect(icon?.getAttribute("aria-hidden")).toBe("true");
	await expect
		.element(
			page.getByRole("button", { name: "Mark transaction Fuel as reviewed" }),
		)
		.toBeDisabled();

	await toggle.click();
	await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
	expect(needsBadge.element().querySelector("svg")).toBeNull();
	await expect.element(reviewedBadge).not.toBeInTheDocument();
});

it("locks an open Register editor and masks balances and split amounts without blocking account metadata edits", async () => {
	const transaction: TransactionDto = {
		...marketTransaction,
		splits: [
			{
				id: "line",
				transactionId: "market",
				payeeId: null,
				transferTransactionId: null,
				transferAccountId: null,
				categoryId: "grocery",
				categoryName: "Grocery",
				amount: -4567,
				memo: null,
				tags: [],
			},
		],
	};
	const schedule: ScheduledTransactionDto = {
		id: "interest",
		accountId: "checking",
		accountName: "Checking",
		transferAccountId: null,
		transferAccountName: null,
		frequency: "monthly",
		intervalDays: null,
		nextDate: "2027-01-15",
		endDate: null,
		anchorDay: 15,
		autoPost: false,
		status: "active",
		amount: 8000,
		payeeId: null,
		payeeName: "Interest",
		categoryId: null,
		categoryName: null,
		memo: null,
		tags: [],
		splits: [],
	};
	stubWorkspaceFetch((url) => {
		const [path] = url.split("?");
		switch (path) {
			case "/api/budgets":
				return Response.json(budgets);
			case "/api/budgets/a/accounts":
				return Response.json([
					account("a", "Checking", -4567, {
						type: "other_asset",
						onBudget: false,
						clearedBalance: 0,
						unclearedBalance: -4567,
					}),
				]);
			case "/api/budgets/a/accounts/checking/snapshots":
				return Response.json([
					{
						id: "snapshot",
						accountId: "checking",
						date: "2026-04-06",
						balance: -4567,
						source: "manual",
					},
				]);
			case "/api/budgets/a/grid":
				return Response.json({ currency: "USD", groups: [] });
			case "/api/budgets/a/transactions":
				return Response.json({
					transactions: [transaction],
					nextCursor: null,
				});
			case "/api/budgets/a/tags":
			case "/api/budgets/a/payees":
			case "/api/budgets/a/imports/mappings":
			case "/api/budgets/a/bank-sync/pending":
				return Response.json([]);
			case "/api/budgets/a/scheduled-transactions":
				return Response.json([schedule]);
			default:
				throw new Error(`Unexpected request ${url}`);
		}
	});
	await renderShell(1280, true);
	await page.getByRole("link", { name: "Checking -$45.67" }).click();
	const register = page.getByTestId("transaction-register");
	const add = register.getByRole("button", { name: "Add Transaction" });
	const edit = register.getByRole("button", {
		name: "Edit transaction Market",
	});
	await register
		.getByRole("button", { name: "Scheduled Transactions (1)" })
		.click();
	const scheduled = register.getByTestId("scheduled-transactions-section");
	await expect.element(scheduled.getByText("$80.00")).toBeVisible();
	await register.getByRole("button", { name: "Split (1)" }).click();
	await expect
		.element(register.getByTestId("split-row-line"))
		.toMatchTextContent("$45.67");
	await edit.click();
	await expect
		.element(register.getByLabelText("Outflow (USD)"))
		.toHaveValue("45.67");
	const toggle = page.getByRole("button", {
		name: "Hide Amounts",
		exact: true,
	});
	await toggle.click();
	await expect
		.element(register.getByLabelText("Outflow (USD)"))
		.not.toBeInTheDocument();
	for (const balance of ["cleared", "uncleared", "working"]) {
		await expect
			.element(register.getByTestId(`${balance}-balance`))
			.toHaveTextContent("••••••");
	}
	await expect
		.element(
			register
				.getByTestId("transaction-row-market")
				.getByRole("cell", { name: "••••••" }),
		)
		.toBeVisible();
	await expect
		.element(scheduled.getByText("••••••", { exact: true }))
		.toBeVisible();
	await expect
		.element(scheduled.getByRole("button", { name: "Add Scheduled" }))
		.not.toBeInTheDocument();
	await expect
		.element(
			register
				.getByTestId("split-row-line")
				.getByRole("cell", { name: "••••••" }),
		)
		.toBeVisible();
	await expect.element(register).not.toMatchTextContent(/\$\d/);
	await expect.element(edit).toBeDisabled();
	await expect.element(add).toBeDisabled();
	await expect
		.element(register.getByRole("button", { name: "Reconcile", exact: true }))
		.toBeDisabled();
	await expect
		.element(register.getByRole("button", { name: "Edit Account" }))
		.toBeEnabled();
	await register.getByRole("tab", { name: "Balance History" }).click();
	const history = register.getByRole("tabpanel", { name: "Balance History" });
	await expect
		.element(history.getByRole("cell", { name: "••••••" }))
		.toBeVisible();
	await expect
		.element(history.getByRole("button", { name: "Add Snapshot" }))
		.not.toBeInTheDocument();
	await register.getByRole("tab", { name: "Transactions" }).click();
	await toggle.click();
	await expect.element(edit).toBeEnabled();
	await expect
		.element(register.getByLabelText("Outflow (USD)"))
		.not.toBeInTheDocument();
	await expect
		.element(register.getByTestId("working-balance"))
		.toHaveTextContent("-$45.67");
});

function stubSplitTransferRegister(
	role: BudgetSummary["role"],
	closed = false,
) {
	const patched = vi.fn<(id: string, patch: UpdateTransactionInput) => void>();
	const parent: TransactionDto = {
		id: "split-parent",
		accountId: "checking",
		accountName: "Checking",
		date: "2026-04-05",
		amount: -4000,
		payeeId: null,
		payeeName: "Market",
		categoryId: null,
		categoryName: null,
		memo: null,
		originalStatement: null,
		cleared: false,
		reconciled: false,
		reviewStatus: "reviewed",
		reviewerId: null,
		reviewNote: null,
		isHidden: false,
		transferTransactionId: null,
		scheduledTransactionId: null,
		importId: null,
		entryKind: "normal",
		tags: [],
		splits: [
			{
				id: "sp-food",
				transactionId: "split-parent",
				payeeId: null,
				transferTransactionId: null,
				transferAccountId: null,
				categoryId: "groceries",
				categoryName: "Groceries",
				amount: -4000,
				memo: null,
				tags: [],
			},
			{
				id: "sp-contribution",
				transactionId: "split-parent",
				payeeId: null,
				transferTransactionId: "split-counterpart",
				transferAccountId: "brokerage",
				categoryId: "savings",
				categoryName: "Savings",
				amount: 0,
				memo: null,
				tags: [],
			},
		],
	};
	const counterpart: TransactionDto = {
		...parent,
		id: "split-counterpart",
		accountId: "brokerage",
		accountName: "Brokerage",
		amount: 0,
		payeeName: null,
		splits: [],
		transferTransactionId: parent.id,
		splitTransferParent: {
			id: parent.id,
			accountId: parent.accountId,
			accountName: parent.accountName,
			date: parent.date,
			splitId: "sp-contribution",
			splitMemo: null,
			splitPosition: 2,
			splitCount: 2,
		},
	};
	const other = {
		...parent,
		id: "unrelated",
		splits: [],
		payeeName: "Unrelated purchase",
	};
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		const base = "/api/budgets/a";
		const [path, query] = url.split("?");
		switch (path) {
			case "/api/budgets":
				return Response.json([{ ...budgets[0], role }]);
			case `${base}/accounts`:
				return Response.json([
					account("a", "Checking", 10000),
					account("a", "Brokerage", 0, {
						onBudget: false,
						type: "other_asset",
						closed,
					}),
				]);
			case `${base}/grid`:
				return Response.json({ currency: "USD", groups: [] });
			case `${base}/starred-accounts`:
			case `${base}/tags`:
			case `${base}/payees`:
			case `${base}/imports/mappings`:
			case `${base}/bank-sync/pending`:
			case `${base}/scheduled-transactions`:
			case `${base}/accounts/brokerage/snapshots`:
				return Response.json([]);
			case `${base}/transactions`: {
				const params = new URLSearchParams(query);
				const transactions =
					params.get("accountId") === "brokerage"
						? [counterpart]
						: [other, parent];
				const id = params.get("transactionId");
				return Response.json({
					transactions: id
						? transactions.filter((tx) => tx.id === id)
						: transactions,
					nextCursor: null,
					hiddenCount: 0,
				});
			}
			case `${base}/transactions/${counterpart.id}`:
			case `${base}/transactions/${parent.id}`: {
				if (init?.method !== "PATCH")
					throw new Error(`Unexpected request ${url}`);
				const entry = path.endsWith(counterpart.id) ? counterpart : parent;
				const patch = JSON.parse(String(init.body));
				patched(entry.id, patch);
				Object.assign(entry, patch);
				return Response.json(entry);
			}
			default:
				throw new Error(`Unexpected request ${url}`);
		}
	});
	return patched;
}

it("lets a Viewer jump from a counterpart to its expanded parent in another Register", async () => {
	stubSplitTransferRegister("viewer");
	await renderShell(1280, true);
	await page.getByRole("link", { name: "Brokerage $0.00" }).click();
	const counterpart = page.getByTestId("transaction-row-split-counterpart");
	await expect
		.element(counterpart.getByRole("button", { name: /Edit transaction/ }))
		.toBeDisabled();
	await expect
		.element(counterpart.getByRole("button", { name: /Delete transaction/ }))
		.toBeDisabled();
	await expect.element(counterpart.getByRole("checkbox")).toBeDisabled();
	await counterpart.getByRole("link", { name: "Open parent split" }).click();
	await expect.element(page.getByText("Showing parent split")).toBeVisible();
	await expect
		.element(page.getByTestId("split-row-sp-contribution"))
		.toMatchTextContent("Transfer: Brokerage");
	await expect
		.element(page.getByTestId("transaction-row-unrelated"))
		.not.toBeInTheDocument();
});

it("shows only the transaction a link names, saying whether it is split", async () => {
	stubSplitTransferRegister("viewer");
	const router = await renderShell(1280, true);
	const open = (transactionId: string) =>
		router.navigate({
			to: "/budgets/$budgetId/accounts/$accountId",
			params: { budgetId: "a", accountId: "checking" },
			search: { transactionId },
		});
	await open("unrelated");
	await expect.element(page.getByText("Showing one transaction")).toBeVisible();
	await expect
		.element(page.getByTestId("transaction-row-unrelated"))
		.toBeVisible();

	await open("split-parent");
	await expect.element(page.getByText("Showing parent split")).toBeVisible();
	await expect
		.element(page.getByTestId("transaction-row-unrelated"))
		.not.toBeInTheDocument();
});

it("shows a read-only zero amount while allowing counterpart memo and clearing edits", async () => {
	const patched = stubSplitTransferRegister("editor");
	await renderShell(1280, true);
	await page.getByRole("link", { name: "Brokerage $0.00" }).click();
	const counterpart = page.getByTestId("transaction-row-split-counterpart");
	await expect
		.element(counterpart.getByRole("cell", { name: "$0.00" }))
		.toBeVisible();
	await counterpart.getByRole("button", { name: /Edit transaction/ }).click();
	const form = page.getByTestId("edit-transaction-form");
	await expect.element(form.getByLabelText("Inflow (USD)")).toHaveValue("0.00");
	await expect.element(form.getByLabelText("Inflow (USD)")).toBeDisabled();
	await expect.element(form.getByLabelText("Outflow (USD)")).toBeDisabled();
	await expect.element(form.getByLabelText("Transaction tags")).toBeEnabled();
	await form.getByLabelText("Memo").fill("Confirmed deposit");
	await form.getByRole("button", { name: "Uncleared", exact: true }).click();
	await form.getByRole("button", { name: "Save Changes" }).click();
	await expect
		.element(counterpart.getByText("Confirmed deposit"))
		.toBeVisible();
	expect(patched.mock.calls).toEqual([
		[
			"split-counterpart",
			{ memo: "Confirmed deposit", cleared: true, tagIds: [] },
		],
	]);
});

it("saves a parent memo without resubmitting unchanged lines after the destination closes", async () => {
	const patched = stubSplitTransferRegister("editor", true);
	await renderShell(1280, true);
	await page.getByRole("link", { name: "Checking $100.00" }).click();
	await page.getByRole("button", { name: "Edit transaction Market" }).click();
	const form = page.getByTestId("edit-transaction-form");
	await form.getByLabelText("Memo").fill("Historical contribution");
	await form.getByRole("button", { name: "Save Changes" }).click();
	await expect
		.element(
			page
				.getByTestId("transaction-row-split-parent")
				.getByText("Historical contribution"),
		)
		.toBeVisible();
	expect(patched.mock.calls[0][1]).not.toHaveProperty("splits");
});

it("submits an off-budget tracking account and refreshes the sidebar balance", async () => {
	const accounts: AccountSummary[] = [];
	const created = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (url === "/api/budgets") return Response.json(budgets);
			if (url === "/api/budgets/a/starred-accounts") return Response.json([]);
			if (url !== "/api/budgets/a/accounts")
				throw new Error(`Unexpected request ${url}`);
			if (init?.method !== "POST") return Response.json(accounts);
			const input = JSON.parse(String(init.body)) as CreateAccountInput;
			created(input);
			const newAccount = account("a", input.name, input.openingBalance ?? 0, {
				onBudget: input.onBudget,
				type: input.type,
			});
			accounts.push(newAccount);
			return Response.json(newAccount, { status: 201 });
		}),
	);
	await renderShell(480);
	await page.getByRole("button", { name: "Toggle Sidebar" }).click();
	await page.getByRole("button", { name: "Add Account" }).click();
	const dialog = page.getByRole("dialog", { name: "Add Account" });
	await dialog.getByLabelText("Account Name").fill("Brokerage");
	await dialog.getByRole("combobox", { name: "Account Type" }).click();
	await page.getByRole("option", { name: "Other Liability" }).click();
	await expect
		.element(dialog.getByRole("switch", { name: "On-Budget" }))
		.not.toBeChecked();
	await expect
		.element(dialog.getByRole("switch", { name: "On-Budget" }))
		.toBeDisabled();
	await dialog.getByLabelText("Opening Balance (USD)").fill("-120.50 + 20");
	await dialog.getByLabelText("Opening Date").fill("2026-07-08");
	await dialog.getByRole("button", { name: "Add Account" }).click();
	await expect.element(dialog).not.toBeInTheDocument();
	expect(created).toHaveBeenCalledWith({
		name: "Brokerage",
		type: "other_liability",
		onBudget: false,
		openingBalance: -10050,
		openingDate: "2026-07-08",
	});
	await expect
		.element(
			page
				.getByRole("list", { name: "Tracking Accounts" })
				.getByRole("link", { name: "Brokerage -$100.50" }),
		)
		.toBeVisible();
});

it("shows the Goals navigation link only in Forecast Mode and hides it in Zero-Based Mode", async () => {
	const mixedBudgets: BudgetSummary[] = [
		{
			id: "zb",
			name: "Zero Budget",
			currency: "USD",
			mode: "zero_based",
			timezone: "UTC",
			role: "owner",
		},
		{
			id: "fc",
			name: "Forecast Budget",
			currency: "USD",
			mode: "forecast",
			timezone: "UTC",
			role: "owner",
		},
	];
	stubWorkspaceFetch((url) => {
		if (url === "/api/budgets") return Response.json(mixedBudgets);
		if (url === "/api/budgets/zb/accounts") return Response.json([]);
		if (url === "/api/budgets/fc/accounts") return Response.json([]);
		throw new Error(`Unexpected request ${url}`);
	});
	const router = await renderShell(1280);
	await router.navigate({
		to: "/budgets/$budgetId",
		params: { budgetId: "zb" },
	});
	await expect
		.element(page.getByRole("navigation", { name: "Breadcrumb" }))
		.toMatchTextContent(/Zero Budget\s*Budget/);
	await expect
		.element(page.getByRole("link", { name: "Goals" }))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByRole("link", { name: "Loan Planner" }))
		.toBeVisible();

	await router.navigate({
		to: "/budgets/$budgetId",
		params: { budgetId: "fc" },
	});
	await expect
		.element(page.getByRole("navigation", { name: "Breadcrumb" }))
		.toMatchTextContent(/Forecast Budget\s*Dashboard/);
	await expect.element(page.getByRole("link", { name: "Goals" })).toBeVisible();

	await page.getByRole("link", { name: "Goals" }).click();
	await expect
		.element(page.getByRole("navigation", { name: "Breadcrumb" }))
		.toMatchTextContent(/Forecast Budget\s*Goals/);

	await page.getByRole("link", { name: "Loan Planner" }).click();
	await expect
		.element(page.getByRole("navigation", { name: "Breadcrumb" }))
		.toMatchTextContent(/Forecast Budget\s*Loan Planner/);
});

it("groups open Investment Accounts with live totals and navigates to Investments summary and account detail", async () => {
	stubWorkspaceFetch((url) => {
		if (url === "/api/budgets") return Response.json(budgets);
		if (url === "/api/budgets/a/accounts")
			return Response.json([
				account("a", "Checking", 12_500),
				account("a", "Crypto Vault", 990_154, {
					id: "crypto-vault",
					onBudget: false,
					type: "inv_crypto",
					valuationMode: "holdings",
					cashSettlementBalance: 2_500,
				}),
				account("a", "Roth IRA", 250_000, {
					onBudget: false,
					type: "inv_ira",
					valuationMode: "holdings",
					cashSettlementBalance: 0,
				}),
			]);
		throw new Error(`Unexpected request ${url}`);
	});
	const router = await renderShell(1280);
	const invList = page.getByRole("list", { name: "Investment Accounts" });
	await expect
		.element(invList.getByRole("link", { name: "Crypto Vault $9,901.54" }))
		.toBeVisible();
	await expect
		.element(invList.getByRole("link", { name: "Roth IRA $2,500.00" }))
		.toBeVisible();
	await expect
		.element(page.getByText("$12,401.54", { exact: true }))
		.toBeVisible();

	await invList.getByRole("link", { name: "Crypto Vault $9,901.54" }).click();
	expect(router.state.location.pathname).toBe(
		"/budgets/a/investments/crypto-vault",
	);

	await page.getByRole("link", { name: "Investments", exact: true }).click();
	expect(router.state.location.pathname).toBe("/budgets/a/investments");
});

it("groups open Loan Accounts apart from Tracking Accounts", async () => {
	stubWorkspaceFetch((url) => {
		if (url === "/api/budgets") return Response.json(budgets);
		if (url === "/api/budgets/a/accounts")
			return Response.json([
				account("a", "House", 45_000_000, {
					onBudget: false,
					type: "real_estate",
				}),
				account("a", "Mortgage", -28_450_000, {
					onBudget: false,
					type: "loan_mortgage",
				}),
			]);
		throw new Error(`Unexpected request ${url}`);
	});
	await renderShell(1280);
	await expect
		.element(
			page
				.getByRole("list", { name: "Loan Accounts" })
				.getByRole("link", { name: "Mortgage -$284,500.00" }),
		)
		.toBeVisible();
	const tracking = page.getByRole("list", { name: "Tracking Accounts" });
	await expect.element(tracking.getByText("House")).toBeVisible();
	await expect.element(tracking.getByText("Mortgage")).not.toBeInTheDocument();
});
