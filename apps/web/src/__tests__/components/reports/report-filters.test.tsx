import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import {
	ANA,
	BEN,
	renderReports,
	stubReports,
} from "@/__tests__/components/reports/reports-harness";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { BudgetRole } from "@/lib/contracts/common";
import { HideAmountsProvider } from "@/lib/hide-amounts";
import { Route as ReportsRoute } from "@/routes/_authenticated/budgets/$budgetId/reports";

afterEach(() => vi.unstubAllGlobals());

const button = (name: string) =>
	page.getByRole("button", { name, exact: true });

/** The filters of the latest request for `report`, or null when it had none. */
function lastFilters(urls: string[], report: string) {
	const url = urls
		.filter((each) => each.includes(`/reports/${report}?`))
		.at(-1);
	const json = new URLSearchParams(url?.split("?")[1]).get("filters");
	return json === null ? null : JSON.parse(json);
}

async function openFilters() {
	await button("Filters").click();
	await expect.element(page.getByLabelText("Search filters")).toBeVisible();
}

async function closeFilters() {
	await userEvent.keyboard("{Escape}");
	await expect
		.element(page.getByLabelText("Search filters"))
		.not.toBeInTheDocument();
}

it("adds, switches, removes and clears filters, with an active count", async () => {
	const { urls } = stubReports();
	await renderReports();
	await openFilters();
	await expect.element(button("Clear all")).toBeDisabled();

	await button("Categories").click();
	await button("Include Category Group Food").click();
	await button("Include Category Dining").click();
	await button("Exclude Category Dining").click();
	await expect
		.element(button("Include Category Dining"))
		.toHaveAttribute("aria-pressed", "false");
	await expect
		.element(button("Exclude Category Dining"))
		.toHaveAttribute("aria-pressed", "true");
	await button("Payees").click();
	await button("Exclude Payee Store B").click();
	await button("Exclude No Payee").click();

	await expect
		.poll(() => lastFilters(urls(), "spending-breakdown"))
		.toEqual({
			include: { categoryGroupIds: ["food"] },
			exclude: { categoryIds: ["dining"], payeeIds: ["store-b", null] },
		});
	await expect
		.element(page.getByRole("button", { name: "Filters 4 active" }))
		.toBeInTheDocument();
	const selected = page.getByRole("list", { name: "Selected filters" });
	expect(
		selected
			.getByRole("listitem")
			.elements()
			.map((item) => item.textContent),
	).toEqual([
		"Category Group is Food",
		"Category is not Dining",
		"Payee is not Store B",
		"Payee is not No Payee",
	]);

	await button("Remove Payee is not No Payee").click();
	await button("Exclude Payee Store B").click();
	await expect
		.poll(() => lastFilters(urls(), "spending-breakdown"))
		.toEqual({
			include: { categoryGroupIds: ["food"] },
			exclude: { categoryIds: ["dining"] },
		});

	await button("Clear all").click();
	await expect.element(selected).not.toBeInTheDocument();
	await expect.element(button("Clear all")).toBeDisabled();
	await expect.element(button("Filters")).toBeInTheDocument();
	await expect
		.element(button("Include Category Group Food"))
		.toHaveAttribute("aria-pressed", "false");
});

it("searches every dimension, and offers closed and hidden values", async () => {
	stubReports();
	await renderReports();
	await openFilters();
	const search = page.getByLabelText("Search filters");

	await search.fill("din");
	await expect.element(button("Include Category Dining")).toBeVisible();
	await expect.element(button("Include Category Group Food")).toBeVisible();
	await expect
		.element(button("Include Category Groceries"))
		.not.toBeInTheDocument();
	await expect.element(button("Accounts")).not.toBeInTheDocument();
	await expect
		.element(page.getByRole("list", { name: "Food" }))
		.toMatchTextContent(/Dining\s*Hidden/);

	// A matching Category Group shows all its Categories.
	await search.fill("food");
	await expect.element(button("Include Category Groceries")).toBeVisible();
	await search.fill("SAVINGS");
	await expect
		.element(page.getByRole("list", { name: "Cash" }))
		.toMatchTextContent(/Old Savings\s*Closed/);
	await search.fill("store b");
	await expect
		.element(page.getByRole("list", { name: "Payees" }))
		.toMatchTextContent(/Store B\s*Hidden/);
	await search.fill("zzz");
	await expect.element(page.getByText("No matching filters.")).toBeVisible();
});

it("offers Budget Accounts alone on spending and income reports, and every account on Net Worth", async () => {
	stubReports();
	await renderReports();
	const expectOffered = async (offersHouse: boolean) => {
		await openFilters();
		await button("Accounts").click();
		await expect.element(button("Include Account Checking")).toBeVisible();
		for (const name of [
			"Include Account House",
			"Include Account family Tracking",
		]) {
			expect(button(name).elements()).toHaveLength(offersHouse ? 1 : 0);
		}
		await closeFilters();
	};

	await expectOffered(false);
	await page.getByRole("tab", { name: "Income vs. Expense" }).click();
	await expectOffered(false);
	await page.getByRole("tab", { name: "Net Worth" }).click();
	await expectOffered(true);

	// Set where it is offered, it stays visible and removable where it is not.
	await openFilters();
	await button("Accounts").click();
	await button("Include Account House").click();
	await closeFilters();
	await page.getByRole("tab", { name: "Spending Breakdown" }).click();
	await page.getByRole("button", { name: "Filters 1 active" }).click();
	await expect
		.element(page.getByRole("list", { name: "Selected filters" }))
		.toMatchTextContent(/^Account is HouseNot covered by Spending Breakdown$/);
	await button("Remove Account is House").click();
	await expect.element(button("Clear all")).toBeDisabled();
});

it("shows Category and Payee filters as not applicable to Net Worth, and keeps them for other tabs", async () => {
	const { urls } = stubReports();
	await renderReports();
	await openFilters();
	await button("Accounts").click();
	await button("Exclude Account Visa").click();
	await button("Categories").click();
	await button("Include Uncategorized").click();
	await closeFilters();
	await page.getByRole("tab", { name: "Net Worth" }).click();
	await expect
		.element(page.getByRole("table", { name: "Monthly net worth details" }))
		.toBeVisible();

	// Only the account filter is active here.
	await page.getByRole("button", { name: "Filters 1 active" }).click();
	await expect
		.element(page.getByRole("list", { name: "Selected filters" }))
		.toMatchTextContent(
			/^Account is not VisaCategory is UncategorizedNot applicable to Net Worth$/,
		);
	await expect.element(button("Accounts 1 selected")).toBeVisible();
	await expect.element(button("Categories")).not.toBeInTheDocument();
	await expect.element(button("Payees")).not.toBeInTheDocument();
	expect(
		page.getByText("Not applicable to Net Worth", { exact: true }).elements(),
	).toHaveLength(4);

	await closeFilters();
	await page.getByRole("tab", { name: "Income vs. Expense" }).click();
	await expect
		.element(page.getByRole("button", { name: "Filters 2 active" }))
		.toBeVisible();
	await expect
		.poll(() => lastFilters(urls(), "income-expense"))
		.toEqual({
			include: { categoryIds: [null] },
			exclude: { accountIds: ["visa"] },
		});
});

const selectedChips = () =>
	page
		.getByRole("list", { name: "Selected filters" })
		.getByRole("listitem")
		.elements()
		.map((item) => item.textContent);

it("switches included Tags between Any and All, and keeps a separate exclude list", async () => {
	const { urls } = stubReports();
	await renderReports();
	await openFilters();
	await button("Tags").click();
	await expect.element(button("Any")).toHaveAttribute("aria-pressed", "true");
	await expect
		.element(page.getByRole("list", { name: "Tags" }))
		.toMatchTextContent(/Work\s*Archived/);

	await button("Include Tag Vacation").click();
	await button("Include Tag Work").click();
	await button("Exclude Tag Reimbursable").click();
	await expect
		.poll(() => lastFilters(urls(), "spending-breakdown"))
		.toEqual({
			include: { tagIds: ["vacation", "work"] },
			exclude: { tagIds: ["reimbursable"] },
		});

	await button("All").click();
	await expect.element(button("All")).toHaveAttribute("aria-pressed", "true");
	await expect.element(button("Any")).toHaveAttribute("aria-pressed", "false");
	await expect
		.poll(() => lastFilters(urls(), "spending-breakdown"))
		.toEqual({
			include: { tagIds: ["vacation", "work"] },
			exclude: { tagIds: ["reimbursable"] },
			tagMatch: "all",
		});
	expect(selectedChips()).toEqual([
		"Tag is Vacation",
		"Tag is Work",
		"Tag is not Reimbursable",
	]);

	await button("Any").click();
	await expect
		.poll(() => lastFilters(urls(), "spending-breakdown"))
		.toEqual({
			include: { tagIds: ["vacation", "work"] },
			exclude: { tagIds: ["reimbursable"] },
		});
});

it("offers no Member Attribution filter in a solo Budget", async () => {
	stubReports();
	await renderReports();
	await openFilters();
	await expect.element(button("Tags")).toBeVisible();
	await expect.element(button("Member Attribution")).not.toBeInTheDocument();
	await closeFilters();
	await page.getByRole("tab", { name: "Net Worth" }).click();
	await openFilters();
	await expect.element(page.getByText("Tags", { exact: true })).toBeVisible();
	expect(page.getByText("Member Attribution").elements()).toHaveLength(0);
});

it.each([
	{ budget: "a household", members: [ANA, BEN], showAttributionOnSolo: false },
	{
		budget: "a solo Budget that shows attribution",
		members: [ANA],
		showAttributionOnSolo: true,
	},
])("offers Shared and each member in $budget", async (options) => {
	const { urls } = stubReports(options);
	await renderReports();
	await openFilters();
	await button("Member Attribution").click();
	await button("Include Member Attribution Ana").click();
	await button("Exclude Shared").click();
	expect(button("Include Member Attribution Ben").elements()).toHaveLength(
		options.members.length - 1,
	);
	await expect
		.poll(() => lastFilters(urls(), "spending-breakdown"))
		.toEqual({
			include: { attributedUserIds: ["ana"] },
			exclude: { attributedUserIds: [null] },
		});
	expect(selectedChips()).toEqual([
		"Member Attribution is Ana",
		"Member Attribution is not Shared",
	]);
});

it("applies Member Attribution, but not Tags, to Net Worth", async () => {
	const { urls } = stubReports({ members: [ANA, BEN] });
	await renderReports();
	await openFilters();
	await button("Tags").click();
	await button("Include Tag Vacation").click();
	await button("Member Attribution").click();
	await button("Include Member Attribution Ana").click();
	await closeFilters();
	await page.getByRole("tab", { name: "Net Worth" }).click();

	await page.getByRole("button", { name: "Filters 1 active" }).click();
	await expect
		.element(page.getByRole("list", { name: "Selected filters" }))
		.toMatchTextContent(
			/^Tag is VacationNot applicable to Net WorthMember Attribution is Ana$/,
		);
	await expect.element(button("Member Attribution 1 selected")).toBeVisible();
	await expect.element(button("Tags")).not.toBeInTheDocument();
	await expect
		.poll(() => lastFilters(urls(), "net-worth")?.include)
		.toEqual({ tagIds: ["vacation"], attributedUserIds: ["ana"] });
});

it("includes and excludes Flex Buckets in Forecast Mode, but not on Net Worth", async () => {
	const { urls } = stubReports({ mode: "forecast" });
	await renderReports();
	await openFilters();
	await button("Flex Buckets").click();
	await button("Include Flex Bucket Fixed").click();
	await button("Include Flex Bucket Flex").click();
	await button("Exclude Flex Bucket Non-Monthly").click();
	const filters = {
		include: { flexBuckets: ["fixed", "flex"] },
		exclude: { flexBuckets: ["non_monthly"] },
	};
	await expect
		.poll(() => lastFilters(urls(), "spending-breakdown"))
		.toEqual(filters);
	expect(selectedChips()).toEqual([
		"Flex Bucket is Fixed",
		"Flex Bucket is Flex",
		"Flex Bucket is not Non-Monthly",
	]);
	await closeFilters();
	await page.getByRole("tab", { name: "Income vs. Expense" }).click();
	await expect
		.poll(() => lastFilters(urls(), "income-expense"))
		.toEqual(filters);

	await page.getByRole("tab", { name: "Net Worth" }).click();
	await button("Filters").click();
	await expect
		.element(page.getByRole("list", { name: "Selected filters" }))
		.toMatchTextContent(/Flex Bucket is FixedNot applicable to Net Worth/);
	await expect.element(button("Flex Buckets")).not.toBeInTheDocument();
	await expect
		.element(page.getByText("Flex Buckets", { exact: true }))
		.toBeVisible();
});

it("never shows the Flex Bucket filter in a Zero-Based Budget", async () => {
	stubReports();
	await renderReports();
	await openFilters();
	await expect.element(button("Categories")).toBeVisible();
	expect(page.getByText("Flex Bucket").elements()).toHaveLength(0);
	await page.getByLabelText("Search filters").fill("fixed");
	await expect.element(page.getByText("No matching filters.")).toBeVisible();
	await closeFilters();
	await page.getByRole("tab", { name: "Net Worth" }).click();
	await openFilters();
	await expect.element(page.getByText("Tags", { exact: true })).toBeVisible();
	expect(page.getByText("Flex Bucket").elements()).toHaveLength(0);
});

it("explains a report that the filters leave empty", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			if (url.includes("/reports/"))
				return Response.json({
					startDate: "2026-05-01",
					endDate: "2026-05-31",
					total: 0,
					items: [],
				});
			if (url.includes("/grid?")) return Response.json({ groups: [] });
			return Response.json([]);
		}),
	);
	await renderReports();
	await expect
		.element(page.getByText("No spending in this date range."))
		.toBeVisible();
	await openFilters();
	await button("Payees").click();
	await button("Include No Payee").click();
	await expect
		.element(
			page.getByText("No spending matches the filters in this date range."),
		)
		.toBeInTheDocument();
});

it("reports a filter list that fails to load", async () => {
	const { requests } = stubReports();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) =>
			url.endsWith("/payees")
				? Response.json({ error: "Broken" }, { status: 500 })
				: requests(url),
		),
	);
	await renderReports();
	await button("Filters").click();
	await expect
		.element(page.getByRole("alert"))
		.toHaveTextContent("Unable to load the filters.");
});

it.each<BudgetRole>(["viewer", "editor"])(
	"lets a member with the %s role use the filters",
	async (role) => {
		const { requests, urls } = stubReports();
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) =>
				url === "/api/budgets"
					? Response.json([
							{
								id: "report-budget",
								name: "Home",
								currency: "USD",
								mode: "zero_based",
								timezone: "America/Los_Angeles",
								role,
							},
						])
					: requests(url),
			),
		);
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const root = createRootRoute({
			component: () => (
				<QueryClientProvider client={client}>
					<TooltipProvider>
						<HideAmountsProvider hideAmounts={false}>
							<Outlet />
						</HideAmountsProvider>
					</TooltipProvider>
				</QueryClientProvider>
			),
		});
		// Mounts the real page, as the generated route tree does.
		const route = ReportsRoute.update({
			id: "/budgets/$budgetId/reports",
			path: "/budgets/$budgetId/reports",
			getParentRoute: () => root,
		} as never);
		await render(
			<RouterProvider
				router={createRouter({
					routeTree: root.addChildren([route]),
					history: createMemoryHistory({
						initialEntries: ["/budgets/report-budget/reports"],
					}),
				})}
			/>,
		);

		await openFilters();
		await button("Accounts").click();
		await button("Include Account family Cash").click();
		await expect
			.poll(() => lastFilters(urls(), "spending-breakdown"))
			.toEqual({ include: { accountFamilies: ["cash"] }, exclude: {} });
		await expect.element(button("Clear all")).toBeEnabled();
	},
);
