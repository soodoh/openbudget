import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Locator, page, userEvent } from "vitest/browser";
import {
	type cashFlowStub,
	makeCashFlow,
	makeFlexCashFlow,
} from "@/__tests__/components/reports/cash-flow-stub";
import {
	renderReportsInShell,
	renderReportsPage,
	stubReports,
} from "@/__tests__/components/reports/reports-harness";
import type { CashFlowNode, CashFlowReport } from "@/lib/contracts/cash-flow";
import type { BudgetMode } from "@/lib/contracts/common";

beforeEach(() => page.viewport(1280, 800));
afterEach(() => vi.unstubAllGlobals());

const diagram = page.getByRole("group", { name: "Cash flow diagram" });
const rail = page.getByRole("region", { name: "Flow Conservation" });
const node = (name: string) =>
	diagram.getByRole("button", { name: new RegExp(`^${name}: `) });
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
const barOf = (name: string) =>
	node(name).element().querySelector("rect") as SVGRectElement;
const bar = (name: string) => barOf(name).getBoundingClientRect();
/** In the diagram's own units, as its ribbons are. */
const barBox = (name: string) => barOf(name).getBBox();
const opacity = (locator: Locator) =>
	Number(getComputedStyle(locator.element()).opacity);

it("draws three columns of bands in proportion to their amounts", async () => {
	await openCashFlow();
	await expect
		.element(node("Salary"))
		.toHaveAccessibleName("Salary: $4,000.00, 80% of flow, 2 transactions");
	await expect.element(diagram.getByText("$2,300.00 · 46%")).toBeVisible();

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
		.getByRole("button", { name: /^Salary → Cash Pool: / })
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
	await expect.element(rail.getByText("Balanced Pool")).toBeVisible();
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

const spendFromGoal = page.getByRole("checkbox", {
	name: "Include Spend from Goal",
});
/** Answers with the worked example, as its Include Spend from Goal asks. */
const flexExample = (params: URLSearchParams) =>
	makeFlexCashFlow(
		params.get("filters")?.includes("includeSpendFromGoal") ?? false,
	);

it("draws Flex Buckets as a fourth column, with ribbons that fan in and pass by", async () => {
	const { urls } = await openCashFlow(flexExample);
	await page
		.getByRole("combobox", { name: "Group spending by" })
		.selectOptions("Flex Bucket");
	await expect.poll(() => urls().at(-1)).toContain("grouping=flex_bucket");
	await expect.element(node("Fixed")).toBeVisible();
	await expect
		.element(diagram.getByText("Spending by Category Group"))
		.toBeVisible();

	expect(bar("Fixed").left).toBeGreaterThan(bar("Cash Pool").right);
	expect(bar("Flex").left).toBe(bar("Fixed").left);
	expect(bar("Home").left).toBeGreaterThan(bar("Fixed").right);
	expect(bar("Net Savings").left).toBe(bar("Home").left);
	// Savings skips the buckets, so its ribbon runs below them, not behind.
	const flex = barBox("Flex");
	const isOnRibbon = (y: number) =>
		(node("Cash Pool → Net Savings").element() as SVGPathElement).isPointInFill(
			new DOMPoint(flex.x + flex.width / 2, y),
		);
	expect(isOnRibbon(flex.y + flex.height - 1)).toBe(false);
	expect(isOnRibbon(flex.y + flex.height + 20)).toBe(true);

	await spendFromGoal.click();
	await expect.element(node("Non-Monthly")).toBeVisible();
	// The buckets' labels stay clear of the bars above them.
	for (const [above, below] of [
		["Fixed", "Non-Monthly"],
		["Non-Monthly", "Flex"],
	]) {
		const label = node(below).element().querySelector("text") as SVGTextElement;
		expect(label.getBoundingClientRect().top, below).toBeGreaterThanOrEqual(
			bar(above).bottom,
		);
	}
	// Lifestyle's two ribbons meet its bar one under the other, and fill it.
	const lifestyle = barBox("Lifestyle");
	const meets = (bucket: string, share: number) =>
		(node(`${bucket} → Lifestyle`).element() as SVGPathElement).isPointInFill(
			new DOMPoint(lifestyle.x - 0.1, lifestyle.y + lifestyle.height * share),
		);
	expect([0.02, 0.44, 0.47, 0.98].map((y) => meets("Non-Monthly", y))).toEqual([
		true,
		true,
		false,
		false,
	]);
	expect([0.02, 0.44, 0.47, 0.98].map((y) => meets("Flex", y))).toEqual([
		false,
		false,
		true,
		true,
	]);
	await node("Lifestyle").hover();
	await expect.poll(() => opacity(node("Home"))).toBeLessThan(0.5);
	for (const name of ["Non-Monthly", "Flex", "Flex → Lifestyle"]) {
		await expect.poll(() => opacity(node(name)), { message: name }).toBe(1);
	}
});

it("offers neither Flex Bucket nor Include Spend from Goal in Zero-Based Mode", async () => {
	await openCashFlow(SURPLUS, "zero_based");
	await expect.element(node("Living")).toBeVisible();
	const options = page
		.getByRole("combobox", { name: "Group spending by" })
		.getByRole("option")
		.elements()
		.map(({ textContent }) => textContent);
	expect(options).toEqual(["Category Group", "Category", "Group → Category"]);
	await expect.element(spendFromGoal).not.toBeInTheDocument();
});

it("includes Spend from Goal from the rail, keeping the focus there", async () => {
	const { urls } = await openCashFlow(flexExample);
	const strip = page.getByTestId("cash-flow-excluded");
	await expect
		.element(strip)
		.toHaveTextContent(
			"Not counted: 2 transfers · 1 credit card payment · 3 pending · 1 Spend from Goal ($1,000.00)",
		);
	await expect
		.element(
			rail.getByText(
				"Leaves out 1 purchase paid for from a Goal, $1,000.00 in all.",
			),
		)
		.toBeVisible();
	// The one in the command bar is the other reports'.
	expect(spendFromGoal.elements()).toHaveLength(1);
	const toggle = rail.getByRole("checkbox", {
		name: "Include Spend from Goal",
	});
	await expect.element(toggle).not.toBeChecked();
	(toggle.element() as HTMLInputElement).focus();
	await userEvent.keyboard(" ");

	await expect.element(rail.getByText("+ Deficit Bridge")).toBeVisible();
	await expect.element(toggle).toBeChecked();
	await expect.element(toggle).toHaveFocus();
	expect(urls().at(-1)).toContain("includeSpendFromGoal");
	expect(equation()).toEqual([
		["Total Income", "$4,000.00"],
		["+ Deficit Bridge", "$400.00"],
		["Total Expenses", "$4,400.00"],
		["Balanced Pool", "$4,400.00"],
	]);
	await expect.element(strip).not.toMatchTextContent("Spend from Goal");
});

const drawer = page.getByRole("dialog", { name: /^Transactions for / });
/** The target of every drill-down request, oldest first. */
const drillDownTargets = (urls: string[]) =>
	urls
		.filter((url) => url.includes("/reports/drill-down?"))
		.map((url) =>
			JSON.parse(new URLSearchParams(url.split("?")[1]).get("target") ?? ""),
		);
const otherIncome = {
	role: "income" as const,
	filters: { exclude: { payeeIds: ["acme"] } },
};
const booksInflow = {
	role: "net_inflow" as const,
	filters: { include: { categoryIds: ["books"] } },
};
/** The ticket's March, with a band for the rest of its Payees. */
const WORKED_EXAMPLE = makeCashFlow(
	[
		{
			id: "income:acme",
			label: "Acme",
			amount: 480_000,
			kind: "income",
			drillDown: {
				role: "income",
				filters: { include: { payeeIds: ["acme"] } },
			},
		},
		{
			id: "income:other",
			label: "Other Income",
			amount: 20_000,
			kind: "income",
			transactionCount: 2,
			drillDown: otherIncome,
		},
	],
	[
		{ id: "group:home", label: "Home", amount: 200_000, kind: "group" },
		{ id: "savings", label: "Net Savings", amount: 300_000, kind: "savings" },
	],
	{
		positiveInflowCategories: [
			{
				categoryId: "books",
				categoryName: "Books",
				groupName: "Fun",
				amount: 6_000,
				transactionCount: 2,
				drillDown: booksInflow,
			},
		],
	},
);
const pill = (name: string) =>
	rail
		.getByRole("list", { name: "Positive Inflow Categories" })
		.getByRole("button", { name });

it("worked example: opens a node's, a ribbon's and a pill's transactions under the diagram", async () => {
	const { urls } = await openCashFlow(WORKED_EXAMPLE, "zero_based");
	await expect
		.element(node("Other Income"))
		.toHaveAccessibleDescription("Show transactions for Other Income");
	const height = diagram.element().getBoundingClientRect().height;

	await node("Other Income").click();
	await expect
		.element(drawer)
		.toHaveAccessibleName("Transactions for Other Income");
	await expect
		.element(node("Other Income"))
		.toHaveAttribute("aria-current", "true");
	await expect.element(diagram).toBeInViewport();
	expect(diagram.element().getBoundingClientRect().height).toBeLessThan(height);

	await pill("Books +$60.00").click();
	await expect.element(drawer).toHaveAccessibleName("Transactions for Books");
	await expect
		.element(node("Other Income"))
		.not.toHaveAttribute("aria-current");
	await expect.element(diagram).toBeInViewport();

	await node("Other Income → Cash Pool").click();
	await expect
		.element(drawer)
		.toHaveAccessibleName("Transactions for Other Income → Cash Pool");
	expect(drillDownTargets(urls())).toEqual([
		otherIncome,
		booksInflow,
		otherIncome,
	]);

	await page.getByRole("button", { name: "Close transactions" }).click();
	await expect
		.poll(() => diagram.element().getBoundingClientRect().height)
		.toBe(height);
});

it("opens nodes and ribbons from the keyboard, and returns the focus", async () => {
	await openCashFlow(WORKED_EXAMPLE);
	for (const [name, key] of [
		["Other Income", "{Enter}"],
		["Cash Pool → Home", " "],
	]) {
		await expect.element(node(name)).toBeVisible();
		(node(name).element() as SVGElement).focus();
		await userEvent.keyboard(key);
		await expect.element(drawer).toHaveFocus();
		await userEvent.keyboard("{Escape}");
		await expect.element(drawer).not.toBeInTheDocument();
		await expect.element(node(name)).toHaveFocus();
	}
});

it("asks for transactions under the report's filters, with Spend from Goal", async () => {
	const { urls } = await openCashFlow(flexExample);
	await spendFromGoal.click();
	await expect.element(node("Non-Monthly")).toBeVisible();
	await node("Non-Monthly → Lifestyle").click();
	await expect
		.element(drawer)
		.toHaveAccessibleName("Transactions for Non-Monthly → Lifestyle");
	const query = new URLSearchParams(
		urls()
			.find((url) => url.includes("/reports/drill-down?"))
			?.split("?")[1],
	);
	expect(JSON.parse(query.get("filters") ?? "")).toMatchObject({
		includeSpendFromGoal: true,
	});
});

/** Each drill-down request's filters, dates and target, oldest first. */
const drillDownQueries = (urls: string[]) =>
	urls
		.filter((url) => url.includes("/reports/drill-down?"))
		.map((url) => {
			const params = new URLSearchParams(url.split("?")[1]);
			return {
				preset: params.get("preset"),
				filters: JSON.parse(params.get("filters") ?? "null"),
				target: JSON.parse(params.get("target") ?? "null"),
			};
		});
/** `report` with the drill-down target of the node called `id` replaced. */
const withTarget = (
	report: CashFlowReport,
	id: string,
	drillDown: CashFlowNode["drillDown"],
): CashFlowReport => ({
	...report,
	nodes: report.nodes.map((node) =>
		node.id === id ? { ...node, drillDown } : node,
	),
});
async function excludeStoreB(filters = "Filters") {
	await page.getByRole("button", { name: filters, exact: true }).click();
	await page.getByRole("button", { name: /^Payees/ }).click();
	await page.getByRole("button", { name: "Exclude Payee Store B" }).click();
	await userEvent.keyboard("{Escape}");
	await expect
		.element(page.getByLabelText("Search filters"))
		.not.toBeInTheDocument();
}

it("asks for the open band's new target when the filters or dates change it", async () => {
	const excluding = (...payeeIds: string[]) => ({
		role: "income" as const,
		filters: { exclude: { payeeIds } },
	});
	const { urls } = await openCashFlow(
		(params) =>
			withTarget(
				WORKED_EXAMPLE,
				"income:other",
				params.get("preset") === "last_month"
					? excluding("coda")
					: params.has("filters")
						? excluding("beta")
						: excluding("acme"),
			),
		"zero_based",
	);
	await node("Other Income").click();
	const total = drawer.getByTestId("drill-down-total");
	await expect.element(total).toBeVisible();
	// The drawer reads the report on screen; it doesn't fetch it again.
	expect(
		urls().filter((url) => url.includes("/reports/cash-flow?")),
	).toHaveLength(1);

	await excludeStoreB();
	await expect.poll(() => drillDownQueries(urls())).toHaveLength(2);
	await page.getByRole("button", { name: "Date preset: This Month" }).click();
	await page.getByRole("menuitemradio", { name: "Last Month" }).click();
	await expect.poll(() => drillDownQueries(urls())).toHaveLength(3);
	await expect.element(total).toBeVisible();

	const filters = { include: {}, exclude: { payeeIds: ["store-b"] } };
	// No request pairs an old target with new filters or dates.
	expect(drillDownQueries(urls())).toEqual([
		{ preset: "this_month", filters: null, target: excluding("acme") },
		{ preset: "this_month", filters, target: excluding("beta") },
		{ preset: "last_month", filters, target: excluding("coda") },
	]);
	await expect
		.element(node("Other Income"))
		.toHaveAttribute("aria-current", "true");
});

it("asks for the Cash Pool's new target when Spend from Goal changes it", async () => {
	const leavingOut = { filters: { exclude: { categoryIds: ["clothing"] } } };
	const { urls } = await openCashFlow((params) =>
		params.get("filters")?.includes("includeSpendFromGoal")
			? makeFlexCashFlow(true)
			: withTarget(makeFlexCashFlow(false), "pool", leavingOut),
	);
	await node("Cash Pool").click();
	await expect.element(drawer).toBeVisible();
	await spendFromGoal.click();
	await expect.poll(() => drillDownQueries(urls())).toHaveLength(2);
	expect(drillDownQueries(urls())).toMatchObject([
		{ filters: null, target: leavingOut },
		{ filters: { includeSpendFromGoal: true }, target: {} },
	]);
	expect(drillDownQueries(urls())[1].target).toEqual({});
});

it("says when a change removes the open band, and lists it again once it is back", async () => {
	const { urls } = await openCashFlow(
		(params) => (params.has("filters") ? DEFICIT : WORKED_EXAMPLE),
		"zero_based",
	);
	await node("Other Income").click();
	const total = drawer.getByTestId("drill-down-total");
	await expect.element(total).toBeVisible();

	await excludeStoreB();
	const gone = drawer.getByText(
		"This figure isn't in the report with these dates, filters and grouping.",
	);
	await expect.element(gone).toBeVisible();
	await expect.element(total).not.toBeInTheDocument();
	await expect.element(drawer.getByRole("status")).toHaveTextContent("");
	expect(drillDownQueries(urls())).toHaveLength(1);

	await excludeStoreB("Filters 1 active");
	await expect.element(total).toBeVisible();
	await expect.element(gone).not.toBeInTheDocument();

	await excludeStoreB();
	await expect.element(gone).toBeVisible();
	await page.getByRole("button", { name: "Close transactions" }).click();
	await expect
		.element(page.getByRole("tabpanel", { name: "Cash Flow" }))
		.toHaveFocus();
});

it("shows the report's error in the drawer instead of loading forever", async () => {
	const { requests } = await openCashFlow(WORKED_EXAMPLE, "zero_based");
	await node("Other Income").click();
	await expect.element(drawer.getByTestId("drill-down-total")).toBeVisible();
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) =>
			url.includes("/reports/cash-flow?")
				? Response.json({ error: "Payee not found" }, { status: 404 })
				: requests(url),
		),
	);
	await excludeStoreB();
	await expect
		.element(drawer.getByRole("alert"))
		.toHaveTextContent("Payee not found");
});

it.each([
	[1280, 800, 120],
	[1280, 600, 120],
	// Too short for a drawer of 45% to reach its least height.
	[1280, 440, 80],
	// A landscape phone wide enough for the diagram.
	[844, 390, 80],
])(
	"keeps the diagram between the command bar and the drawer at %ix%i, whatever is clicked",
	async (width, height, leastCanvas) => {
		await renderReportsInShell(width, {
			height,
			reportType: "cash_flow",
			overrides: { "cash-flow": WORKED_EXAMPLE },
		});
		const canvas = () =>
			diagram.element().parentElement?.getBoundingClientRect() as DOMRect;
		const row = page
			.getByRole("table", { name: "Flow Breakdown" })
			.getByRole("button", { name: "Home" });
		for (const [figure, name] of [
			[row, "Home"],
			[pill("Books +$60.00"), "Books"],
			[node("Other Income"), "Other Income"],
		] as const) {
			await figure.click();
			await expect
				.element(drawer)
				.toHaveAccessibleName(`Transactions for ${name}`);
			await expect
				.element(drawer.getByTestId("drill-down-total"))
				.toBeInTheDocument();
			const bar = page
				.getByRole("region", { name: "Report controls" })
				.element()
				.getBoundingClientRect();
			// A short viewport scrolls the bar away, so the window's top counts too.
			expect(canvas().top, name).toBeGreaterThanOrEqual(
				Math.max(0, bar.bottom),
			);
			expect(canvas().bottom, name).toBeLessThanOrEqual(
				drawer.element().getBoundingClientRect().top,
			);
			expect(canvas().height, name).toBeGreaterThanOrEqual(leastCanvas);
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
		}
	},
);

it("scrolls a diagram too tall for the space above the drawer to the band clicked", async () => {
	await renderReportsInShell(1280, {
		reportType: "cash_flow",
		overrides: {
			"cash-flow": makeCashFlow(
				[{ id: "pay", label: "Pay", amount: 24_000, kind: "income" }],
				Array.from({ length: 24 }, (_, index) => ({
					id: `use-${index}`,
					label: `Use ${index}`,
					amount: 1_000,
					kind: "category" as const,
				})),
			),
		},
	});
	await node("Use 23").click();
	await expect.element(drawer).toHaveAccessibleName("Transactions for Use 23");
	const canvas = diagram
		.element()
		.parentElement?.getBoundingClientRect() as DOMRect;
	const band = bar("Use 23");
	expect(band.top).toBeGreaterThanOrEqual(canvas.top);
	expect(band.bottom).toBeLessThanOrEqual(canvas.bottom);
	expect(canvas.bottom).toBeLessThanOrEqual(
		drawer.element().getBoundingClientRect().top,
	);
});

it("masks the drawer and locks the export with Hide Amounts", async () => {
	await openCashFlow(WORKED_EXAMPLE);
	await node("Other Income").click();
	const total = drawer.getByTestId("drill-down-total");
	await expect.element(total).toHaveTextContent("Income $120.50");
	await page.getByRole("button", { name: "Hide Amounts" }).click();

	await expect.element(total).toHaveTextContent("Income ••••••");
	await expect
		.element(page.getByRole("button", { name: "Export", exact: true }))
		.toHaveAttribute("aria-disabled", "true");
	await expect.element(page.getByTestId("report-export-lock")).toBeVisible();
	const labels = [...document.querySelectorAll("[aria-label], [title]")].map(
		(element) =>
			`${element.getAttribute("aria-label")} ${element.getAttribute("title")}`,
	);
	expect([document.body.textContent, ...labels].join(" ")).not.toMatch(
		/\$|\d\.\d\d/,
	);
});

it("lists Positive Inflow Categories as pills that open their transactions", async () => {
	const { urls } = await openCashFlow(
		// Even when nothing flowed.
		makeCashFlow([], [], {
			positiveInflowCategories:
				makeFlexCashFlow(false).positiveInflowCategories,
		}),
		"zero_based",
	);
	const pill = rail
		.getByRole("list", { name: "Positive Inflow Categories" })
		.getByRole("button", { name: "Clothing +$100.00" });
	await pill.click();
	await expect.element(pill).toHaveAttribute("aria-current", "true");
	const request = urls().find((url) => url.includes("/reports/drill-down?"));
	expect(
		JSON.parse(new URLSearchParams(request?.split("?")[1]).get("target") ?? ""),
	).toEqual({
		role: "net_inflow",
		filters: { include: { categoryIds: ["clothing"] } },
	});
});

it("shows no pills or exclusions when there are none", async () => {
	await openCashFlow();
	await expect.element(node("Living")).toBeVisible();
	await expect
		.element(page.getByText("Positive Inflow Categories"))
		.not.toBeInTheDocument();
	await expect
		.element(page.getByTestId("cash-flow-excluded"))
		.not.toBeInTheDocument();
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
	await openCashFlow({
		...DEFICIT,
		excludedCounts: makeFlexCashFlow(false).excludedCounts,
		positiveInflowCategories: makeFlexCashFlow(false).positiveInflowCategories,
	});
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
	await expect
		.element(rail.getByRole("button", { name: "Clothing +••••••" }))
		.toBeVisible();
	await expect
		.element(rail.getByText(/^Leaves out 1 purchase .* •••••• in all\.$/))
		.toBeVisible();
	await expect
		.element(page.getByTestId("cash-flow-excluded"))
		.toMatchTextContent("1 Spend from Goal (••••••)");
	const labels = [...document.querySelectorAll("[aria-label], [title]")].map(
		(element) =>
			`${element.getAttribute("aria-label")} ${element.getAttribute("title")}`,
	);
	expect([document.body.textContent, ...labels].join(" ")).not.toMatch(
		/\$|\d\.\d\d/,
	);
});

it("masks every amount among the Flex Buckets", async () => {
	await openCashFlow(flexExample);
	await expect.element(node("Fixed")).toBeVisible();
	await page.getByRole("button", { name: "Hide Amounts" }).click();
	await expect
		.element(node("Fixed"))
		.toHaveAccessibleName("Fixed: ••••••, 55% of flow, 1 transaction");
	await node("Flex → Lifestyle").hover();
	await expect
		.element(tooltip)
		.toHaveTextContent("Flex → Lifestyle •••••• · 30% of flow 1 transaction");
	const names = [...document.querySelectorAll("[aria-label]")].map((element) =>
		element.getAttribute("aria-label"),
	);
	expect([document.body.textContent, ...names].join(" ")).not.toMatch(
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
	"fits the page at %ipx, with Save Report and Export",
	async (width) => {
		await page.viewport(width, 800);
		await openCashFlow();
		await expect.element(rail).toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
		const bar = page.getByRole("region", { name: "Report controls" });
		const barHeight = () => bar.element().getBoundingClientRect().height;
		const cashFlowBar = barHeight();
		for (const name of ["Save Report", "Export"]) {
			await expect.element(bar.getByRole("button", { name })).toBeVisible();
		}
		await page.getByRole("tab", { name: "Income vs. Expense" }).click();
		await expect
			.element(bar.getByRole("button", { name: "Save Report" }))
			.toBeVisible();
		// The bar stays in view while scrolling, so it can't take more room.
		expect(cashFlowBar).toBeLessThanOrEqual(barHeight());
	},
);
