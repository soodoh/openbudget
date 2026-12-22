import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DRILL_DOWN } from "@/__tests__/components/reports/drill-down-stub";
import { mayIncomeExpense } from "@/__tests__/components/reports/income-expense-stub";
import {
	renderReportsPage,
	stubReports,
} from "@/__tests__/components/reports/reports-harness";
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

async function renderMatrix(incomeExpense = REPORT) {
	const stub = stubReports({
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

it("shows each month and the Total, with income by Category in Forecast Mode", async () => {
	await renderMatrix();

	expect(rows()).toEqual([
		"Income or expense | Jan 2026 | Feb 2026 | Total",
		"Income",
		"Salary | $4,000.00 | $0.00 | $4,000.00",
		"Uncategorized Income | $200.00 | $0.00 | $200.00",
		"Total Income | $4,200.00 | $0.00 | $4,200.00",
		"Expenses",
		"Food | $560.00 | $0.00 | $560.00",
		"Groceries | $600.00 | $0.00 | $600.00",
		"Dining | -$40.00 | $0.00 | -$40.00",
		"Home | $0.00 | $1,000.00 | $1,000.00",
		"Rent | $0.00 | $1,000.00 | $1,000.00",
		"Uncategorized | $0.00 | $12.50 | $12.50",
		"Total Expenses | $560.00 | $1,012.50 | $1,572.50",
		"Net | $3,640.00 | -$1,012.50 | $2,627.50",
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
	const { urls } = await renderMatrix({
		...REPORT,
		incomeRows: [
			{ ...SALARY, source: "payee", id: "acme", name: "Acme" },
			{ ...UNCATEGORIZED_INCOME, source: "payee" },
		],
	});
	expect(rows().slice(1, 5)).toEqual([
		"Income",
		"Acme | $4,000.00 | $0.00 | $4,000.00",
		"No Payee | $200.00 | $0.00 | $200.00",
		"Total Income | $4,200.00 | $0.00 | $4,200.00",
	]);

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
		.element(row("Groceries $600.00 $0.00 $600.00"))
		.not.toBeInTheDocument();
	await expect.element(row("Food $560.00 $0.00 $560.00")).toBeVisible();
	await expect.element(row("Rent $0.00 $1,000.00 $1,000.00")).toBeVisible();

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
	await expect.element(row("Groceries $600.00 $0.00 $600.00")).toBeVisible();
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
	expect(cells).toHaveLength(33);
	expect(clickable).toEqual(
		cells.filter((cell) => cell.textContent !== "$0.00"),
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
	await expect.element(row("Food $0.00 $0.00")).toBeVisible();
	await expect.element(row("Groceries -$5.00 -$5.00")).toBeVisible();
});

it("masks every cell, chart value and accessible label with Hide Amounts", async () => {
	await renderMatrix();
	await page.getByRole("button", { name: "Hide Amounts" }).click();
	await expect.element(row("Food •••••• •••••• ••••••")).toBeVisible();

	expect(
		rows()
			.slice(1)
			.filter((text) => text.includes(" | "))
			.map((text) => text.split(" | ").slice(1)),
	).toEqual(Array(11).fill(Array(3).fill("••••••")));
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
		.element(row("Groceries •••••• •••••• ••••••"))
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
