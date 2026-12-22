import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import {
	AmountsWorkspace,
	stubAmountsWorkspaceFetch,
} from "@/__tests__/components/amounts-workspace";
import { AppShell } from "@/components/app-shell";
import { Reports } from "@/components/reports/reports";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/lib/theme";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

const MAY = { startDate: "2026-05-01", endDate: "2026-05-31" };

function reportStat(label: string) {
	return page.getByTestId(`report-stat-${label}`).getByRole("definition");
}

async function renderReports() {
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

const requestUrl = (report: string, query: string) =>
	`/api/budgets/report-budget/reports/${report}?${query}`;

/** Answers every report, for May 2026 or the custom dates asked for. */
function stubReports() {
	const requests = vi.fn(async (url: string) => {
		const [path, query] = url.split("?");
		const params = new URLSearchParams(query);
		const range = {
			startDate: params.get("startDate") ?? MAY.startDate,
			endDate: params.get("endDate") ?? MAY.endDate,
		};
		if (path.endsWith("/spending-breakdown"))
			return Response.json({
				...range,
				total: 12050,
				items: [
					{ categoryId: "dining", categoryName: "Dining Out", amount: 12050 },
				],
			});
		if (path.endsWith("/income-expense"))
			return Response.json({
				...range,
				rows: [
					{ month: "2026-05", income: 25000, expenses: 12050, net: 12950 },
				],
			});
		if (path.endsWith("/net-worth"))
			return Response.json({
				...range,
				points: [
					{
						month: "2026-05",
						assets: 75000,
						liabilities: 20000,
						netWorth: 55000,
					},
				],
			});
		throw new Error(`Unexpected request ${url}`);
	});
	vi.stubGlobal("fetch", requests);
	return {
		requests,
		urls: () => requests.mock.calls.map(([url]) => url),
	};
}

async function openCustomRange() {
	await page.getByRole("button", { name: "Custom range" }).click();
	return {
		start: page.getByLabelText("Start date"),
		end: page.getByLabelText("End date"),
		apply: page.getByRole("button", { name: "Apply" }),
	};
}

it("applies the chosen preset to every report tab and shows the dates it resolved to", async () => {
	const { urls } = stubReports();
	await renderReports();
	await expect
		.element(
			page
				.getByRole("table", { name: "Ranked spending categories" })
				.getByRole("row", { name: "Dining Out 100% $120.50" }),
		)
		.toBeVisible();
	await expect
		.element(page.getByText("May 1, 2026 – May 31, 2026"))
		.toBeVisible();
	expect(urls()).toEqual([
		requestUrl("spending-breakdown", "preset=this_month"),
	]);

	await page.getByRole("button", { name: "Date preset: This Month" }).click();
	await expect
		.element(page.getByRole("menuitemradio", { name: "This Month" }))
		.toHaveAttribute("aria-checked", "true");
	expect(
		page
			.getByRole("menuitemradio")
			.elements()
			.map((item) => item.textContent),
	).toEqual([
		"This Month",
		"Last Month",
		"Last 3 Months",
		"Last 6 Months",
		"Last 12 Months",
		"This Quarter",
		"Last 2 Quarters",
		"YTD",
		"Last Year",
		"All Time",
		"Last 7 Days",
		"Last 30 Days",
		"Last 90 Days",
	]);
	await page.getByRole("menuitemradio", { name: "Last 2 Quarters" }).click();
	await expect
		.element(page.getByRole("button", { name: "Date preset: Last 2 Quarters" }))
		.toBeVisible();
	await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
	await expect
		.poll(urls)
		.toContain(requestUrl("spending-breakdown", "preset=last_2_quarters"));

	const incomeTab = page.getByRole("tab", { name: "Income vs. Expense" });
	await incomeTab.click();
	await expect.element(incomeTab).toHaveAttribute("aria-selected", "true");
	await expect.element(page.getByText("51.8%", { exact: true })).toBeVisible();
	await page.getByRole("tab", { name: "Net Worth" }).click();
	await expect
		.element(page.getByRole("table", { name: "Monthly net worth details" }))
		.toBeVisible();
	expect(urls().slice(2)).toEqual([
		requestUrl("income-expense", "preset=last_2_quarters"),
		requestUrl("net-worth", "preset=last_2_quarters"),
	]);
});

it("applies a custom day range, starting from the dates of the current preset", async () => {
	// Still May 31 in the Budget's timezone.
	vi.useFakeTimers({
		toFake: ["Date"],
		now: new Date("2026-06-01T03:00:00Z"),
	});
	const { urls } = stubReports();
	await renderReports();
	const { start, end, apply } = await openCustomRange();
	await expect.element(start).toHaveValue("2026-05-01");
	await expect.element(end).toHaveValue("2026-05-31");

	await start.fill("2026-05-10");
	await end.fill("2026-05-20");
	expect(urls()).toHaveLength(1);
	await apply.click();

	await expect.element(apply).not.toBeInTheDocument();
	await expect
		.element(
			page.getByRole("button", {
				name: "Custom range: May 10, 2026 – May 20, 2026",
			}),
		)
		.toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Date presets" }))
		.toBeVisible();
	const query = "startDate=2026-05-10&endDate=2026-05-20";
	await expect.poll(urls).toContain(requestUrl("spending-breakdown", query));
	await page.getByRole("tab", { name: "Net Worth" }).click();
	await expect.poll(urls).toContain(requestUrl("net-worth", query));
});

it("explains an invalid, reversed or over-cap range and requests no report for it", async () => {
	const { requests, urls } = stubReports();
	await renderReports();
	await expect
		.element(page.getByRole("table", { name: "Ranked spending categories" }))
		.toBeVisible();
	const { start, end, apply } = await openCustomRange();
	const alert = page.getByRole("alert");

	for (const [startDate, endDate, message] of [
		["", "2026-05-20", "Choose a valid start and end date."],
		[
			"2026-05-21",
			"2026-05-20",
			"The start date must be on or before the end date.",
		],
		[
			"2000-01-31",
			"2005-01-01",
			"Choose a range of 60 months or fewer, counting partial months.",
		],
	]) {
		await start.fill(startDate);
		await end.fill(endDate);
		await apply.click();
		await expect.element(alert).toHaveTextContent(message);
		await expect.element(start).toHaveAttribute("aria-invalid", "true");
		await expect.element(start).toHaveAccessibleDescription(message);
	}
	expect(requests).toHaveBeenCalledTimes(1);

	await end.fill("2004-12-31");
	await apply.click();
	await expect
		.poll(urls)
		.toContain(
			requestUrl(
				"spending-breakdown",
				"startDate=2000-01-31&endDate=2004-12-31",
			),
		);
	await expect.element(alert).not.toBeInTheDocument();
});

it("shows the server's message when it refuses a range", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async () =>
			Response.json({ error: "Choose a shorter range." }, { status: 400 }),
		),
	);
	await renderReports();
	await expect
		.element(page.getByRole("alert"))
		.toHaveTextContent("Choose a shorter range.");
	await expect
		.element(page.getByRole("button", { name: "Date preset: This Month" }))
		.toBeVisible();
});

/** The page as the app lays it out, to test scrolling. */
async function renderReportsInShell(width: number) {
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

it.each([1280, 360])(
	"keeps the command bar usable while the report scrolls at %ipx",
	async (width) => {
		await renderReportsInShell(width);
		const scroller = document.documentElement;
		expect(scroller.scrollWidth).toBeLessThanOrEqual(width);
		const spacer = document.createElement("div");
		spacer.style.height = "2000px";
		page.getByRole("tabpanel").element().append(spacer);

		window.scrollTo(0, 1500);
		await expect.poll(() => window.scrollY).toBe(1500);
		const bar = page.getByRole("region", { name: "Report controls" });
		const box = bar.element().getBoundingClientRect();
		expect(box.top).toBeGreaterThanOrEqual(0);
		expect(box.bottom).toBeLessThan(150);
		expect(box.right).toBeLessThanOrEqual(width);

		const { start, apply } = await openCustomRange();
		await start.fill("2026-05-10");
		const form = apply.element().getBoundingClientRect();
		expect(form.left).toBeGreaterThanOrEqual(0);
		expect(form.right).toBeLessThanOrEqual(width);
		expect(scroller.scrollWidth).toBeLessThanOrEqual(width);
		await page.getByLabelText("End date").fill("2026-05-20");
		await apply.click();
		await expect
			.element(page.getByRole("button", { name: /^Custom range: May 10/ }))
			.toBeInViewport();
	},
);

it("masks spending amounts while preserving the 60:40 chart split", async () => {
	stubAmountsWorkspaceFetch(async (url) => {
		if (url.includes("/reports/spending-breakdown?"))
			return Response.json({
				...MAY,
				total: 10000,
				items: [
					{ categoryId: "food", categoryName: "Food", amount: 6000 },
					{ categoryId: "fuel", categoryName: "Fuel", amount: 4000 },
				],
			});
		throw new Error(`Unexpected request ${url}`);
	});
	await renderReports();
	const chart = page.getByRole("list", { name: "Category shares of spending" });
	const table = page.getByRole("table", { name: "Ranked spending categories" });
	const toggle = page.getByRole("button", { name: "Hide Amounts" });
	await expect
		.element(table.getByRole("row", { name: "Food 60% $60.00" }))
		.toBeVisible();
	const foodBar = chart
		.getByRole("listitem")
		.filter({ hasText: "Food" })
		.getByTestId("spending-bar");
	await expect.element(foodBar).toHaveAttribute("title", "$60.00");
	await toggle.click();
	await expect
		.element(reportStat("Total Spending"))
		.toHaveTextContent("••••••");
	await expect
		.element(table.getByRole("row", { name: "Food 60% ••••••" }))
		.toBeVisible();
	await expect
		.element(table.getByRole("row", { name: "Fuel 40% ••••••" }))
		.toBeVisible();
	for (const [name, share] of [
		["Food", 60],
		["Fuel", 40],
	] as const) {
		const entry = chart.getByRole("listitem").filter({ hasText: name });
		await expect
			.element(entry.getByText(`${share}%`, { exact: true }))
			.toBeVisible();
		await expect
			.element(entry.getByText("••••••", { exact: true }))
			.toBeVisible();
		const bar = entry.getByTestId("spending-bar");
		await expect.element(bar).toHaveAttribute("title", "••••••");
		const barWidth = bar.element().getBoundingClientRect().width;
		const trackWidth = entry
			.getByTestId("spending-bar-track")
			.element()
			.getBoundingClientRect().width;
		expect((barWidth / trackWidth) * 100).toBeCloseTo(share, 1);
	}
	await toggle.click();
	await expect
		.element(table.getByRole("row", { name: "Food 60% $60.00" }))
		.toBeVisible();
});

it("masks monthly report totals and details without hiding dates or savings rates", async () => {
	const month = "2026-05";
	const range = MAY;
	stubAmountsWorkspaceFetch(async (url) => {
		const [path] = url.split("?");
		if (path.endsWith("/spending-breakdown"))
			return Response.json({ ...range, total: 0, items: [] });
		if (path.endsWith("/income-expense"))
			return Response.json({
				...range,
				rows: [{ month, income: 6000, expenses: 4000, net: 2000 }],
			});
		if (path.endsWith("/net-worth"))
			return Response.json({
				...range,
				points: [{ month, assets: 2000, liabilities: 6000, netWorth: -4000 }],
			});
		throw new Error(`Unexpected request ${url}`);
	});
	await renderReports();
	await page.getByRole("tab", { name: "Income vs. Expense" }).click();
	await expect
		.element(page.getByRole("cell", { name: "$60.00" }))
		.toBeVisible();
	await page.getByRole("button", { name: "Hide Amounts" }).click();

	async function expectMaskedMonthlyDetails(name: string, metrics: string[]) {
		const table = page.getByRole("table", { name });
		await expect
			.element(
				table.getByRole("row", {
					name: /^[A-Z][a-z]{2} \d{4} •••••• •••••• ••••••$/,
				}),
			)
			.toBeVisible();
		for (const metric of metrics) {
			await expect.element(reportStat(metric)).toHaveTextContent("••••••");
		}
	}

	await expectMaskedMonthlyDetails("Monthly income and expense details", [
		"Total Income",
		"Total Expenses",
		"Net Savings",
	]);
	await expect.element(reportStat("Savings Rate")).toHaveTextContent("33.3%");
	await page.getByRole("tab", { name: "Net Worth" }).click();
	await expectMaskedMonthlyDetails("Monthly net worth details", [
		"Latest Assets",
		"Latest Liabilities",
		"Latest Net Worth",
	]);
});

it("shows empty states for no spending and all-zero monthly income and expenses", async () => {
	const month = "2026-05";
	const range = MAY;
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			const [path] = url.split("?");
			if (path.endsWith("/spending-breakdown"))
				return Response.json({ ...range, total: 0, items: [] });
			if (path.endsWith("/income-expense"))
				return Response.json({
					...range,
					rows: [{ month, income: 0, expenses: 0, net: 0 }],
				});
			throw new Error(`Unexpected request ${url}`);
		}),
	);
	await renderReports();
	await expect
		.element(page.getByText("No spending in this date range."))
		.toBeVisible();
	await expect.element(page.getByRole("table")).not.toBeInTheDocument();
	await page.getByRole("tab", { name: "Income vs. Expense" }).click();
	await expect
		.element(page.getByText("No income or expenses in this date range."))
		.toBeVisible();
	await expect.element(page.getByRole("table")).not.toBeInTheDocument();
});

it("renders refund-only negative monthly expenses without triggering empty state or negative bar heights", async () => {
	const month = "2026-05";
	const range = MAY;
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			const [path] = url.split("?");
			if (path.endsWith("/spending-breakdown"))
				return Response.json({ ...range, total: 0, items: [] });
			if (path.endsWith("/income-expense"))
				return Response.json({
					...range,
					rows: [{ month, income: 0, expenses: -5000, net: 5000 }],
				});
			throw new Error(`Unexpected request ${url}`);
		}),
	);
	await renderReports();
	await page.getByRole("tab", { name: "Income vs. Expense" }).click();
	await expect
		.element(page.getByText("No income or expenses in this date range."))
		.not.toBeInTheDocument();
	await expect
		.element(
			page.getByRole("table", { name: "Monthly income and expense details" }),
		)
		.toBeVisible();
	await expect
		.element(page.getByRole("cell", { name: "-$50.00" }))
		.toBeVisible();
	await expect
		.element(page.getByRole("cell", { name: "$50.00" }))
		.toBeVisible();
});
