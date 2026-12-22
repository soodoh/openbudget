import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DRILL_DOWN } from "@/__tests__/components/reports/drill-down-stub";
import {
	type incomeExpenseStub,
	mayIncomeExpense,
} from "@/__tests__/components/reports/income-expense-stub";
import {
	renderReportsPage,
	stubReports,
} from "@/__tests__/components/reports/reports-harness";
import type { BudgetMode } from "@/lib/contracts/common";
import type {
	IncomeExpenseIncomeRow,
	IncomeExpenseReport,
} from "@/lib/contracts/planning";

beforeEach(() => page.viewport(1280, 800));
afterEach(() => vi.unstubAllGlobals());

const matrix = page.getByRole("table", {
	name: "Income and expenses by month",
});
const drawer = page.getByRole("dialog", { name: /^Transactions for / });
const row = (name: string) => matrix.getByRole("row", { name, exact: true });
const group = (name: string) =>
	matrix.getByRole("button", { name, exact: true });

const SALARY: IncomeExpenseIncomeRow = {
	source: "category",
	id: "salary",
	name: "Salary",
	amounts: [400_000, 0],
	total: 400_000,
};
const UNCATEGORIZED_INCOME: IncomeExpenseIncomeRow = {
	source: "category",
	id: null,
	name: null,
	amounts: [20_000, 0],
	total: 20_000,
};
/** The ticket's January 2026, then a February with only rent and a stray fee. */
const REPORT: IncomeExpenseReport = {
	startDate: "2026-01-01",
	endDate: "2026-02-28",
	completedMonths: 2,
	rows: [
		{ month: "2026-01", income: 420_000, expenses: 56_000, net: 364_000 },
		{ month: "2026-02", income: 0, expenses: 101_250, net: -101_250 },
	],
	total: { income: 420_000, expenses: 157_250, net: 262_750 },
	incomeRows: [SALARY, UNCATEGORIZED_INCOME],
	expenseGroups: [
		{
			groupId: "food",
			groupName: "Food",
			amounts: [56_000, 0],
			total: 56_000,
			categories: [
				{
					categoryId: "groceries",
					categoryName: "Groceries",
					amounts: [60_000, 0],
					total: 60_000,
				},
				{
					categoryId: "dining",
					categoryName: "Dining",
					amounts: [-4_000, 0],
					total: -4_000,
				},
			],
		},
		{
			groupId: "home",
			groupName: "Home",
			amounts: [0, 100_000],
			total: 100_000,
			categories: [
				{
					categoryId: "rent",
					categoryName: "Rent",
					amounts: [0, 100_000],
					total: 100_000,
				},
			],
		},
	],
	uncategorizedExpenses: { amounts: [0, 1_250], total: 1_250 },
};

async function renderMatrix(
	incomeExpense: Parameters<typeof incomeExpenseStub>[0] = REPORT,
	mode: BudgetMode = "forecast",
) {
	const stub = stubReports({
		mode,
		"income-expense": incomeExpense,
		"drill-down": () => DRILL_DOWN,
	});
	await renderReportsPage();
	await page.getByRole("tab", { name: "Income vs. Expense" }).click();
	await expect.element(matrix).toBeVisible();
	return stub;
}

/** Every row's text, a cell at a time, header first. */
const rows = () =>
	matrix
		.getByRole("row")
		.elements()
		.map((element) =>
			[...element.children].map((cell) => cell.textContent?.trim()).join(" | "),
		);

it("shows each month, the Total and the Average, with income by Category in Forecast Mode", async () => {
	await renderMatrix();

	expect(rows()).toEqual([
		"Income or expense | Jan 2026 | Feb 2026 | Total | Average",
		"Income",
		"Salary | $4,000.00 | $0.00 | $4,000.00 | $2,000.00",
		"Uncategorized Income | $200.00 | $0.00 | $200.00 | $100.00",
		"Total Income | $4,200.00 | $0.00 | $4,200.00 | $2,100.00",
		"Expenses",
		"Food | $560.00 | $0.00 | $560.00 | $280.00",
		"Groceries | $600.00 | $0.00 | $600.00 | $300.00",
		"Dining | -$40.00 | $0.00 | -$40.00 | -$20.00",
		"Home | $0.00 | $1,000.00 | $1,000.00 | $500.00",
		"Rent | $0.00 | $1,000.00 | $1,000.00 | $500.00",
		"Uncategorized | $0.00 | $12.50 | $12.50 | $6.25",
		"Total Expenses | $560.00 | $1,012.50 | $1,572.50 | $786.25",
		"Net | $3,640.00 | -$1,012.50 | $2,627.50 | $1,313.75",
	]);
	// The headline and chart show the same data.
	await expect
		.element(page.getByTestId("report-stat-Net Savings"))
		.toMatchTextContent("$2,627.50");
	await expect
		.element(page.getByRole("button", { name: "Income, Jan 2026: $4,200.00" }))
		.toBeVisible();
});

it("shows income by Payee in Zero-Based Mode", async () => {
	const { urls } = await renderMatrix(
		{
			...REPORT,
			incomeRows: [
				{ ...SALARY, source: "payee", id: "acme", name: "Acme" },
				{ ...UNCATEGORIZED_INCOME, source: "payee" },
			],
		},
		"zero_based",
	);
	expect(rows().slice(1, 5)).toEqual([
		"Income",
		"Acme | $4,000.00 | $0.00 | $4,000.00 | $2,000.00",
		"No Payee | $200.00 | $0.00 | $200.00 | $100.00",
		"Total Income | $4,200.00 | $0.00 | $4,200.00 | $2,100.00",
	]);
	await expect
		.element(page.getByRole("group", { name: "Group income by" }))
		.not.toBeInTheDocument();

	await matrix.getByTitle("Show transactions for No Payee, Jan 2026").click();
	await expect
		.element(drawer)
		.toHaveAccessibleName("Transactions for No Payee, Jan 2026");
	await matrix
		.getByTitle("Show transactions for Acme", { exact: true })
		.click();
	await expect.element(drawer).toHaveAccessibleName("Transactions for Acme");
	await expect
		.poll(() => targets(urls()))
		.toEqual([
			{
				role: "income",
				month: "2026-01",
				filters: { include: { payeeIds: [null] } },
			},
			{ role: "income", filters: { include: { payeeIds: ["acme"] } } },
		]);
});

it("collapses and expands one Category Group, keeping its totals", async () => {
	await renderMatrix();
	await expect.element(group("Food")).toHaveAttribute("aria-expanded", "true");

	await group("Food").click();
	await expect.element(group("Food")).toHaveAttribute("aria-expanded", "false");
	await expect
		.element(row("Groceries $600.00 $0.00 $600.00 $300.00"))
		.not.toBeInTheDocument();
	await expect.element(row("Food $560.00 $0.00 $560.00 $280.00")).toBeVisible();
	await expect
		.element(row("Rent $0.00 $1,000.00 $1,000.00 $500.00"))
		.toBeVisible();

	// It stays collapsed when a filter reloads the report.
	await page.getByRole("button", { name: "Filters", exact: true }).click();
	await page.getByRole("button", { name: "Payees", exact: true }).click();
	await page.getByRole("button", { name: "Exclude Payee Store B" }).click();
	await userEvent.keyboard("{Escape}");
	await expect
		.element(page.getByRole("button", { name: "Filters 1 active" }))
		.toBeVisible();
	await expect.element(group("Food")).toHaveAttribute("aria-expanded", "false");

	(group("Food").element() as HTMLElement).focus();
	await userEvent.keyboard("{Enter}");
	await expect
		.element(row("Groceries $600.00 $0.00 $600.00 $300.00"))
		.toBeVisible();
});

const includeCurrentMonth = page.getByRole("checkbox", {
	name: "Include current month",
});
const average = (name: string) =>
	matrix.getByRole("rowheader", { name, exact: true }).element().parentElement
		?.lastElementChild?.textContent;
const totalAndAverage = (name: string) => {
	const cells =
		matrix.getByRole("rowheader", { name, exact: true }).element().parentElement
			?.children ?? [];
	return [...cells].slice(-2).map((cell) => cell.textContent);
};

it("averages the ended months until the current month is included", async () => {
	const food = (amounts: number[], total: number) => ({ amounts, total });
	const groceries = food([60_000, 50_000, 70_000, 10_000], 190_000);
	const dining = food([0, 9_000, 0, 0], 9_000);
	const all = food([60_000, 59_000, 70_000, 10_000], 199_000);
	await renderMatrix({
		startDate: "2026-01-01",
		endDate: "2026-04-30",
		completedMonths: 3,
		rows: ["2026-01", "2026-02", "2026-03", "2026-04"].map((month, index) => ({
			month,
			income: 0,
			expenses: all.amounts[index],
			net: -all.amounts[index],
		})),
		total: { income: 0, expenses: all.total, net: -all.total },
		incomeRows: [],
		expenseGroups: [
			{
				groupId: "food",
				groupName: "Food",
				...all,
				categories: [
					{ categoryId: "groceries", categoryName: "Groceries", ...groceries },
					{ categoryId: "dining", categoryName: "Dining", ...dining },
				],
			},
		],
		uncategorizedExpenses: null,
	});

	await expect.element(includeCurrentMonth).not.toBeChecked();
	await expect.element(includeCurrentMonth).toBeEnabled();
	expect(totalAndAverage("Groceries")).toEqual(["$1,900.00", "$600.00"]);
	expect(totalAndAverage("Dining")).toEqual(["$90.00", "$30.00"]);
	expect(totalAndAverage("Food")).toEqual(["$1,990.00", "$630.00"]);

	await includeCurrentMonth.click();
	await expect.poll(() => average("Groceries")).toBe("$475.00");
	expect(totalAndAverage("Groceries")).toEqual(["$1,900.00", "$475.00"]);
	expect(totalAndAverage("Dining")).toEqual(["$90.00", "$22.50"]);
	expect(totalAndAverage("Food")).toEqual(["$1,990.00", "$497.50"]);
});

it("averages the months in range, with the control disabled, when none has ended", async () => {
	await renderMatrix({
		...mayIncomeExpense(25_000, 12_050),
		completedMonths: 0,
	});

	expect(totalAndAverage("Dining Out")).toEqual(["$120.50", "$120.50"]);
	await expect.element(includeCurrentMonth).toBeDisabled();
	await expect.element(includeCurrentMonth).toBeChecked();
	await expect
		.element(includeCurrentMonth)
		.toHaveAccessibleDescription(
			"No month in this range has ended yet, so averages cover every month in it.",
		);
});

it("groups Forecast income by Payee, keeping the total and drilling down by Payee", async () => {
	const { urls } = await renderMatrix((params) =>
		params.get("grouping") === "payee"
			? {
					...REPORT,
					incomeRows: [
						{ ...SALARY, source: "payee", id: "acme", name: "Acme" },
						{ ...UNCATEGORIZED_INCOME, source: "payee" },
					],
				}
			: REPORT,
	);
	const grouping = page.getByRole("group", { name: "Group income by" });
	const byCategory = grouping.getByRole("button", { name: "Category" });
	const byPayee = grouping.getByRole("button", { name: "Payee" });
	await expect.element(byCategory).toHaveAttribute("aria-pressed", "true");
	await group("Food").click();

	await byPayee.click();
	await expect
		.element(row("Acme $4,000.00 $0.00 $4,000.00 $2,000.00"))
		.toBeVisible();
	await expect
		.element(row("Total Income $4,200.00 $0.00 $4,200.00 $2,100.00"))
		.toBeVisible();
	await expect.element(byPayee).toHaveAttribute("aria-pressed", "true");
	// The report stays in place while the new rows load.
	await expect.element(byPayee).toHaveFocus();
	await expect.element(group("Food")).toHaveAttribute("aria-expanded", "false");

	await matrix.getByTitle("Show transactions for No Payee, Jan 2026").click();
	await expect
		.poll(() => targets(urls()))
		.toEqual([
			{
				role: "income",
				month: "2026-01",
				filters: { include: { payeeIds: [null] } },
			},
		]);

	// The choice outlasts a visit to another report.
	await page.getByRole("tab", { name: "Spending Trends" }).click();
	await page.getByRole("tab", { name: "Income vs. Expense" }).click();
	await expect.element(byPayee).toHaveAttribute("aria-pressed", "true");
	await byCategory.click();
	await expect
		.element(row("Salary $4,000.00 $0.00 $4,000.00 $2,000.00"))
		.toBeVisible();
});

/** The target of every drill-down request, oldest first. */
function targets(urls: string[]) {
	return urls
		.filter((url) => url.includes("/reports/drill-down?"))
		.map((url) =>
			JSON.parse(
				new URLSearchParams(url.split("?")[1]).get("target") ?? "null",
			),
		);
}

it("opens the drawer for exactly the clicked cell, and never for a zero", async () => {
	const { urls } = await renderMatrix();
	const expense = (include: object, month?: string) => ({
		role: "expense",
		...(month && { month }),
		filters: { include },
	});
	const cases: [figure: string, target: object][] = [
		[
			"Salary, Jan 2026",
			{
				role: "income",
				month: "2026-01",
				filters: { include: { categoryIds: ["salary"] } },
			},
		],
		[
			"Uncategorized Income",
			{ role: "income", filters: { include: { categoryIds: [null] } } },
		],
		["Food, Jan 2026", expense({ categoryGroupIds: ["food"] }, "2026-01")],
		["Home", expense({ categoryGroupIds: ["home"] })],
		["Dining, Jan 2026", expense({ categoryIds: ["dining"] }, "2026-01")],
		["Uncategorized, Feb 2026", expense({ categoryIds: [null] }, "2026-02")],
		["Income, Jan 2026", { role: "income", month: "2026-01" }],
		["Total Expenses", { role: "expense" }],
		["Net, Feb 2026", { month: "2026-02" }],
		["Net Savings", {}],
	];
	for (const [figure] of cases) {
		const cell = matrix.getByTitle(`Show transactions for ${figure}`, {
			exact: true,
		});
		await cell.click();
		await expect
			.element(drawer)
			.toHaveAccessibleName(`Transactions for ${figure}`);
		await expect.element(cell).toHaveAttribute("aria-current", "true");
	}
	await expect
		.poll(() => targets(urls()))
		.toEqual(cases.map(([, target]) => target));

	const cells = [...matrix.element().querySelectorAll("td")];
	const clickable = cells.filter((cell) => cell.querySelector("button"));
	expect(cells).toHaveLength(44);
	// Averages, last in each row, don't map to a set of transactions.
	expect(clickable).toEqual(
		cells.filter(
			(cell) =>
				cell.textContent !== "$0.00" &&
				cell !== cell.parentElement?.lastElementChild,
		),
	);
});

it("lists rows whose amounts cancel out instead of saying there is nothing", async () => {
	const [{ categories, ...food }] = mayIncomeExpense(0, 1).expenseGroups;
	await renderMatrix({
		...mayIncomeExpense(0, 0),
		expenseGroups: [
			{
				...food,
				amounts: [0],
				total: 0,
				categories: [
					{ ...categories[0], amounts: [500], total: 500 },
					{
						categoryId: "groceries",
						categoryName: "Groceries",
						amounts: [-500],
						total: -500,
					},
				],
			},
		],
	});
	await expect.element(row("Food $0.00 $0.00 $0.00")).toBeVisible();
	await expect.element(row("Groceries -$5.00 -$5.00 -$5.00")).toBeVisible();
});

it("masks every cell, chart value and accessible label with Hide Amounts", async () => {
	await renderMatrix();
	await page.getByRole("button", { name: "Hide Amounts" }).click();
	await expect.element(row("Food •••••• •••••• •••••• ••••••")).toBeVisible();

	expect(
		rows()
			.slice(1)
			.filter((text) => text.includes(" | "))
			.map((text) => text.split(" | ").slice(1)),
	).toEqual(Array(11).fill(Array(4).fill("••••••")));
	await expect
		.element(page.getByRole("button", { name: "Expenses, Feb 2026: ••••••" }))
		.toBeVisible();
	const labels = [...document.querySelectorAll("[aria-label], [title]")].map(
		(element) =>
			`${element.getAttribute("aria-label")} ${element.getAttribute("title")}`,
	);
	expect([document.body.textContent, ...labels].join(" ")).not.toMatch(
		/\$|\d\.\d\d/,
	);

	// Collapsing and drilling down still work.
	await group("Food").click();
	await expect
		.element(row("Groceries •••••• •••••• •••••• ••••••"))
		.not.toBeInTheDocument();
	await matrix.getByTitle("Show transactions for Food, Jan 2026").click();
	await expect
		.element(drawer.getByTestId("drill-down-total"))
		.toHaveTextContent("Net spending ••••••");
});

it.each([1280, 360])(
	"scrolls sideways in its own container with row labels in view at %ipx",
	async (width) => {
		await page.viewport(width, 800);
		const months = Array.from(
			{ length: 24 },
			(_, index) =>
				`${2024 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`,
		);
		const long = {
			amounts: months.map(() => 123_456_789),
			total: 24 * 123_456_789,
		};
		await renderMatrix({
			...REPORT,
			startDate: "2024-01-01",
			endDate: "2025-12-31",
			rows: months.map((month) => ({
				month,
				income: 0,
				expenses: 123_456_789,
				net: -123_456_789,
			})),
			total: { income: 0, expenses: long.total, net: -long.total },
			incomeRows: [],
			expenseGroups: [
				{
					groupId: "food",
					groupName: "Food and everything else we eat at home or away",
					...long,
					categories: [
						{ categoryId: "groceries", categoryName: "Groceries", ...long },
					],
				},
			],
			uncategorizedExpenses: null,
		});
		const scroller = matrix.element().parentElement as HTMLElement;
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
		expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth);

		scroller.scrollLeft = scroller.scrollWidth;
		const left = () => scroller.getBoundingClientRect().left;
		const label = matrix
			.getByRole("rowheader", { name: "Groceries" })
			.element();
		await expect
			.poll(() => Math.abs(label.getBoundingClientRect().left - left()))
			.toBeLessThanOrEqual(1);
		expect(label.getBoundingClientRect().width).toBeLessThan(
			scroller.clientWidth / 2,
		);

		// Focusing a cell scrolls it clear of the labels.
		const first = matrix
			.getByTitle("Show transactions for Groceries, Jan 2024")
			.element() as HTMLElement;
		first.focus();
		await expect
			.poll(() => first.getBoundingClientRect().left)
			.toBeGreaterThanOrEqual(label.getBoundingClientRect().right);
	},
);
