import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Locator, page, userEvent } from "vitest/browser";
import {
	type cashFlowStub,
	makeCashFlow,
} from "@/__tests__/components/reports/cash-flow-stub";
import {
	renderReportsPage,
	stubReports,
} from "@/__tests__/components/reports/reports-harness";
import type { BudgetMode } from "@/lib/contracts/common";

beforeEach(() => page.viewport(1280, 800));
afterEach(() => vi.unstubAllGlobals());

const diagram = page.getByRole("group", { name: "Cash flow diagram" });
const rail = page.getByRole("region", { name: "Flow Conservation" });
const node = (name: string) =>
	diagram.getByRole("img", { name: new RegExp(`^${name}: `) });
const tooltip = page.getByTestId("cash-flow-tooltip");

const SURPLUS = makeCashFlow(
	[
		{
			id: "salary",
			label: "Salary",
			sublabel: "Pay",
			amount: 400_000,
			kind: "income",
			transactionCount: 2,
		},
		{ id: "bonus", label: "Bonus", amount: 100_000, kind: "income" },
	],
	[
		{
			id: "living",
			label: "Living",
			amount: 230_000,
			kind: "group",
			transactionCount: 3,
		},
		{ id: "food", label: "Food", amount: 90_000, kind: "group" },
		{ id: "savings", label: "Net Savings", amount: 180_000, kind: "savings" },
	],
	{
		comparison: {
			status: "compared",
			range: { startDate: "2026-05-01", endDate: "2026-05-31" },
			earlierRanges: [{ startDate: "2026-04-01", endDate: "2026-04-30" }],
			current: { income: 500_000, expenses: 320_000, net: 180_000 },
			earlier: { income: 400_000, expenses: 300_000, net: 100_000 },
		},
	},
);
const DEFICIT = makeCashFlow(
	[
		{ id: "salary", label: "Salary", amount: 300_000, kind: "income" },
		{
			id: "deficit",
			label: "Deficit (From Cash / Savings)",
			amount: 60_000,
			kind: "deficit",
		},
	],
	[
		{ id: "rent", label: "Rent", amount: 240_000, kind: "category" },
		{ id: "groceries", label: "Groceries", amount: 120_000, kind: "category" },
	],
);

async function openCashFlow(
	cashFlow: Parameters<typeof cashFlowStub>[0] = SURPLUS,
	mode: BudgetMode = "forecast",
) {
	const stub = stubReports({ mode, "cash-flow": cashFlow });
	await renderReportsPage("?report=cash_flow");
	await expect
		.element(page.getByRole("tab", { name: "Cash Flow" }))
		.toHaveAttribute("aria-selected", "true");
	return stub;
}

/** The rail's equation, a line at a time. */
const equation = () =>
	rail
		.getByRole("term")
		.elements()
		.map((term) => [
			term.textContent,
			term.parentElement?.querySelector("dd")?.textContent,
		])
		.filter(([label]) => label !== "Savings Rate");
const opacity = (locator: Locator) =>
	Number(getComputedStyle(locator.element()).opacity);

it("draws three columns of bands in proportion to their amounts", async () => {
	await openCashFlow();
	await expect
		.element(node("Salary"))
		.toHaveAccessibleName("Salary: $4,000.00, 80% of flow, 2 transactions");
	await expect.element(diagram.getByText("$2,300.00 · 46%")).toBeVisible();

	const bar = (name: string) =>
		(
			node(name).element().querySelector("rect") as SVGRectElement
		).getBoundingClientRect();
	const pool = bar("Cash Pool");
	for (const [name, share] of [
		["Salary", 0.8],
		["Bonus", 0.2],
		["Living", 0.46],
		["Food", 0.18],
		["Net Savings", 0.36],
	] as const) {
		expect(bar(name).height / pool.height, name).toBeCloseTo(share, 2);
	}
	expect(bar("Salary").right).toBeLessThan(pool.left);
	expect(bar("Salary").left).toBe(bar("Bonus").left);
	expect(bar("Living").left).toBeGreaterThan(pool.right);
	expect(bar("Living").left).toBe(bar("Net Savings").left);
	// A ribbon meets both of its nodes, with no gap.
	const ribbon = diagram
		.getByRole("img", { name: /^Salary → Cash Pool: / })
		.element()
		.getBoundingClientRect();
	expect(ribbon.left).toBeCloseTo(bar("Salary").right, 0);
	expect(ribbon.right).toBeCloseTo(pool.left, 0);
});

it("dims what a hovered node or ribbon isn't part of, and describes it", async () => {
	await openCashFlow();
	await node("Living").hover();
	await expect.poll(() => opacity(node("Food"))).toBeLessThan(0.5);
	await expect.poll(() => opacity(node("Salary"))).toBeLessThan(0.5);
	await expect
		.poll(() => opacity(node("Salary → Cash Pool")))
		.toBeLessThan(0.5);
	for (const name of ["Living", "Cash Pool → Living", "Cash Pool"]) {
		await expect.poll(() => opacity(node(name)), { message: name }).toBe(1);
	}
	await expect
		.element(tooltip)
		.toHaveTextContent("Living $2,300.00 · 46% of flow 3 transactions");

	await node("Salary → Cash Pool").hover();
	await expect.poll(() => opacity(node("Living"))).toBeLessThan(0.5);
	await expect.poll(() => opacity(node("Salary"))).toBe(1);
	await expect
		.element(tooltip)
		.toHaveTextContent(
			"Salary → Cash Pool $4,000.00 · 80% of flow 2 transactions",
		);

	await page.getByRole("heading", { name: "Reports" }).hover();
	await expect.element(tooltip).not.toBeInTheDocument();
	await expect.poll(() => opacity(node("Living"))).toBe(1);

	// The keyboard reaches the nodes too.
	(node("Bonus").element() as SVGGElement).focus();
	await expect
		.element(tooltip)
		.toHaveTextContent("Bonus $1,000.00 · 20% of flow 1 transaction");
	await expect.poll(() => opacity(node("Salary"))).toBeLessThan(0.5);
	await userEvent.keyboard("{Escape}");
	await expect.element(tooltip).not.toBeInTheDocument();
});

it("balances a surplus in the rail, with the savings rate's change", async () => {
	await openCashFlow();
	await expect.element(rail).toBeVisible();
	expect(equation()).toEqual([
		["Total Income", "$5,000.00"],
		["Total Expenses", "$3,200.00"],
		["+ Net Savings", "$1,800.00"],
		["Balanced Pool", "$5,000.00"],
	]);
	await expect
		.element(rail.getByTestId("report-stat-Savings Rate"))
		.toMatchTextContent("36%");
	await expect
		.element(rail.getByTestId("report-change-Savings Rate"))
		.toHaveTextContent("+11 ppFavorable");
	await expect
		.element(
			rail.getByText(
				"Comparing May 1, 2026 – May 31, 2026 with Apr 1, 2026 – Apr 30, 2026",
			),
		)
		.toBeVisible();
});

it("balances a deficit in the rail and on the income side", async () => {
	await openCashFlow(DEFICIT);
	await expect
		.element(diagram.getByText("Deficit (From Cash / Savings)"))
		.toBeVisible();
	// Its whole name fits beside the band.
	const label = diagram.getByText("Deficit (From Cash / Savings)").element();
	expect(label.getBoundingClientRect().left).toBeGreaterThanOrEqual(
		diagram.element().getBoundingClientRect().left,
	);
	expect(equation()).toEqual([
		["Total Income", "$3,000.00"],
		["+ Deficit Bridge", "$600.00"],
		["Total Expenses", "$3,600.00"],
		["Balanced Pool", "$3,600.00"],
	]);
	await expect
		.element(rail.getByTestId("report-stat-Savings Rate"))
		.toMatchTextContent("-20%");
	await expect.element(node("Net Savings")).not.toBeInTheDocument();
});

it("shows a dash for the savings rate without income", async () => {
	await openCashFlow(
		makeCashFlow(
			[{ id: "deficit", label: "Deficit", amount: 500, kind: "deficit" }],
			[{ id: "rent", label: "Rent", amount: 500, kind: "group" }],
		),
	);
	await expect
		.element(rail.getByTestId("report-stat-Savings Rate"))
		.toMatchTextContent("—");
});

it("switches the grouping from the command bar, keeping the report in place", async () => {
	const { urls } = await openCashFlow((params) =>
		params.get("grouping") === "category" ? DEFICIT : SURPLUS,
	);
	await expect.element(node("Living")).toBeVisible();
	const grouping = page
		.getByRole("region", { name: "Report controls" })
		.getByRole("combobox", { name: "Group spending by" });
	await expect.element(grouping).toHaveValue("category_group");

	await grouping.selectOptions("Category");
	await expect.element(node("Rent")).toBeVisible();
	await expect
		.element(diagram.getByText("Spending by Category", { exact: true }))
		.toBeVisible();
	expect(
		urls()
			.filter((url) => url.includes("/reports/cash-flow?"))
			.map((url) => new URLSearchParams(url.split("?")[1]).get("grouping")),
	).toEqual([null, "category"]);

	// It is only for this report.
	await page.getByRole("tab", { name: "Net Worth" }).click();
	await expect.element(grouping).not.toBeInTheDocument();
});

it("applies the filters, and says when nothing flowed", async () => {
	const { urls } = await openCashFlow(makeCashFlow([], []));
	await expect
		.element(page.getByText("No income or expenses in this date range."))
		.toBeVisible();
	await expect.element(diagram).not.toBeInTheDocument();

	await page.getByRole("button", { name: "Filters", exact: true }).click();
	await page.getByRole("button", { name: "Payees", exact: true }).click();
	await page.getByRole("button", { name: "Exclude Payee Store B" }).click();
	await expect
		.element(
			page.getByText(
				"No income or expenses match the filters in this date range.",
			),
		)
		.toBeVisible();
	expect(urls().at(-1)).toContain("store-b");
});

it("offers Include Spend from Goal when only those purchases match", async () => {
	const { urls } = await openCashFlow((params) =>
		params.get("filters")?.includes("includeSpendFromGoal")
			? DEFICIT
			: makeCashFlow([], [], { spendFromGoalHidden: true }),
	);
	await page
		.getByRole("button", { name: "Turn on Include Spend from Goal" })
		.click();
	await expect.element(node("Rent")).toBeVisible();
	expect(urls().at(-1)).toContain("includeSpendFromGoal");
});

it("masks every amount with Hide Amounts, keeping the shape and percentages", async () => {
	await openCashFlow(DEFICIT);
	await expect.element(node("Rent")).toBeVisible();
	await page.getByRole("button", { name: "Hide Amounts" }).click();
	await expect
		.element(node("Rent"))
		.toHaveAccessibleName("Rent: ••••••, 66.7% of flow, 1 transaction");
	expect(equation().map(([, amount]) => amount)).toEqual(
		Array(4).fill("••••••"),
	);
	await node("Cash Pool → Rent").hover();
	await expect
		.element(tooltip)
		.toHaveTextContent("Cash Pool → Rent •••••• · 66.7% of flow 1 transaction");
	const labels = [...document.querySelectorAll("[aria-label], [title]")].map(
		(element) =>
			`${element.getAttribute("aria-label")} ${element.getAttribute("title")}`,
	);
	expect([document.body.textContent, ...labels].join(" ")).not.toMatch(
		/\$|\d\.\d\d/,
	);
});

it("keeps many bands apart, and long names inside the diagram", async () => {
	const count = 24;
	const long = "Subscriptions, memberships and everything else we forget about";
	await openCashFlow(
		makeCashFlow(
			[{ id: "pay", label: "Pay", amount: 1_000_000, kind: "income" }],
			Array.from({ length: count }, (_, index) => ({
				id: `use-${index}`,
				label: `${index} ${long}`,
				amount: index === 0 ? 1_000_000 - (count - 1) : 1,
				kind: "category" as const,
			})),
		),
	);
	await expect.element(node(`1 ${long}`)).toBeVisible();
	const bounds = diagram.element().getBoundingClientRect();
	const boxes = Array.from({ length: count }, (_, index) =>
		node(`${index} ${long}`).element().getBoundingClientRect(),
	);
	for (const [index, box] of boxes.entries()) {
		expect(box.height).toBeGreaterThan(0);
		expect(box.right).toBeLessThanOrEqual(bounds.right);
		expect(box.bottom).toBeLessThanOrEqual(bounds.bottom);
		if (index > 0) {
			expect(box.top).toBeGreaterThanOrEqual(boxes[index - 1].bottom);
		}
	}
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(1280);
});

it.each([1280, 360])(
	"fits the page at %ipx, with Save Report and Export left to later",
	async (width) => {
		await page.viewport(width, 800);
		await openCashFlow();
		await expect.element(diagram).toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
		const bar = page.getByRole("region", { name: "Report controls" });
		const barHeight = () => bar.element().getBoundingClientRect().height;
		const cashFlowBar = barHeight();
		for (const name of ["Save Report", "Export"]) {
			expect(bar.getByRole("button", { name }).elements()).toHaveLength(0);
		}
		await page.getByRole("tab", { name: "Income vs. Expense" }).click();
		await expect
			.element(bar.getByRole("button", { name: "Save Report" }))
			.toBeVisible();
		// The bar stays in view while scrolling, so it can't take more room.
		expect(cashFlowBar).toBeLessThanOrEqual(barHeight());
	},
);
