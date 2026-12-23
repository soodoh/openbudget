import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DRILL_DOWN } from "@/__tests__/components/reports/drill-down-stub";
import {
	renderReportsInShell,
	renderReportsPage,
	stubReports,
} from "@/__tests__/components/reports/reports-harness";

beforeEach(() => page.viewport(1280, 800));
afterEach(() => vi.unstubAllGlobals());

const button = (name: string) =>
	page.getByRole("button", { name, exact: true });
const drawer = page.getByRole("dialog", { name: /^Transactions for / });
const total = drawer.getByTestId("drill-down-total");
const search = drawer.getByLabelText("Search these transactions");
const spendingTable = page.getByRole("table", {
	name: "Ranked spending categories",
});
const diningFigure = spendingTable.getByRole("button", { name: "$120.50" });

const matrix = page.getByRole("table", {
	name: "Income and expenses by month",
});

/** The parameters of every drill-down request, oldest first. */
function drillDownRequests(urls: string[]) {
	return urls
		.filter((url) => url.includes("/reports/drill-down?"))
		.map((url) => {
			const params = new URLSearchParams(url.split("?")[1]);
			const json = (name: string) => JSON.parse(params.get(name) ?? "null");
			return {
				target: json("target"),
				filters: json("filters"),
				search: params.get("search"),
				cursor: params.get("cursor"),
				preset: params.get("preset"),
			};
		});
}

const rowNames = () =>
	drawer
		.getByTestId(/^drill-down-row-/)
		.elements()
		.map((row) => row.getAttribute("data-testid"));

async function openIncomeExpense() {
	await page.getByRole("tab", { name: "Income vs. Expense" }).click();
	await expect.element(matrix).toBeVisible();
}

async function excludePayeeStoreB() {
	await button("Filters").click();
	await button("Payees").click();
	await button("Exclude Payee Store B").click();
	await userEvent.keyboard("{Escape}");
	await expect
		.element(page.getByLabelText("Search filters"))
		.not.toBeInTheDocument();
}

it("lists the lines behind a clicked Category under the report", async () => {
	const { urls } = stubReports();
	await renderReportsPage();
	await expect
		.element(diningFigure)
		.toHaveAccessibleDescription("Show transactions for Dining Out");
	await diningFigure.click();

	await expect
		.element(drawer)
		.toHaveAccessibleName("Transactions for Dining Out");
	await expect.element(drawer).toHaveFocus();
	await expect.element(total).toHaveTextContent("Net spending $120.50");
	await expect.element(drawer.getByText("3 rows")).toBeVisible();
	expect(drillDownRequests(urls())).toEqual([
		{
			target: {
				role: "expense",
				filters: { include: { categoryIds: ["dining"] } },
			},
			filters: null,
			search: null,
			cursor: null,
			preset: "this_month",
		},
	]);
	await expect
		.element(
			drawer.getByRole("row", {
				name: "May 12, 2026 Checking Store A Needs Review Trip Dining Out Anniversary -$130.50 Register → for Store A, May 12, 2026",
			}),
		)
		.toBeVisible();
	await expect
		.element(
			drawer.getByRole("row", {
				name: "May 5, 2026 Visa No Payee Reviewed Dining Out -$20.00 Register → for No Payee, May 5, 2026",
			}),
		)
		.toBeVisible();

	// The report stays in view and marks the figure.
	await expect.element(diningFigure).toBeInViewport();
	await expect.element(diningFigure).toHaveAttribute("aria-current", "true");
	expect(diningFigure.element().getBoundingClientRect().bottom).toBeLessThan(
		drawer.element().getBoundingClientRect().top,
	);
});

it("switches to another figure, and closes with the report tab", async () => {
	const { urls } = stubReports({
		"drill-down": (params) => {
			const { role } = JSON.parse(params.get("target") ?? "{}");
			return {
				...DRILL_DOWN,
				total: { income: 25000, expense: 12050 }[role as string] ?? 12950,
			};
		},
	});
	await renderReportsPage();
	await page
		.getByTestId("report-stat-Total Spending")
		.getByRole("button")
		.click();
	await expect
		.element(drawer)
		.toHaveAccessibleName("Transactions for Total Spending");
	await search.fill("caf");
	await openIncomeExpense();
	await expect.element(drawer).not.toBeInTheDocument();

	const cell = (figure: string) =>
		matrix.getByTitle(`Show transactions for ${figure}, May 2026`);
	for (const [figure, name, shown] of [
		[cell("Income"), "Income", "Income $250.00"],
		[cell("Expenses"), "Expenses", "Net spending $120.50"],
		[cell("Net"), "Net", "Net $129.50"],
		[button("Income, May 2026: $250.00"), "Income", "Income $250.00"],
	] as const) {
		await figure.click();
		await expect
			.element(drawer)
			.toHaveAccessibleName(`Transactions for ${name}, May 2026`);
		await expect.element(total).toHaveTextContent(shown);
		await expect.element(search).toHaveValue("");
	}
	const targets = drillDownRequests(urls()).map(({ target }) => target);
	expect(targets[0]).toEqual({ role: "net_spending" });
	expect(targets.slice(2, 5)).toEqual([
		{ role: "income", month: "2026-05" },
		{ role: "expense", month: "2026-05" },
		{ month: "2026-05" },
	]);
});

it("opens from the keyboard and returns focus to the figure on Escape or Close", async () => {
	stubReports();
	await renderReportsPage();
	await expect.element(diningFigure).toBeVisible();
	const chartFigure = page
		.getByRole("list", { name: "Category shares of spending" })
		.getByRole("button", { name: "$120.50" });

	(chartFigure.element() as HTMLElement).focus();
	await userEvent.keyboard("{Enter}");
	await expect.element(drawer).toHaveFocus();
	await search.click();
	await userEvent.keyboard("{Escape}");
	await expect.element(drawer).not.toBeInTheDocument();
	await expect.element(chartFigure).toHaveFocus();

	await userEvent.keyboard("{Tab}");
	await expect.element(diningFigure).toHaveFocus();
	await userEvent.keyboard(" ");
	await button("Close transactions").click();
	await expect.element(drawer).not.toBeInTheDocument();
	await expect.element(diningFigure).toHaveFocus();
});

it("follows the filters, and still returns focus once they redraw or remove the figure", async () => {
	const { requests, urls } = stubReports({
		"drill-down": (params) =>
			params.has("filters")
				? { ...DRILL_DOWN, total: 9000, count: 1, rows: [DRILL_DOWN.rows[1]] }
				: DRILL_DOWN,
	});
	await renderReportsPage();
	await diningFigure.click();
	await expect.element(total).toHaveTextContent("Net spending $120.50");

	await excludePayeeStoreB();
	await expect.element(total).toHaveTextContent("Net spending $90.00");
	expect(rowNames()).toEqual(["drill-down-row-refund"]);
	expect(drillDownRequests(urls()).at(-1)?.filters).toEqual({
		include: {},
		exclude: { payeeIds: ["store-b"] },
	});
	await button("Close transactions").click();
	await expect.element(diningFigure).toHaveFocus();

	// The next filter leaves no spending, so the figure is gone.
	await diningFigure.click();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) =>
			url.includes("/spending-breakdown?")
				? Response.json({
						startDate: "2026-05-01",
						endDate: "2026-05-31",
						total: 0,
						items: [],
						positiveInflowCategories: [],
					})
				: requests(url),
		),
	);
	await page.getByRole("button", { name: "Filters 1 active" }).click();
	await button("Payees 1 selected").click();
	await button("Exclude No Payee").click();
	await userEvent.keyboard("{Escape}");
	await expect
		.element(
			page.getByText("No spending matches the filters in this date range."),
		)
		.toBeVisible();
	await button("Close transactions").click();
	await expect
		.element(page.getByRole("tabpanel", { name: "Spending Breakdown" }))
		.toHaveFocus();
});

it("searches and pages through every row without changing the total or the report", async () => {
	const { urls } = stubReports({
		"drill-down": (params) => {
			const rows = DRILL_DOWN.rows;
			if (params.get("search") === "split")
				return { ...DRILL_DOWN, matchCount: 1, rows: [rows[2]] };
			if (params.has("search"))
				return { ...DRILL_DOWN, matchCount: 0, rows: [] };
			return params.get("cursor") === "next"
				? { ...DRILL_DOWN, rows: [rows[2]] }
				: { ...DRILL_DOWN, rows: rows.slice(0, 2), nextCursor: "next" };
		},
	});
	await renderReportsPage();
	await diningFigure.click();
	await expect.element(button("Load More")).toBeVisible();
	expect(rowNames()).toEqual([
		"drill-down-row-bought",
		"drill-down-row-refund",
	]);

	// Finds a row that has not been loaded.
	await search.fill(" split ");
	await expect.element(drawer.getByText("1 of 3 rows")).toBeVisible();
	await expect.poll(rowNames).toEqual(["drill-down-row-split-line"]);
	await expect.element(total).toHaveTextContent("Net spending $120.50");
	await search.fill("zzz");
	await expect
		.element(drawer.getByText("No transactions match this search."))
		.toBeVisible();

	await search.fill("");
	await button("Load More").click();
	await expect
		.poll(rowNames)
		.toEqual([
			"drill-down-row-bought",
			"drill-down-row-refund",
			"drill-down-row-split-line",
		]);
	await expect.element(button("Load More")).not.toBeInTheDocument();
	expect(
		urls().filter((url) => url.includes("/spending-breakdown?")),
	).toHaveLength(1);
});

it("jumps to a split line's parent transaction in its account Register", async () => {
	stubReports();
	const router = await renderReportsPage();
	await diningFigure.click();
	await drawer
		.getByTestId("drill-down-row-split-line")
		.getByRole("link", { name: "Register → for No Payee, May 5, 2026" })
		.click();
	await expect
		.element(page.getByRole("heading", { name: "Register" }))
		.toBeVisible();
	expect(router.state.location).toMatchObject({
		pathname: "/budgets/report-budget/accounts/visa",
		search: { transactionId: "split-parent" },
	});
});

/** Checks the text, and the attributes that name or describe an element. */
function expectNoAmounts() {
	const labels = [...document.querySelectorAll("[aria-label], [title]")].map(
		(element) =>
			`${element.getAttribute("aria-label")} ${element.getAttribute("title")}`,
	);
	expect([document.body.textContent, ...labels].join(" ")).not.toMatch(
		/\$|\d\.\d\d/,
	);
}

it("masks every amount and label with Hide Amounts, including while open", async () => {
	stubReports();
	await renderReportsPage();
	await diningFigure.click();
	await expect.element(total).toHaveTextContent("Net spending $120.50");
	await button("Hide Amounts").click();

	await expect.element(total).toHaveTextContent("Net spending ••••••");
	await expect
		.element(
			drawer.getByRole("row", {
				name: "May 11, 2026 Checking Store A Reviewed Dining Out •••••• Register → for Store A, May 11, 2026",
			}),
		)
		.toBeVisible();
	expectNoAmounts();

	await openIncomeExpense();
	await button("Expenses, May 2026: ••••••").click();
	await expect.element(total).toHaveTextContent("Net spending ••••••");
	expectNoAmounts();
});

it("opens for a Viewer, with nothing to edit", async () => {
	stubReports({ role: "viewer" });
	await renderReportsPage();
	await diningFigure.click();
	await expect.element(total).toHaveTextContent("Net spending $120.50");
	expect(
		drawer
			.getByRole("button")
			.elements()
			.map((control) => control.getAttribute("aria-label")),
	).toEqual(["Close transactions"]);
	expect(drawer.element().querySelectorAll("input, select")).toHaveLength(1);
	await expect.element(search).toBeEnabled();
});

it("explains a drill-down that fails to load", async () => {
	const { requests } = stubReports();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) =>
			url.includes("/drill-down?")
				? Response.json({ error: "Category not found" }, { status: 404 })
				: requests(url),
		),
	);
	await renderReportsPage();
	await diningFigure.click();
	await expect
		.element(drawer.getByRole("alert"))
		.toHaveTextContent("Category not found");
});

it.each([
	[1280, 600],
	[360, 600],
	// A landscape phone.
	[667, 375],
])(
	"sits at the bottom of the page without widening it at %ix%i",
	async (width, height) => {
		await renderReportsInShell(width, { height });
		await diningFigure.click();
		await expect.element(total).toHaveTextContent("Net spending $120.50");

		const scroller = document.documentElement;
		expect(scroller.scrollWidth).toBeLessThanOrEqual(width);
		const box = drawer.element().getBoundingClientRect();
		expect(box.left).toBeGreaterThanOrEqual(0);
		expect(box.right).toBeLessThanOrEqual(width);
		expect(box.bottom).toBeLessThanOrEqual(height);
		expect(box.bottom).toBeGreaterThan(height - 40);
		// The clicked figure stays visible between the command bar and the drawer.
		const figure = diningFigure.element().getBoundingClientRect();
		const bar = page
			.getByRole("region", { name: "Report controls" })
			.element()
			.getBoundingClientRect();
		expect(figure.top).toBeGreaterThanOrEqual(Math.max(0, bar.bottom));
		expect(figure.bottom).toBeLessThanOrEqual(box.top);

		// Every detail is there, and the row fits the drawer.
		const row = drawer.getByTestId("drill-down-row-bought");
		await expect
			.element(row.getByText(/Anniversary/).first())
			.toBeInTheDocument();
		await expect
			.element(row.getByRole("link", { name: /^Register/ }))
			.toBeInViewport();
		const table = drawer.getByRole("table").element();
		expect(table.scrollWidth).toBeLessThanOrEqual(drawer.element().clientWidth);
		await search.fill("trip");
		await button("Close transactions").click();
		await expect.element(diningFigure).toHaveFocus();
	},
);
