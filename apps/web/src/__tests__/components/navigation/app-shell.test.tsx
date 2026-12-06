import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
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
} from "@/lib/contracts/ledger";
import type { ScheduledTransactionDto } from "@/lib/contracts/planning";
import { ThemeProvider } from "@/lib/theme";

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
	return {
		id: name.toLowerCase(),
		budgetId,
		name,
		workingBalance: balance,
		clearedBalance: balance,
		unclearedBalance: 0,
		onBudget: true,
		closed: false,
		notes: null,
		sortOrder: 0,
		type: "checking",
		linkedCategoryId: null,
		...overrides,
	};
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
						<AppShell user={{ name: "Test User", email: "test@example.com" }}>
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
	const router = createRouter({
		routeTree: root.addChildren([
			createRoute({ getParentRoute: () => root, path: "/" }),
			budget.addChildren([
				createRoute({ getParentRoute: () => budget, path: "/" }),
				createRoute({ getParentRoute: () => budget, path: "reflect" }),
				createRoute({ getParentRoute: () => budget, path: "settings" }),
				createRoute({ getParentRoute: () => budget, path: "accounts" }),
				createRoute({
					getParentRoute: () => budget,
					path: "accounts/$accountId",
					component: withRegister
						? () => <TransactionRegister budgetId="a" accountId="checking" />
						: undefined,
				}),
			]),
		]),
		history: createMemoryHistory({ initialEntries: ["/budgets/a"] }),
	});
	await render(<RouterProvider router={router} />);
	return router;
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
			throw new Error(`Unexpected request ${url}`);
		}),
	);
	const router = await renderShell();
	const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
	await expect.element(breadcrumb).toMatchTextContent(/Household\s*Plan/);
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
	await expect.element(breadcrumb).toMatchTextContent(/Travel\s*Plan/);
	await expect.element(page.getByText("Loading accounts")).toBeInTheDocument();
	await expect
		.element(page.getByRole("link", { name: /Checking|Investments|Old Bank/ }))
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

it("lets a Viewer mask and restore positive, negative, and zero sidebar balances without enabling edits", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (url === "/api/budgets")
				return Response.json([{ ...budgets[0], role: "viewer" }]);
			if (url === "/api/budgets/a/accounts")
				return Response.json([
					account("a", "Checking", 12500),
					account("a", "Credit Card", -3400),
					account("a", "Wallet", 0),
				]);
			if (url === "/api/settings/hide-amounts" && init?.method === "PUT")
				return Response.json(JSON.parse(String(init.body)));
			throw new Error(`Unexpected request ${url}`);
		}),
	);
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

it("locks an open Register editor and masks balances and split amounts without blocking account metadata edits", async () => {
	const transaction: TransactionDto = {
		id: "market",
		accountId: "checking",
		accountName: "Checking",
		date: "2026-04-05",
		amount: -4567,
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
				id: "line",
				transactionId: "market",
				payeeId: null,
				transferTransactionId: null,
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
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			const [path] = url.split("?");
			if (path === "/api/settings/hide-amounts" && init?.method === "PUT")
				return Response.json(JSON.parse(String(init.body)));
			if (init?.method && init.method !== "GET")
				throw new Error(`Unexpected write ${path}`);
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
					return Response.json([]);
				case "/api/budgets/a/scheduled-transactions":
					return Response.json([schedule]);
				default:
					throw new Error(`Unexpected request ${url}`);
			}
		}),
	);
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

it("submits an off-budget tracking account and refreshes the sidebar balance", async () => {
	const accounts: AccountSummary[] = [];
	const created = vi.fn();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (url === "/api/budgets") return Response.json(budgets);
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
