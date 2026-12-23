import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Locator, page } from "vitest/browser";
import {
	type cashFlowStub,
	makeCashFlow,
	makeGroupedCashFlow,
} from "@/__tests__/components/reports/cash-flow-stub";
import {
	renderReportsPage,
	stubReports,
} from "@/__tests__/components/reports/reports-harness";

beforeEach(() => page.viewport(1280, 800));
afterEach(() => vi.unstubAllGlobals());

const diagram = page.getByRole("group", { name: "Cash flow diagram" });
const table = page.getByRole("table", { name: "Flow Breakdown" });
const pills = page.getByRole("group", { name: "Isolate Group" });
const breadcrumb = page.getByTestId("cash-flow-zoom");
const node = (name: string) =>
	diagram.getByRole("button", { name: new RegExp(`^${name}: `) });
const opacity = (locator: Locator) =>
	Number(getComputedStyle(locator.element()).opacity);
const row = (name: string) =>
	table.getByRole("row", { name: new RegExp(name) });
/** Each body row's cells: name and sublabel, amount, share, transactions. */
const rows = () =>
	[...table.element().querySelectorAll("tbody tr")].map((tr) =>
		[...tr.children].map((cell) => cell.textContent),
	);
const rowNames = () =>
	[...table.element().querySelectorAll("tbody tr button")].map(
		(button) => button.textContent,
	);
const highlighted = () =>
	[...table.element().querySelectorAll("tr[data-highlighted] button")].map(
		(button) => button.textContent,
	);
const grouping = () =>
	page.getByRole("combobox", { name: "Group spending by" });
const pointAway = () => page.getByRole("heading", { name: "Reports" }).hover();

const byQuery = (params: URLSearchParams) =>
	params.get("grouping") === "category"
		? makeCashFlow(
				[{ id: "pay", label: "Salary", amount: 500_000, kind: "income" }],
				[{ id: "rent", label: "Rent", amount: 500_000, kind: "category" }],
			)
		: makeGroupedCashFlow(
				params.get("grouping") === "group_to_category"
					? "group_to_category"
					: "category_group",
			);

async function openCashFlow(
	cashFlow: Parameters<typeof cashFlowStub>[0] = byQuery,
) {
	const stub = stubReports({ mode: "forecast", "cash-flow": cashFlow });
	await renderReportsPage("?report=cash_flow");
	await expect.element(table).toBeVisible();
	return stub;
}

it("isolates a group from Group → Category, cross-highlights it, and resets", async () => {
	await openCashFlow();
	await grouping().selectOptions("Group → Category");
	await expect.element(node("Rent")).toBeVisible();
	await expect
		.element(diagram.getByText("Spending by Category", { exact: true }))
		.toBeVisible();

	const left = (name: string) =>
		node(name).element().querySelector("rect")?.getBoundingClientRect()
			.left as number;
	expect(left("Food")).toBe(left("Living"));
	expect(left("Net Savings")).toBe(left("Living"));
	expect(left("Living")).toBeGreaterThan(left("Cash Pool"));
	expect(left("Rent")).toBeGreaterThan(left("Living"));
	const allRows = [
		["LivingCategory Group", "$2,300.00", "46%", "2"],
		["FoodCategory Group", "$900.00", "18%", "2"],
		["Net SavingsIncome not spent", "$1,800.00", "36%", "1"],
	];
	expect(rows()).toEqual(allRows);
	await expect.element(breadcrumb).not.toBeInTheDocument();

	await pills.getByRole("button", { name: "Living" }).click();
	await expect
		.element(breadcrumb)
		.toMatchTextContent("Zoomed into group: Living");
	await expect.element(node("Food")).not.toBeInTheDocument();
	await expect.element(node("Net Savings")).not.toBeInTheDocument();
	await expect.element(node("Groceries")).not.toBeInTheDocument();
	for (const name of ["Salary", "Cash Pool", "Living", "Rent", "Utilities"]) {
		await expect.element(node(name)).toBeVisible();
	}
	// Home Supplies stays among the Positive Inflow Categories only.
	expect(rows()).toEqual([
		["RentLiving", "$2,000.00", "40%", "1"],
		["UtilitiesLiving", "$300.00", "6%", "1"],
	]);

	await row("Rent").hover();
	await expect.poll(() => opacity(node("Utilities"))).toBeLessThan(0.5);
	for (const name of ["Rent", "Living → Rent"]) {
		await expect.poll(() => opacity(node(name)), { message: name }).toBe(1);
	}
	await expect
		.poll(() => opacity(node("Living → Utilities")))
		.toBeLessThan(0.5);

	await node("Utilities").hover();
	await expect.poll(highlighted).toEqual(["Utilities"]);

	await breadcrumb.getByRole("button", { name: "Reset Zoom" }).click();
	await expect.element(node("Food")).toBeVisible();
	await expect.element(node("Net Savings")).toBeVisible();
	await expect.element(breadcrumb).not.toBeInTheDocument();
	expect(rows()).toEqual(allRows);
	// The keyboard isn't left on the page's body.
	await expect
		.element(pills.getByRole("button", { name: "Living" }))
		.toHaveFocus();
});

it("isolates a group's Categories from Category Group grouping too", async () => {
	await openCashFlow();
	await expect.element(node("Rent")).not.toBeInTheDocument();
	const pill = pills.getByRole("button", { name: "Food" });
	await expect.element(pill).toHaveAttribute("aria-pressed", "false");
	await pill.click();
	await expect.element(pill).toHaveAttribute("aria-pressed", "true");
	await expect.element(node("Groceries")).toBeVisible();
	await expect.element(node("Living")).not.toBeInTheDocument();
	expect(rowNames()).toEqual(["Groceries", "Dining"]);
	// Pressing it again is the way back too.
	await pill.click();
	await expect.element(node("Living")).toBeVisible();
});

it("highlights the row behind whatever the diagram points at", async () => {
	await openCashFlow(makeGroupedCashFlow("group_to_category"));
	expect(highlighted()).toEqual([]);
	for (const [name, expected] of [
		["Living", ["Living"]],
		["Cash Pool → Food", ["Food"]],
		["Living → Rent", ["Living"]],
		// A leaf has no row of its own until its group is isolated.
		["Utilities", ["Living"]],
		["Net Savings", ["Net Savings"]],
		["Cash Pool", []],
		["Salary", []],
	] as const) {
		await pointAway();
		await node(name).hover({ force: true });
		await expect.poll(highlighted, { message: name }).toEqual(expected);
	}

	await row("Living").hover();
	await expect.poll(() => opacity(node("Food"))).toBeLessThan(0.5);
	for (const name of ["Living", "Cash Pool → Living", "Rent", "Utilities"]) {
		await expect.poll(() => opacity(node(name)), { message: name }).toBe(1);
	}
	await pointAway();
	await expect.poll(() => opacity(node("Food"))).toBe(1);

	// The keyboard cross-highlights too.
	const button = table.getByRole("button", { name: "Food" });
	(button.element() as HTMLButtonElement).focus();
	await expect.poll(() => opacity(node("Living"))).toBeLessThan(0.5);
	expect(highlighted()).toEqual(["Food"]);
});

it("lists the Deficit among the rows, and highlights it from its ribbon", async () => {
	await openCashFlow(
		makeCashFlow(
			[
				{ id: "salary", label: "Salary", amount: 300_000, kind: "income" },
				{
					id: "deficit",
					label: "Deficit (From Cash / Savings)",
					amount: 60_000,
					kind: "deficit",
				},
			],
			[{ id: "rent", label: "Rent", amount: 360_000, kind: "category" }],
		),
	);
	expect(rowNames()).toEqual(["Deficit (From Cash / Savings)", "Rent"]);
	await node("Deficit \\(From Cash / Savings\\) → Cash Pool").hover();
	await expect.poll(highlighted).toEqual(["Deficit (From Cash / Savings)"]);
	// No Category Group, so nothing to isolate.
	await expect.element(pills).not.toBeInTheDocument();
});

it("keeps the zoom while its group is there, and resets it when it goes", async () => {
	const { urls } = await openCashFlow((params) =>
		params.get("filters")?.includes("store-b")
			? makeCashFlow(
					[{ id: "pay", label: "Salary", amount: 100, kind: "income" }],
					[
						{
							id: "savings",
							label: "Net Savings",
							amount: 100,
							kind: "savings",
						},
					],
				)
			: byQuery(params),
	);
	await pills.getByRole("button", { name: "Living" }).click();
	await grouping().selectOptions("Group → Category");
	await expect.poll(() => urls().at(-1)).toContain("group_to_category");
	await expect.element(node("Utilities")).toBeVisible();
	await expect.element(breadcrumb).toMatchTextContent("Living");
	await expect.element(node("Food")).not.toBeInTheDocument();

	// Category grouping shows no groups.
	await grouping().selectOptions("Category");
	await expect.element(breadcrumb).not.toBeInTheDocument();
	await expect.element(pills).not.toBeInTheDocument();
	await grouping().selectOptions("Category Group");
	await expect.element(node("Food")).toBeVisible();
	await expect.element(breadcrumb).not.toBeInTheDocument();

	await pills.getByRole("button", { name: "Food" }).click();
	await page.getByRole("button", { name: "Filters", exact: true }).click();
	await page.getByRole("button", { name: "Payees", exact: true }).click();
	await page.getByRole("button", { name: "Exclude Payee Store B" }).click();
	await expect.element(node("Net Savings")).toBeVisible();
	await expect.element(breadcrumb).not.toBeInTheDocument();
	// Lifting the filter doesn't bring the zoom back.
	await page.getByRole("button", { name: "Exclude Payee Store B" }).click();
	await expect.element(node("Food")).toBeVisible();
	await expect.element(breadcrumb).not.toBeInTheDocument();
});

it("opens a row's transactions from anywhere on it", async () => {
	const { urls } = await openCashFlow();
	await pills.getByRole("button", { name: "Living" }).click();
	await table.getByRole("cell", { name: "$2,000.00" }).click();
	await expect
		.element(table.getByRole("button", { name: "Rent" }))
		.toHaveAttribute("aria-current", "true");
	const targets = () =>
		urls()
			.filter((url) => url.includes("/reports/drill-down?"))
			.map((url) =>
				JSON.parse(new URLSearchParams(url.split("?")[1]).get("target") ?? ""),
			);
	await expect
		.poll(targets)
		.toEqual([
			{ role: "net_spending", filters: { include: { categoryIds: ["rent"] } } },
		]);
});

it("masks every amount in the table and the zoomed diagram with Hide Amounts", async () => {
	await openCashFlow(makeGroupedCashFlow("group_to_category"));
	await pills.getByRole("button", { name: "Living" }).click();
	await page.getByRole("button", { name: "Hide Amounts" }).click();
	await expect
		.element(node("Rent"))
		.toHaveAccessibleName("Rent: ••••••, 40% of flow, 1 transaction");
	expect(rows().map(([, amount]) => amount)).toEqual(["••••••", "••••••"]);
	const labels = [...document.querySelectorAll("[aria-label], [title]")].map(
		(element) =>
			`${element.getAttribute("aria-label")} ${element.getAttribute("title")}`,
	);
	expect([document.body.textContent, ...labels].join(" ")).not.toMatch(
		/\$|\d\.\d\d/,
	);
});

it.each([1280, 768])(
	"keeps four columns' labels apart, and the page unscrolled, at %ipx",
	async (width) => {
		await page.viewport(width, 800);
		const long = "Household essentials and everything around the home";
		await openCashFlow(
			makeGroupedCashFlow("group_to_category", { livingName: long }),
		);
		await expect.element(node("Rent")).toBeVisible();
		const boxes = [
			...diagram.element().querySelectorAll("text:has(tspan)"),
		].map((text) => ({
			label: text.textContent,
			box: text.getBoundingClientRect(),
		}));
		expect(boxes).toHaveLength(9);
		for (const [index, a] of boxes.entries()) {
			for (const b of boxes.slice(index + 1)) {
				const overlaps =
					a.box.left < b.box.right &&
					b.box.left < a.box.right &&
					a.box.top < b.box.bottom &&
					b.box.top < a.box.bottom;
				expect(overlaps, `${a.label} / ${b.label}`).toBe(false);
			}
		}
		// Nor do they run over another column's bars.
		for (const bar of diagram
			.element()
			.querySelectorAll("g > rect[width='14']")) {
			const edge = bar.getBoundingClientRect();
			for (const { label, box } of boxes) {
				const overlaps =
					edge.left < box.right &&
					box.left < edge.right &&
					edge.top < box.bottom &&
					box.top < edge.bottom;
				expect(overlaps, `${label} over a bar`).toBe(false);
			}
		}
		await page.screenshot({
			path: `../../../../.vitest/layout-${width}.png`,
		});
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
	},
);
