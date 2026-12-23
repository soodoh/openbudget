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
	removedFilters: [],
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
	// A report that lost filters loads as modified.
	await expect
		.element(
			page.getByRole("button", {
				name: new RegExp(`^Saved Report: ${name}( Modified)?$`),
			}),
		)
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

const spendingGroups = page.getByRole("combobox", {
	name: "Group spending by",
});
const spendFromGoal = page.getByRole("checkbox", {
	name: "Include Spend from Goal",
});

it("saves Cash Flow's grouping, dates, filters and Spend from Goal, and loads them back", async () => {
	const { requests, urls } = stubReports({ mode: "forecast" });
	await renderReportsPage("?report=cash_flow");
	await spendingGroups.selectOptions("Flex Bucket");
	await page.getByRole("button", { name: "Date preset: This Month" }).click();
	await reportItem("Last 3 Months").click();
	await setFilter("Payees", "Exclude Payee Store B");
	await spendFromGoal.click();
	await saveAs("Flow");
	await expect.element(button("Saved Report: Flow")).toBeInTheDocument();
	const setup = {
		reportType: "cash_flow",
		groupingMode: "flex_bucket",
		period: { kind: "relative", preset: "last_3_months" },
		filters: reportFiltersInput.parse({
			exclude: { payeeIds: ["store-b"] },
			includeSpendFromGoal: true,
		}),
	};
	expect(sent(requests, "POST")).toEqual([
		{ url: SAVED_REPORTS_URL, body: { ...setup, name: "Flow" } },
	]);
	expect(modified.elements()).toHaveLength(0);

	await spendFromGoal.click();
	await expect.element(modified).toBeVisible();
	await spendFromGoal.click();
	await expect.element(modified).not.toBeInTheDocument();
	await spendingGroups.selectOptions("Group → Category");
	await saveChanges.click();
	await expect.element(modified).not.toBeInTheDocument();
	expect(sent(requests, "PATCH")).toMatchObject([
		{ body: { ...setup, groupingMode: "group_to_category" } },
	]);

	await spendingGroups.selectOptions("Category");
	await spendFromGoal.click();
	await tab("Net Worth").click();
	await load("Flow");
	await expect
		.element(tab("Cash Flow"))
		.toHaveAttribute("aria-selected", "true");
	await expect.element(spendingGroups).toHaveValue("group_to_category");
	await expect.element(spendFromGoal).toBeChecked();
	await expect
		.poll(() => lastQuery(urls(), "cash-flow"))
		.toEqual({
			preset: "last_3_months",
			grouping: "group_to_category",
			filters: {
				include: {},
				exclude: { payeeIds: ["store-b"] },
				includeSpendFromGoal: true,
			},
			comparison: "prior_period",
		});
	expect(modified.elements()).toHaveLength(0);
});

it("lets a Viewer load a Cash Flow report, explore it and open its transactions, but not save", async () => {
	const { requests } = stubReports({
		role: "viewer",
		savedReports: savedReportsStub([
			saved({
				name: "Flow",
				reportType: "cash_flow",
				groupingMode: "group_to_category",
				filters: FOOD_WITHOUT_STORE_B,
			}),
		]),
	});
	await renderReportsPage();
	await load("Flow");
	await expect.element(spendingGroups).toHaveValue("group_to_category");
	await spendingGroups.selectOptions("Category");
	await expect.element(modified).toBeVisible();
	await page.getByRole("button", { name: /^Acme: / }).click();
	await expect
		.element(page.getByRole("dialog", { name: "Transactions for Acme" }))
		.toBeVisible();
	for (const name of ["Save Report", "Save changes"]) {
		expect(button(name).elements(), name).toHaveLength(0);
	}
	await page.getByRole("button", { name: /^Saved Report/ }).click();
	await expect.element(reportItem(/^Flow/)).toBeVisible();
	expect(
		page.getByRole("menuitem", { name: "Manage Saved Reports" }).elements(),
	).toHaveLength(0);
	expect(
		requests.mock.calls.filter(([, init]) => (init?.method ?? "GET") !== "GET"),
	).toEqual([]);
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

/** The body of every request the page made with `method`, and where it went. */
function sent(
	requests: ReturnType<typeof stubReports>["requests"],
	method: string,
) {
	return requests.mock.calls
		.filter(([, init]) => init?.method === method)
		.map(([url, init]) => ({
			url,
			body:
				init?.body === undefined ? undefined : JSON.parse(String(init.body)),
		}));
}

const SAVED_REPORTS_URL = "/api/budgets/report-budget/saved-reports";
const saveChanges = button("Save changes");
const dialog = page.getByRole("dialog");
const notice = page.getByRole("alert");

async function manage() {
	await page.getByRole("button", { name: /^Saved Report/ }).click();
	await page.getByRole("menuitem", { name: "Manage Saved Reports" }).click();
	await expect.element(dialog).toBeVisible();
}

/** Waits out a pending change, which disables every control and hides Close. */
async function settled() {
	await expect.element(button("Close")).toBeVisible();
}

async function closeDialog() {
	await settled();
	await userEvent.keyboard("{Escape}");
	await expect.element(dialog).not.toBeInTheDocument();
}

async function listed() {
	await page.getByRole("button", { name: /^Saved Report/ }).click();
	await expect.element(page.getByRole("menuitemradio").first()).toBeVisible();
	const names = page
		.getByRole("menuitemradio")
		.elements()
		.map((item) => item.querySelector("[title]")?.getAttribute("title"));
	await userEvent.keyboard("{Escape}");
	await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
	return names;
}

it("saves changes over the loaded report", async () => {
	const { requests } = stubReports({
		savedReports: savedReportsStub([saved({ name: "Food" })]),
	});
	await renderReportsPage();
	expect(saveChanges.elements()).toHaveLength(0);
	await load("Food");
	await expect.element(saveChanges).toBeDisabled();

	await tab("Spending Trends").click();
	await setFilter("Categories", "Include Category Group Food");
	await saveChanges.click();

	await expect.element(modified).not.toBeInTheDocument();
	await expect.element(saveChanges).toBeDisabled();
	expect(sent(requests, "PATCH")).toEqual([
		{
			url: `${SAVED_REPORTS_URL}/Food`,
			body: {
				reportType: "spending_trends",
				groupingMode: null,
				period: { kind: "relative", preset: "this_month" },
				filters: reportFiltersInput.parse({
					include: { categoryGroupIds: ["food"] },
				}),
			},
		},
	]);
	expect(sent(requests, "POST")).toEqual([]);
});

it("says why changes couldn't be saved, and stays modified", async () => {
	stubReports({
		savedReports: savedReportsStub([saved({ name: "Food" })], undefined, {
			writeError: "Tag not found",
		}),
	});
	await renderReportsPage();
	await load("Food");
	await tab("Spending Trends").click();
	await saveChanges.click();

	await expect.element(notice).toHaveTextContent("Tag not found");
	await expect.element(modified).toBeVisible();
	await expect.element(saveChanges).toBeEnabled();
});

it("renames the loaded report, keeping unsaved changes", async () => {
	const { requests } = stubReports({
		savedReports: savedReportsStub([saved({ name: "Food" })]),
	});
	await renderReportsPage();
	await load("Food");
	await tab("Spending Trends").click();

	await manage();
	await button("Rename Food").click();
	const name = dialog.getByLabelText("Report name");
	await expect.element(name).toHaveValue("Food");
	await name.fill("  ");
	await expect.element(button("Save name")).toBeDisabled();
	await name.fill(" Meals ");
	await button("Save name").click();
	await expect.element(button("Rename Meals")).toBeVisible();
	await closeDialog();

	await expect.element(button("Saved Report: Meals Modified")).toBeVisible();
	await expect
		.element(tab("Spending Trends"))
		.toHaveAttribute("aria-selected", "true");
	expect(sent(requests, "PATCH")).toEqual([
		{ url: `${SAVED_REPORTS_URL}/Food`, body: { name: "Meals" } },
	]);
});

it("moves reports up and down the shared list", async () => {
	const { requests } = stubReports({
		savedReports: savedReportsStub([
			saved({ name: "One" }),
			saved({ name: "Two" }),
			saved({ name: "Three" }),
		]),
	});
	await renderReportsPage();
	await manage();
	await expect.element(button("Move One up")).toBeDisabled();
	await expect.element(button("Move Three down")).toBeDisabled();

	await button("Move Three up").click();
	await settled();
	await expect.element(button("Move Two down")).toBeDisabled();
	await button("Move One down").click();
	await settled();
	await expect.element(button("Move Three up")).toBeDisabled();
	await closeDialog();

	expect(await listed()).toEqual(["Three", "One", "Two"]);
	expect(sent(requests, "PUT")).toEqual([
		{
			url: SAVED_REPORTS_URL,
			body: { reportIds: ["One", "Three", "Two"] },
		},
		{
			url: SAVED_REPORTS_URL,
			body: { reportIds: ["Three", "One", "Two"] },
		},
	]);
});

it("deletes after confirmation, leaving the loaded view on screen as an unsaved setup", async () => {
	const { requests, urls } = stubReports({
		savedReports: savedReportsStub([
			saved({
				name: "Trends",
				reportType: "spending_trends",
				period: { kind: "relative", preset: "last_3_months" },
				filters: FOOD_WITHOUT_STORE_B,
			}),
			saved({ name: "Other" }),
		]),
	});
	await renderReportsPage();
	await load("Trends");

	await manage();
	await button("Delete Trends").click();
	await expect
		.element(dialog)
		.toMatchTextContent("will be deleted for everyone in this Budget");
	await button("Cancel").click();
	expect(sent(requests, "DELETE")).toEqual([]);
	await button("Delete Trends").click();
	await button("Confirm Delete").click();
	await expect.element(button("Delete Other")).toBeVisible();
	await expect.element(button("Delete Trends")).not.toBeInTheDocument();
	await closeDialog();

	await expect.element(button("Saved Reports")).toBeVisible();
	await expect
		.element(tab("Spending Trends"))
		.toHaveAttribute("aria-selected", "true");
	await expect.element(button("Date preset: Last 3 Months")).toBeVisible();
	await expect.element(button("Filters 2 active")).toBeVisible();
	await expect
		.poll(() => lastQuery(urls(), "spending-trends"))
		.toMatchObject({ filters: FOOD_WITHOUT_STORE_B });
	expect(saveChanges.elements()).toHaveLength(0);
	expect(modified.elements()).toHaveLength(0);
	expect(sent(requests, "DELETE")).toEqual([
		{ url: `${SAVED_REPORTS_URL}/Trends`, body: undefined },
	]);
});

it("says which kinds of filter a load removed, until the cleaned report is saved", async () => {
	const { requests, urls } = stubReports({
		savedReports: savedReportsStub([
			saved({
				name: "Food",
				filters: { include: { payeeIds: ["cafe"] } },
				removedFilters: ["categoryIds", "tagIds"],
			}),
			saved({ name: "Clean" }),
		]),
	});
	await renderReportsPage();
	expect(notice.elements()).toHaveLength(0);
	await load("Food");

	await expect
		.element(notice)
		.toMatchTextContent("Filters removed: Category, Tag.");
	await expect
		.element(notice)
		.toMatchTextContent("may cover more than it was saved to cover");
	await expect
		.poll(() => lastQuery(urls(), "spending-breakdown"))
		.toMatchObject({ filters: { include: { payeeIds: ["cafe"] } } });
	await expect.element(modified).toBeVisible();
	expect(sent(requests, "PATCH")).toEqual([]);

	await load("Clean");
	await expect.element(notice).not.toBeInTheDocument();
	await load("Food");
	await expect.element(notice).toBeVisible();

	await saveChanges.click();
	await expect.element(notice).not.toBeInTheDocument();
	await expect.element(modified).not.toBeInTheDocument();
	expect(sent(requests, "PATCH")[0].body).toMatchObject({
		filters: reportFiltersInput.parse({ include: { payeeIds: ["cafe"] } }),
	});
});

it("shows a Viewer the notice, and no way to change Saved Reports", async () => {
	const { requests } = stubReports({
		role: "viewer",
		savedReports: savedReportsStub([
			saved({ name: "Food", removedFilters: ["categoryIds"] }),
		]),
	});
	await renderReportsPage();
	await load("Food");
	await expect.element(notice).toMatchTextContent("Filters removed: Category.");
	await tab("Spending Trends").click();

	await page.getByRole("button", { name: /^Saved Report/ }).click();
	await expect.element(reportItem(/^Food/)).toBeVisible();
	expect(
		page.getByRole("menuitem", { name: "Manage Saved Reports" }).elements(),
	).toHaveLength(0);
	expect(saveChanges.elements()).toHaveLength(0);
	expect(button("Save Report").elements()).toHaveLength(0);
	expect(
		requests.mock.calls.filter(([, init]) => init?.method !== undefined),
	).toEqual([]);
});

it("stays open while a delete is in flight, so the page lets go of the deleted report", async () => {
	const { requests } = stubReports({
		savedReports: savedReportsStub([saved({ name: "Food" })]),
	});
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			if (init?.method === "DELETE") await held;
			return requests(url, init);
		}),
	);
	await renderReportsPage();
	await load("Food");
	await manage();
	await button("Delete Food").click();
	await button("Confirm Delete").click();
	await expect.element(button("Confirm Delete")).toBeDisabled();

	await expect.element(button("Close")).not.toBeInTheDocument();
	await userEvent.keyboard("{Escape}");
	release();
	await expect.element(dialog.getByText("No Saved Reports yet.")).toBeVisible();
	await closeDialog();

	await expect.element(button("Saved Reports")).toBeVisible();
	expect(saveChanges.elements()).toHaveLength(0);
});
