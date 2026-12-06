import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { AmountsWorkspace } from "@/__tests__/components/amounts-workspace";
import { ReflectReports } from "@/components/reports/reflect-reports";
import { currentReportMonth } from "@/components/reports/report-date-range";
import { addMonths } from "@/lib/contracts/common";

afterEach(() => vi.unstubAllGlobals());

async function renderReports() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	await render(
		<QueryClientProvider client={client}>
			<AmountsWorkspace>
				<ReflectReports budgetId="report-budget" currency="USD" />
			</AmountsWorkspace>
		</QueryClientProvider>,
	);
}

it("switches report tabs and carries valid preset and custom date ranges into report requests", async () => {
	const reportRequests = vi.fn(async (url: string) => {
		const [path, query] = url.split("?");
		const selected = new URLSearchParams(query);
		const startMonth = selected.get("startMonth");
		const endMonth = selected.get("endMonth");
		if (path.endsWith("/spending-breakdown"))
			return Response.json({
				startMonth,
				endMonth,
				total: 12050,
				items: [
					{ categoryId: "dining", categoryName: "Dining Out", amount: 12050 },
				],
			});
		if (path.endsWith("/income-expense"))
			return Response.json({
				startMonth,
				endMonth,
				rows: [{ month: endMonth, income: 25000, expenses: 12050, net: 12950 }],
			});
		if (path.endsWith("/net-worth"))
			return Response.json({
				startMonth,
				endMonth,
				points:
					startMonth === "2020-01"
						? [{ month: endMonth, assets: 0, liabilities: 0, netWorth: 0 }]
						: [
								{
									month: startMonth,
									assets: 60000,
									liabilities: 20000,
									netWorth: 40000,
								},
								{
									month: endMonth,
									assets: 75000,
									liabilities: 20000,
									netWorth: 55000,
								},
							],
			});
		throw new Error(`Unexpected request ${url}`);
	});
	vi.stubGlobal("fetch", reportRequests);
	await renderReports();
	const month = currentReportMonth();
	const requestUrl = (report: string, startMonth: string, endMonth = month) =>
		`/api/budgets/report-budget/reports/${report}?startMonth=${startMonth}&endMonth=${endMonth}`;
	await expect
		.element(
			page
				.getByRole("table", { name: "Ranked spending categories" })
				.getByRole("row", { name: "Dining Out 100% $120.50" }),
		)
		.toBeVisible();
	expect(reportRequests).toHaveBeenCalledExactlyOnceWith(
		requestUrl("spending-breakdown", month),
	);
	await page.getByRole("button", { name: "Last 3 Months" }).click();
	await expect
		.element(page.getByLabelText("Start month"))
		.toHaveValue(addMonths(month, -2));
	await expect
		.poll(() => reportRequests.mock.calls.map(([url]) => url))
		.toContain(requestUrl("spending-breakdown", addMonths(month, -2)));
	const incomeTab = page.getByRole("tab", { name: "Income vs. Expense" });
	await incomeTab.click();
	await expect.element(incomeTab).toHaveAttribute("aria-selected", "true");
	await expect.element(page.getByText("51.8%", { exact: true })).toBeVisible();
	expect(reportRequests).toHaveBeenCalledWith(
		requestUrl("income-expense", addMonths(month, -2)),
	);
	await page.getByRole("tab", { name: "Net Worth" }).click();
	await expect
		.element(page.getByRole("table", { name: "Monthly net worth details" }))
		.toBeVisible();
	await expect.element(page.getByText("Latest Net Worth")).toBeVisible();
	expect(reportRequests).toHaveBeenCalledWith(
		requestUrl("net-worth", addMonths(month, -2)),
	);
	await page.getByLabelText("Start month").fill("2020-01");
	await page.getByLabelText("End month").fill("2020-03");
	await expect
		.element(page.getByText("No account balances in this date range."))
		.toBeVisible();
	await expect
		.poll(() => reportRequests.mock.calls.map(([url]) => url))
		.toContain(requestUrl("net-worth", "2020-01", "2020-03"));
	await page.getByLabelText("Start month").fill("2020-04");
	await expect
		.element(page.getByRole("alert"))
		.toMatchTextContent(/start month must be on or before/);
	expect(reportRequests).not.toHaveBeenCalledWith(
		requestUrl("net-worth", "2020-04", "2020-03"),
	);
});

it("masks spending amounts while preserving the 60:40 chart split", async () => {
	const month = currentReportMonth();
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (url === "/api/settings/hide-amounts" && init?.method === "PUT")
			return Response.json({});
		if (url.includes("/reports/spending-breakdown?"))
			return Response.json({
				startMonth: month,
				endMonth: month,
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
	await toggle.click();
	await expect
		.element(page.getByRole("definition"))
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
		const bar = entry.element().querySelector<HTMLElement>("[title]");
		if (!bar?.parentElement) throw new Error(`Missing chart bar for ${name}`);
		expect(bar.title).toBe("••••••");
		expect(
			(bar.getBoundingClientRect().width /
				bar.parentElement.getBoundingClientRect().width) *
				100,
		).toBeCloseTo(share, 1);
	}
	await toggle.click();
	await expect
		.element(table.getByRole("row", { name: "Food 60% $60.00" }))
		.toBeVisible();
});

it("masks monthly report totals and details without hiding dates or savings rates", async () => {
	const month = currentReportMonth();
	const range = { startMonth: month, endMonth: month };
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		const [path] = url.split("?");
		if (path === "/api/settings/hide-amounts" && init?.method === "PUT")
			return Response.json({});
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

	async function expectMaskedMonthlyDetails(name: string) {
		const table = page.getByRole("table", { name });
		await expect
			.element(table.getByRole("rowheader", { name: /^[A-Z][a-z]{2} \d{4}$/ }))
			.toBeVisible();
		await expect
			.element(table.getByRole("cell", { name: "••••••", exact: true }).nth(2))
			.toBeVisible();
		const cells = table.getByRole("cell").elements();
		expect(cells.map((cell) => cell.textContent)).toEqual([
			"••••••",
			"••••••",
			"••••••",
		]);
		await expect
			.element(page.getByRole("definition").nth(2))
			.toHaveTextContent("••••••");
		expect(
			page
				.getByRole("definition")
				.elements()
				.slice(0, 3)
				.map((definition) => definition.textContent),
		).toEqual(["••••••", "••••••", "••••••"]);
	}

	await expectMaskedMonthlyDetails("Monthly income and expense details");
	await expect.element(page.getByText("33.3%", { exact: true })).toBeVisible();
	await page.getByRole("tab", { name: "Net Worth" }).click();
	await expectMaskedMonthlyDetails("Monthly net worth details");
});

it("accepts 60 months but does not fetch any report for a longer range", async () => {
	const reportRequests = vi.fn(async (url: string) => {
		const months = new URL(url, window.location.origin).searchParams;
		return Response.json({
			startMonth: months.get("startMonth"),
			endMonth: months.get("endMonth"),
			total: 0,
			items: [],
		});
	});
	vi.stubGlobal("fetch", reportRequests);
	await renderReports();
	await expect
		.element(page.getByText("No spending in this date range."))
		.toBeVisible();
	const endMonth = page.getByLabelText("End month");
	await endMonth.fill("2004-12");
	await page.getByLabelText("Start month").fill("2000-01");
	await expect
		.poll(() => reportRequests.mock.lastCall?.[0])
		.toBe(
			"/api/budgets/report-budget/reports/spending-breakdown?startMonth=2000-01&endMonth=2004-12",
		);
	const requestCount = reportRequests.mock.calls.length;
	const error = page.getByRole("alert");
	await endMonth.fill("2005-01");
	await expect
		.element(error)
		.toHaveTextContent("Please select a range of 60 months or fewer.");
	await endMonth.fill("2026-12");
	await expect.element(endMonth).toHaveValue("2026-12");
	await page.getByRole("tab", { name: "Income vs. Expense" }).click();
	await page.getByRole("tab", { name: "Net Worth" }).click();
	await expect.element(error).toBeVisible();
	expect(reportRequests).toHaveBeenCalledTimes(requestCount);
});

it("shows empty states for no spending and all-zero monthly income and expenses", async () => {
	const month = currentReportMonth();
	const range = { startMonth: month, endMonth: month };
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
	const month = currentReportMonth();
	const range = { startMonth: month, endMonth: month };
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
