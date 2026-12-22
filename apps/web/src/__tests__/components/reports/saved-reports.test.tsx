import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { mayIncomeExpense } from "@/__tests__/components/reports/income-expense-stub";
import {
	ANA,
	BEN,
	renderReportsPage,
	stubReports,
} from "@/__tests__/components/reports/reports-harness";
import { savedReportsStub } from "@/__tests__/components/reports/saved-reports-stub";
import {
	type ReportFiltersInput,
	reportFiltersInput,
} from "@/lib/contracts/report-filters";
import type { SavedReport } from "@/lib/contracts/saved-reports";

beforeEach(() => page.viewport(1280, 800));
afterEach(() => vi.unstubAllGlobals());

const button = (name: string) =>
	page.getByRole("button", { name, exact: true });
const tab = (name: string) => page.getByRole("tab", { name });
/** The menu's button, which names the loaded report. */
const menuButton = page.getByRole("button", { name: /^Saved Report/ });
const reportItem = (name: string | RegExp) =>
	page.getByRole("menuitemradio", { name });

const saved = (
	report: Partial<Omit<SavedReport, "filters">> & {
		filters?: ReportFiltersInput;
	},
): SavedReport => ({
	id: report.name ?? "food",
	name: "Food",
	reportType: "spending_breakdown",
	groupingMode: null,
	period: { kind: "relative", preset: "this_month" },
	...report,
	filters: reportFiltersInput.parse(report.filters ?? {}),
});
const FOOD_WITHOUT_STORE_B = {
	include: { categoryGroupIds: ["food"] },
	exclude: { payeeIds: ["store-b"] },
} satisfies ReportFiltersInput;

/** The query of the latest request for `report`, with its filters parsed. */
function lastQuery(urls: string[], report: string) {
	const url = urls
		.filter((each) => each.includes(`/reports/${report}?`))
		.at(-1);
	const query = Object.fromEntries(new URLSearchParams(url?.split("?")[1]));
	return query.filters
		? { ...query, filters: JSON.parse(query.filters) }
		: query;
}

async function load(name: string) {
	await menuButton.click();
	await reportItem(new RegExp(`^${name}`)).click();
	await expect
		.element(page.getByRole("button", { name: `Saved Report: ${name}` }))
		.toBeVisible();
}

async function saveAs(name: string) {
	await button("Save Report").click();
	await page.getByLabelText("Report name").fill(name);
	await button("Save").click();
}

async function setFilter(section: string, name: string) {
	await page.getByRole("button", { name: /^Filters/ }).click();
	await page.getByRole("button", { name: new RegExp(`^${section}`) }).click();
	await button(name).click();
	await userEvent.keyboard("{Escape}");
	await expect
		.element(page.getByLabelText("Search filters"))
		.not.toBeInTheDocument();
}

const modified = page.getByText("Modified", { exact: true });

it("saves the current type, grouping, period and filters, and marks later changes as modified", async () => {
	const { requests } = stubReports({ mode: "forecast" });
	await renderReportsPage();
	await tab("Income vs. Expense").click();
	await button("Payee").click();
	await page.getByRole("button", { name: "Date preset: This Month" }).click();
	await reportItem("Last 3 Months").click();
	await setFilter("Categories", "Include Category Group Food");

	await saveAs("Food income");

	await expect.element(button("Saved Report: Food income")).toBeInTheDocument();
	expect(page.getByLabelText("Report name").elements()).toHaveLength(0);
	const [url, init] =
		requests.mock.calls.find(([, init]) => init?.method === "POST") ?? [];
	expect(url).toBe("/api/budgets/report-budget/saved-reports");
	expect(JSON.parse(String(init?.body))).toEqual({
		name: "Food income",
		reportType: "income_expense",
		groupingMode: "payee",
		period: { kind: "relative", preset: "last_3_months" },
		filters: reportFiltersInput.parse({
			include: { categoryGroupIds: ["food"] },
		}),
	});
	expect(modified.elements()).toHaveLength(0);

	await button("Category").click();
	await expect.element(modified).toBeVisible();
	await button("Payee").click();
	await expect.element(modified).not.toBeInTheDocument();
	await tab("Spending Trends").click();
	await expect.element(modified).toBeVisible();

	// The menu lists it for everyone, unchanged.
	await load("Food income");
	await expect
		.element(tab("Income vs. Expense"))
		.toHaveAttribute("aria-selected", "true");
	expect(modified.elements()).toHaveLength(0);
});

it("saves what the open report uses: Payee income in Zero-Based Mode, and no Category filter on Net Worth", async () => {
	const { requests } = stubReports();
	await renderReportsPage();
	const posted = () =>
		requests.mock.calls
			.filter(([, init]) => init?.method === "POST")
			.map(([, init]) => JSON.parse(String(init?.body)));
	await tab("Income vs. Expense").click();
	await setFilter("Categories", "Include Category Group Food");
	await saveAs("Income");
	await expect.element(button("Saved Report: Income")).toBeInTheDocument();
	expect(posted()[0]).toMatchObject({
		reportType: "income_expense",
		groupingMode: "payee",
	});
	expect(modified.elements()).toHaveLength(0);

	await tab("Net Worth").click();
	await saveAs("Wealth");
	await expect.element(button("Saved Report: Wealth")).toBeInTheDocument();
	expect(posted()[1]).toMatchObject({
		reportType: "net_worth",
		groupingMode: null,
		filters: reportFiltersInput.parse({}),
	});
	expect(modified.elements()).toHaveLength(0);
});

const FULL_FILTERS = {
	include: {
		accountFamilies: ["cash"],
		categoryIds: [null],
		tagIds: ["vacation", "work"],
	},
	exclude: { payeeIds: ["store-b", null], attributedUserIds: ["ben"] },
	tagMatch: "all",
} satisfies ReportFiltersInput;
const FLEX_FILTERS = {
	...FULL_FILTERS,
	include: { ...FULL_FILTERS.include, flexBuckets: ["flex"] },
} satisfies ReportFiltersInput;
const ACCOUNT_FILTERS = {
	include: { accountIds: ["house"] },
	exclude: { attributedUserIds: [null] },
} satisfies ReportFiltersInput;
const ONE_DAY = { startDate: "2026-02-03", endDate: "2026-02-03" };

it.each([
	{ mode: "zero_based", filters: FULL_FILTERS, grouping: "payee" },
	{ mode: "forecast", filters: FLEX_FILTERS, grouping: "payee" },
] as const)(
	"loads every report type with its whole setup in $mode",
	async ({ mode, filters, grouping }) => {
		const { urls } = stubReports({
			mode,
			members: [ANA, BEN],
			savedReports: savedReportsStub([
				saved({ name: "Breakdown", filters }),
				saved({
					name: "Trends",
					reportType: "spending_trends",
					period: { kind: "fixed", ...ONE_DAY },
					filters,
				}),
				saved({
					name: "Income",
					reportType: "income_expense",
					groupingMode: grouping,
					period: { kind: "relative", preset: "last_90_days" },
					filters,
				}),
				saved({
					name: "Wealth",
					reportType: "net_worth",
					period: { kind: "relative", preset: "all_time" },
					filters: ACCOUNT_FILTERS,
				}),
			]),
		});
		await renderReportsPage();

		for (const [name, tabName, report, query] of [
			["Trends", "Spending Trends", "spending-trends", { ...ONE_DAY, filters }],
			[
				"Wealth",
				"Net Worth",
				"net-worth",
				{ preset: "all_time", filters: ACCOUNT_FILTERS },
			],
			[
				"Income",
				"Income vs. Expense",
				"income-expense",
				{ preset: "last_90_days", grouping, filters },
			],
			[
				"Breakdown",
				"Spending Breakdown",
				"spending-breakdown",
				{ preset: "this_month", filters },
			],
		] as const) {
			await load(name);
			await expect
				.element(tab(tabName))
				.toHaveAttribute("aria-selected", "true");
			await expect
				.poll(() => lastQuery(urls(), report))
				.toEqual({ ...query, comparison: "prior_period" });
			expect(modified.elements()).toHaveLength(0);
		}
	},
);

it("lets a Viewer load a report and explore, without a save control or changing the saved copy", async () => {
	const { requests, urls } = stubReports({
		role: "viewer",
		savedReports: savedReportsStub([
			saved({
				name: "Food",
				reportType: "income_expense",
				groupingMode: "payee",
				period: { kind: "relative", preset: "last_3_months" },
				filters: FOOD_WITHOUT_STORE_B,
			}),
		]),
		"income-expense": (params) =>
			mayIncomeExpense(
				0,
				params.get("filters")?.includes("store-b") ? 14_000 : 14_700,
			),
	});
	await renderReportsPage();
	await load("Food");
	const expenses = page
		.getByTestId("report-stat-Total Expenses")
		.getByRole("definition");
	await expect.element(expenses).toHaveTextContent("$140.00");

	await page.getByRole("button", { name: "Filters 2 active" }).click();
	await button("Remove Payee is not Store B").click();
	await userEvent.keyboard("{Escape}");

	await expect.element(expenses).toHaveTextContent("$147.00");
	await expect.element(modified).toBeVisible();
	expect(button("Save Report").elements()).toHaveLength(0);
	expect(
		requests.mock.calls.filter(([, init]) => init?.method === "POST"),
	).toEqual([]);

	// Choosing the loaded report again brings its saved setup back.
	await load("Food");
	await expect.element(expenses).toHaveTextContent("$140.00");
	await expect.element(modified).not.toBeInTheDocument();
	await expect
		.poll(() => lastQuery(urls(), "income-expense"))
		.toMatchObject({ filters: FOOD_WITHOUT_STORE_B });
});

it("returns Include current month and the comparison to their defaults on load", async () => {
	stubReports({
		savedReports: savedReportsStub([
			saved({
				name: "Income",
				reportType: "income_expense",
				groupingMode: "payee",
			}),
		]),
	});
	await renderReportsPage();
	await load("Income");
	const includeCurrentMonth = page.getByRole("checkbox", {
		name: "Include current month",
	});
	await includeCurrentMonth.click();
	await expect.element(includeCurrentMonth).toBeChecked();
	const compareWith = page.getByRole("combobox", { name: "Compare with" });
	await compareWith.selectOptions("Trailing average");
	await expect.element(compareWith).toHaveValue("trailing_average");
	// Neither is part of the saved setup.
	expect(modified.elements()).toHaveLength(0);

	await load("Income");
	await expect.element(includeCurrentMonth).not.toBeChecked();
	await expect.element(compareWith).toHaveValue("prior_period");
});

it.each(["editor", "viewer"] as const)(
	"says when there is nothing to load, for the %s role",
	async (role) => {
		stubReports({
			role,
			// Cash Flow has no report to open yet.
			savedReports: savedReportsStub([
				saved({ name: "Flow", reportType: "cash_flow" }),
			]),
		});
		await renderReportsPage();
		await menuButton.click();
		await expect
			.element(page.getByRole("menuitem", { name: "No Saved Reports yet." }))
			.toBeVisible();
		expect(page.getByRole("menuitemradio").elements()).toHaveLength(0);
		await userEvent.keyboard("{Escape}");
		await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
		expect(button("Save Report").elements()).toHaveLength(
			role === "viewer" ? 0 : 1,
		);
	},
);

it("needs a name, cancels with Escape, and keeps the name when saving fails", async () => {
	stubReports({ savedReports: savedReportsStub([], "Tag not found") });
	await renderReportsPage();
	await button("Save Report").click();
	const name = page.getByLabelText("Report name");
	await expect.element(name).toHaveFocus();
	await name.fill("   ");
	await expect.element(button("Save")).toBeDisabled();
	await userEvent.keyboard("{Escape}");
	await expect.element(name).not.toBeInTheDocument();
	await expect.element(button("Save Report")).toHaveFocus();

	await saveAs("Trips");
	await expect
		.element(page.getByRole("alert"))
		.toHaveTextContent("Tag not found");
	await expect.element(name).toHaveValue("Trips");
	await expect.element(button("Saved Reports")).toBeVisible();
});

it("reports a list that fails to load", async () => {
	stubReports({ savedReports: savedReportsStub([], "Broken") });
	await renderReportsPage();
	await menuButton.click();
	await expect
		.element(page.getByRole("alert"))
		.toHaveTextContent("Unable to load Saved Reports.");
});

it("keeps a long name and its modified marker inside the command bar on a phone", async () => {
	await page.viewport(320, 700);
	const name = "Everything we spent on the summer trip to Japan";
	stubReports({ savedReports: savedReportsStub([saved({ name })]) });
	await renderReportsPage();
	await load(name);
	await tab("Net Worth").click();
	await expect.element(modified).toBeVisible();

	const bar = page.getByRole("region", { name: "Report controls" });
	const right = (element: Element) => element.getBoundingClientRect().right;
	expect(right(menuButton.element())).toBeLessThan(right(bar.element()));
	expect(right(modified.element())).toBeLessThan(right(menuButton.element()));
});
