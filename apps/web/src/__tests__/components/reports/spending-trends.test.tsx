import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DRILL_DOWN } from "@/__tests__/components/reports/drill-down-stub";
import {
	renderReportsPage,
	stubReports,
} from "@/__tests__/components/reports/reports-harness";
import type { SpendingTrendsGroup } from "@/lib/contracts/planning";

beforeEach(() => page.viewport(1280, 800));
afterEach(() => vi.unstubAllGlobals());

const series = (
	id: string,
	name: string,
	colorIndex: number,
	amounts: number[],
) => ({ id, name, colorIndex, amounts });

/** The ticket's March 2026: Travel is a net refund, and so is Dining. */
const WORKED: SpendingTrendsGroup[] = [
	{
		...series("food", "Food", 0, [56_000]),
		categories: [
			series("groceries", "Groceries", 0, [60_000]),
			series("dining", "Dining", 1, [-4_000]),
		],
	},
	{
		...series("home", "Home", 1, [200_000]),
		categories: [series("rent", "Rent", 0, [200_000])],
	},
	{
		...series("travel", "Travel", 2, [-30_000]),
		categories: [series("flights", "Flights", 0, [-30_000])],
	},
];
const worked = () => ({ months: ["2026-03"], groups: WORKED });

const button = (name: string) =>
	page.getByRole("button", { name, exact: true });
const food = button("Food, Mar 2026: $560.00");
const home = button("Home, Mar 2026: $2,000.00");
const groceries = button("Groceries, Mar 2026: $600.00");
const back = button("All Category Groups");
const groupTable = page.getByRole("table", {
	name: "Monthly spending by Category Group",
});
const categoryTable = page.getByRole("table", {
	name: "Monthly Food spending by Category",
});
const drawer = page.getByRole("dialog", { name: /^Transactions for / });
const axis = page.getByTestId("spending-trends-axis");

const cells = (table: typeof groupTable, name: string) =>
	table.getByRole("row", { name: new RegExp(`^${name} `) }).getByRole("cell");

async function expectRow(
	table: typeof groupTable,
	name: string,
	values: string[],
) {
	await expect.element(table).toBeVisible();
	await expect
		.poll(() =>
			cells(table, name)
				.elements()
				.map((cell) => cell.textContent),
		)
		.toEqual(values);
}

async function openTrends() {
	await page.getByRole("tab", { name: "Spending Trends" }).click();
}

function drillDownTargets(urls: string[]) {
	return urls
		.filter((url) => url.includes("/reports/drill-down?"))
		.map((url) => {
			const params = new URLSearchParams(url.split("?")[1]);
			return JSON.parse(params.get("target") ?? "null");
		});
}

const height = (locator: typeof food) =>
	locator.element().getBoundingClientRect().height;

it("stacks each month by Category Group and drills into its Categories", async () => {
	const { urls } = stubReports({
		"spending-trends": worked,
		"drill-down": () => ({ ...DRILL_DOWN, total: 60_000 }),
	});
	await renderReportsPage();
	await openTrends();

	await expect.element(food).toBeVisible();
	await expect.element(home).toBeVisible();
	await expect
		.element(page.getByRole("button", { name: /^Travel, Mar 2026/ }))
		.not.toBeInTheDocument();
	expect(height(home) / height(food)).toBeCloseTo(2000 / 560, 0);
	await expectRow(groupTable, "Food", ["$560.00", "$560.00"]);
	await expectRow(groupTable, "Travel", ["-$300.00", "-$300.00"]);
	await expectRow(groupTable, "Total", ["$2,260.00", "$2,260.00"]);
	await food.hover();
	await expect
		.element(page.getByText("Food · Mar 2026: $560.00"))
		.toBeVisible();

	await food.click();

	await expect.element(groceries).toBeVisible();
	await expect.element(food).not.toBeInTheDocument();
	await expect
		.element(page.getByRole("button", { name: /^Dining, Mar 2026/ }))
		.not.toBeInTheDocument();
	await expectRow(categoryTable, "Dining", ["-$40.00", "-$40.00"]);
	await expectRow(categoryTable, "Total", ["$560.00", "$560.00"]);

	await groceries.click();

	await expect
		.element(drawer)
		.toHaveAccessibleName("Transactions for Groceries, Mar 2026");
	await expect
		.element(drawer.getByTestId("drill-down-total"))
		.toHaveTextContent("Net spending $600.00");
	expect(drillDownTargets(urls())).toEqual([
		{
			role: "expense",
			month: "2026-03",
			filters: { include: { categoryIds: ["groceries"] } },
		},
	]);
	await userEvent.keyboard("{Escape}");
	await expect.element(groceries).toHaveFocus();
});

it("switches views and opens transactions with the keyboard", async () => {
	stubReports({ "spending-trends": worked });
	await renderReportsPage();
	await openTrends();
	const legend = button("Show Food Categories");
	await expect.element(legend).toBeVisible();

	(legend.element() as HTMLElement).focus();
	await userEvent.keyboard("{Enter}");
	await expect.element(back).toHaveFocus();
	await expect.element(groceries).toBeVisible();

	await userEvent.keyboard("{Enter}");
	await expect.element(legend).toHaveFocus();
	await expect.element(food).toBeVisible();

	(food.element() as HTMLElement).focus();
	await userEvent.keyboard(" ");
	await expect.element(back).toHaveFocus();

	(groceries.element() as HTMLElement).focus();
	await userEvent.keyboard("{Enter}");
	await expect.element(drawer).toHaveFocus();
});

it("opens the drawer from nonzero table cells at both levels", async () => {
	const { urls } = stubReports({ "spending-trends": worked });
	await renderReportsPage();
	await openTrends();
	await expect.element(groupTable).toBeVisible();
	const open = async (
		table: typeof groupTable,
		row: string,
		index: number,
		title: string,
	) => {
		await cells(table, row).nth(index).getByRole("button").click();
		await expect
			.element(drawer)
			.toHaveAccessibleName(`Transactions for ${title}`);
		return drillDownTargets(urls()).at(-1);
	};

	await expect
		.poll(() => open(groupTable, "Travel", 0, "Travel, Mar 2026"))
		.toEqual({
			role: "expense",
			month: "2026-03",
			filters: { include: { categoryGroupIds: ["travel"] } },
		});
	expect(await open(groupTable, "Food", 1, "Food, total")).toEqual({
		role: "expense",
		filters: { include: { categoryGroupIds: ["food"] } },
	});
	expect(
		await open(groupTable, "Total", 0, "Total spending, Mar 2026"),
	).toEqual({ role: "expense", month: "2026-03" });
	await userEvent.keyboard("{Escape}");

	await button("Show Food Categories").click();
	expect(await open(categoryTable, "Dining", 0, "Dining, Mar 2026")).toEqual({
		role: "expense",
		month: "2026-03",
		filters: { include: { categoryIds: ["dining"] } },
	});
	expect(await open(categoryTable, "Total", 1, "Total Food spending")).toEqual({
		role: "expense",
		filters: { include: { categoryGroupIds: ["food"] } },
	});
});

it("keeps the filters across both views", async () => {
	const { urls } = stubReports({
		// Excluding Store B leaves no Food spending.
		"spending-trends": (params) => ({
			months: ["2026-03"],
			groups: params.has("filters") ? WORKED.slice(1) : WORKED,
		}),
	});
	await renderReportsPage();
	await openTrends();
	await food.click();
	await expect.element(groceries).toBeVisible();

	await button("Filters").click();
	await button("Payees").click();
	await button("Exclude Payee Store B").click();
	await userEvent.keyboard("{Escape}");

	await expect
		.element(
			page.getByText(
				"No spending in Food matches the filters in this date range.",
			),
		)
		.toBeVisible();
	const last = urls()
		.filter((url) => url.includes("/spending-trends?"))
		.at(-1);
	expect(last).toContain("filters=");

	(back.element() as HTMLElement).focus();
	await userEvent.keyboard("{Enter}");
	await expect.element(home).toBeVisible();
	await expect.element(food).not.toBeInTheDocument();
	// Food's legend entry is gone, so focus stays on the report.
	await expect
		.element(page.getByRole("tabpanel", { name: "Spending Trends" }))
		.toHaveFocus();
	await cells(groupTable, "Home").first().getByRole("button").click();
	await expect.element(drawer).toBeVisible();
	await expect
		.poll(() =>
			urls()
				.filter((url) => url.includes("/drill-down?"))
				.at(-1),
		)
		.toContain("store-b");
});

it("keeps every segment of a short stack, in proportion to its amount", async () => {
	const months = ["2026-03", "2026-04", "2026-05"];
	// Ten $150 groups in April, and one $1 in May, beside March's $20,000.
	const groups = Array.from({ length: 10 }, (_, index) => {
		const amounts = [
			index === 0 ? 2_000_000 : 0,
			15_000,
			index === 0 ? 100 : 0,
		];
		return {
			...series(`g${index}`, `Group ${index}`, index, amounts),
			categories: [series(`c${index}`, `Category ${index}`, 0, amounts)],
		};
	});
	stubReports({ "spending-trends": () => ({ months, groups }) });
	await renderReportsPage();
	await openTrends();
	const tallest = button("Group 0, Mar 2026: $20,000.00");
	await expect.element(tallest).toBeVisible();
	const full = height(tallest);

	for (const index of groups.keys()) {
		const segment = button(`Group ${index}, Apr 2026: $150.00`);
		expect(height(segment)).toBeGreaterThan(0);
		expect(height(segment)).toBeCloseTo((full * 150) / 20_000, 1);
		// The separator drawn inside a segment leaves most of its fill.
		const separator = getComputedStyle(segment.element(), "::after");
		expect(Number.parseFloat(separator.height) || 0).toBeLessThanOrEqual(
			height(segment) / 4 + 0.05,
		);
	}
	expect(height(button("Group 0, May 2026: $1.00"))).toBeGreaterThan(0);
});

it("shows only a zero on the axis when every amount is a net refund", async () => {
	stubReports({
		"spending-trends": () => ({ months: ["2026-03"], groups: WORKED.slice(2) }),
	});
	await renderReportsPage();
	await openTrends();

	await expect.element(axis).toBeVisible();
	await expect.element(axis).toHaveTextContent("$0.00");
});

it("says when there is no spending", async () => {
	stubReports({
		"spending-trends": () => ({ months: ["2026-03"], groups: [] }),
	});
	await renderReportsPage();
	await openTrends();

	await expect
		.element(page.getByText("No spending in this date range."))
		.toBeVisible();
	await expect
		.element(
			page
				.getByRole("tabpanel", { name: "Spending Trends" })
				.getByRole("table"),
		)
		.not.toBeInTheDocument();
});

it("masks every amount under Hide Amounts and keeps the proportions", async () => {
	stubReports({ "spending-trends": worked });
	await renderReportsPage();
	await openTrends();
	await expect.element(food).toBeVisible();
	await expect.element(axis).toMatchTextContent(/\$/);
	const ratio = height(home) / height(food);

	await page.getByRole("button", { name: /hide amounts/i }).click();

	const maskedFood = button("Food, Mar 2026: ••••••");
	const maskedHome = button("Home, Mar 2026: ••••••");
	await expect.element(maskedFood).toBeVisible();
	expect(height(maskedHome) / height(maskedFood)).toBeCloseTo(ratio, 5);
	await expectRow(groupTable, "Total", ["••••••", "••••••"]);
	await maskedFood.hover();
	await expect.element(page.getByText("Food · Mar 2026: ••••••")).toBeVisible();
	expect(document.body.innerHTML).not.toContain("$");
});

it("keeps empty months on the axis and scrolls a long range inside the chart", async () => {
	const months = Array.from(
		{ length: 24 },
		(_, index) =>
			`${2025 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`,
	);
	const amounts = months.map((_, index) => (index % 3 === 0 ? 1_000 : 0));
	stubReports({
		"spending-trends": () => ({
			months,
			groups: [
				{
					...series("food", "Food", 0, amounts),
					categories: [series("groceries", "Groceries", 0, amounts)],
				},
			],
		}),
	});
	await page.viewport(360, 800);
	await renderReportsPage();
	await openTrends();

	const plot = page.getByTestId("spending-trends-plot");
	await expect.element(plot.getByText("Feb 2025")).toBeInTheDocument();
	expect(plot.getByText(/^[A-Z][a-z]{2} 20\d\d$/).elements()).toHaveLength(24);
	const scroller = plot.element();
	expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth);
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(360);
});
