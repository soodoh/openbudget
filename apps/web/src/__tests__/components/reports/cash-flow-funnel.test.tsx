import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import {
	makeCashFlow,
	makeFlexCashFlow,
	makeGroupedCashFlow,
} from "@/__tests__/components/reports/cash-flow-stub";
import { DRILL_DOWN } from "@/__tests__/components/reports/drill-down-stub";
import {
	renderReportsInShell,
	renderReportsPage,
	stubReports,
} from "@/__tests__/components/reports/reports-harness";

beforeEach(() => page.viewport(390, 844));
afterEach(() => vi.unstubAllGlobals());

const diagram = page.getByRole("group", { name: "Cash flow diagram" });
const inflows = page.getByRole("region", { name: /^Inflows/ });
const pool = page.getByRole("region", { name: "Pool Conservation" });
const spending = page.getByRole("region", { name: "Spending Allocation" });
const rail = page.getByRole("region", { name: "Flow Conservation" });
const drawer = page.getByRole("dialog", { name: /^Transactions for / });
/** Each figure's button text, in the order shown. */
const figures = (section: typeof inflows) =>
	section
		.getByRole("button")
		.elements()
		.map((button) => button.textContent);

/** The ticket's February: in deficit, with Clothing refunded past its spending. */
const FEBRUARY = makeCashFlow(
	[
		{ id: "income:salary", label: "Salary", amount: 300_000, kind: "income" },
		{
			id: "deficit",
			label: "Deficit (From Cash / Savings)",
			amount: 60_000,
			kind: "deficit",
		},
	],
	[
		{
			id: "category:rent",
			label: "Rent",
			amount: 240_000,
			kind: "category",
			drillDown: {
				role: "net_spending",
				filters: { include: { categoryIds: ["rent"] } },
			},
		},
		{
			id: "category:groceries",
			label: "Groceries",
			amount: 120_000,
			kind: "category",
			drillDown: {
				role: "net_spending",
				filters: { include: { categoryIds: ["groceries"] } },
			},
		},
	],
	{
		positiveInflowCategories: [
			{
				categoryId: "clothing",
				categoryName: "Clothing",
				groupName: "Lifestyle",
				amount: 8_000,
				transactionCount: 1,
				drillDown: {
					role: "net_inflow",
					filters: { include: { categoryIds: ["clothing"] } },
				},
			},
		],
	},
);

async function openCashFlow(
	overrides: Parameters<typeof stubReports>[0] = {
		"cash-flow": FEBRUARY,
	},
) {
	const stub = stubReports({ mode: "forecast", ...overrides });
	await renderReportsPage("?report=cash_flow");
	await expect
		.element(page.getByRole("tab", { name: "Cash Flow" }))
		.toHaveAttribute("aria-selected", "true");
	return stub;
}

it("worked example: funnels a deficit February, drills down and hides amounts", async () => {
	const { urls } = await openCashFlow();

	await expect
		.element(page.getByRole("region", { name: "Inflows & Deficit Bridge" }))
		.toBeVisible();
	await expect.element(diagram).not.toBeInTheDocument();
	await expect
		.element(page.getByRole("table", { name: "Flow Breakdown" }))
		.not.toBeInTheDocument();
	await expect.element(inflows).toMatchTextContent("$3,600.00");
	expect(figures(inflows)).toEqual([
		"Salary$3,000.00",
		"Deficit (From Cash / Savings)$600.00",
	]);
	await expect.element(pool).toMatchTextContent("Pool Conservation$3,600.00");
	expect(figures(spending)).toEqual([
		"Rent$2,400.0066.7% of Pool",
		"Groceries$1,200.0033.3% of Pool",
	]);
	expect(fills()).toEqual([0.67, 0.33]);
	await expect
		.element(page.getByRole("button", { name: /Net Savings/ }))
		.not.toBeInTheDocument();
	// The cards, divider, bars and rail run down the page in that order.
	const tops = [inflows, pool, spending, rail].map(
		(part) => part.element().getBoundingClientRect().top,
	);
	expect(tops).toEqual([...tops].sort((a, b) => a - b));
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);

	const groceries = spending.getByRole("button", { name: /^Groceries/ });
	await groceries.click();
	await expect
		.element(drawer)
		.toHaveAccessibleName("Transactions for Groceries");
	await expect.element(groceries).toHaveAttribute("aria-current", "true");
	await expect
		.element(drawer.getByTestId("drill-down-row-bought"))
		.toMatchTextContent("$130.50");
	expect(
		JSON.parse(
			new URLSearchParams(
				urls()
					.find((url) => url.includes("/reports/drill-down?"))
					?.split("?")[1],
			).get("target") ?? "",
		),
	).toEqual({
		role: "net_spending",
		filters: { include: { categoryIds: ["groceries"] } },
	});

	await page.getByRole("button", { name: "Hide Amounts" }).click();
	await expect
		.element(drawer.getByTestId("drill-down-row-bought"))
		.toMatchTextContent("••••••");
	expect(figures(inflows)).toEqual([
		"Salary••••••",
		"Deficit (From Cash / Savings)••••••",
	]);
	await expect.element(pool).toMatchTextContent("Pool Conservation••••••");
	expect(figures(spending)).toEqual([
		"Rent••••••66.7% of Pool",
		"Groceries••••••33.3% of Pool",
	]);
	await expect
		.element(rail.getByRole("button", { name: "Clothing +••••••" }))
		.toBeVisible();
	await expect
		.element(drawer.getByTestId("drill-down-row-refund"))
		.toMatchTextContent("••••••");
	expect(fills()).toEqual([0.67, 0.33]);
	const labels = [...document.querySelectorAll("[aria-label], [title]")].map(
		(element) =>
			`${element.getAttribute("aria-label")} ${element.getAttribute("title")}`,
	);
	expect([document.body.textContent, ...labels].join(" ")).not.toMatch(
		/\$|\d\.\d\d/,
	);
});

it("opens every figure's transactions, and returns the focus", async () => {
	await openCashFlow({
		"cash-flow": FEBRUARY,
		"drill-down": () => DRILL_DOWN,
	});
	for (const [figure, name] of [
		[inflows.getByRole("button", { name: /^Salary/ }), "Salary"],
		[
			inflows.getByRole("button", { name: /^Deficit/ }),
			"Deficit (From Cash / Savings)",
		],
		[spending.getByRole("button", { name: /^Rent/ }), "Rent"],
		[rail.getByRole("button", { name: "Clothing +$80.00" }), "Clothing"],
	] as const) {
		await figure.click();
		await expect
			.element(drawer)
			.toHaveAccessibleName(`Transactions for ${name}`);
		await expect
			.element(drawer.getByTestId("drill-down-total"))
			.toBeInTheDocument();
		await page.getByRole("button", { name: "Close transactions" }).click();
		await expect.element(figure).toHaveFocus();
	}
});

/** Each bar's filled share of its row, as drawn. */
const fills = () =>
	spending
		.getByTestId("cash-flow-bar-fill")
		.elements()
		.map(
			(fill) =>
				Math.round(
					(fill.getBoundingClientRect().width /
						(fill.parentElement?.clientWidth ?? 0)) *
						100,
				) / 100,
		);
const targets = (urls: string[]) =>
	urls
		.filter((url) => url.includes("/reports/drill-down?"))
		.map((url) =>
			JSON.parse(new URLSearchParams(url.split("?")[1]).get("target") ?? ""),
		);

const SURPLUS = makeCashFlow(
	[{ id: "income:salary", label: "Salary", amount: 500_000, kind: "income" }],
	[
		{ id: "group:living", label: "Living", amount: 200_000, kind: "group" },
		{
			id: "savings",
			label: "Net Savings",
			amount: 300_000,
			kind: "savings",
			drillDown: { filters: { exclude: { categoryIds: ["books"] } } },
		},
	],
);

it("ends a surplus with Net Savings and the Savings Rate", async () => {
	const { urls } = await openCashFlow({ "cash-flow": SURPLUS });
	await expect
		.element(page.getByRole("region", { name: "Inflows", exact: true }))
		.toBeVisible();
	const savings = page.getByRole("button", { name: /^Net Savings/ });
	await expect.element(savings).toMatchTextContent("$3,000.00");
	await expect.element(savings).toMatchTextContent("Savings Rate 60%");
	// Net Savings is no spending, and follows it.
	expect(figures(spending)).toEqual(["Living$2,000.0040% of Pool"]);
	expect(savings.element().getBoundingClientRect().top).toBeGreaterThan(
		spending.element().getBoundingClientRect().bottom,
	);
	expect(fills()).toEqual([0.4]);

	await savings.click();
	await expect
		.element(drawer)
		.toHaveAccessibleName("Transactions for Net Savings");
	await expect
		.poll(() => targets(urls()))
		.toEqual([{ filters: { exclude: { categoryIds: ["books"] } } }]);

	await page.getByRole("button", { name: "Hide Amounts" }).click();
	await expect.element(savings).toMatchTextContent("••••••");
	await expect.element(savings).not.toMatchTextContent("$");
	expect(fills()).toEqual([0.4]);
});

it("omits Net Savings when the period breaks even", async () => {
	await openCashFlow({
		"cash-flow": makeCashFlow(
			[{ id: "pay", label: "Pay", amount: 100, kind: "income" }],
			[{ id: "rent", label: "Rent", amount: 100, kind: "category" }],
		),
	});
	await expect.element(spending).toBeVisible();
	await expect
		.element(page.getByRole("region", { name: "Inflows", exact: true }))
		.toBeVisible();
	await expect
		.element(page.getByRole("button", { name: /^Net Savings/ }))
		.not.toBeInTheDocument();
});

it("nests each Category Group's Categories in Group → Category", async () => {
	const { urls } = await openCashFlow({
		"cash-flow": makeGroupedCashFlow("group_to_category"),
	});
	const living = spending.getByRole("list", { name: "Within Living" });
	await expect.element(living).toBeVisible();
	expect(figures(living)).toEqual([
		"Rent$2,000.0040% of Pool",
		"Utilities$300.006% of Pool",
	]);
	expect(figures(spending)).toEqual([
		"Living$2,300.0046% of Pool",
		"Rent$2,000.0040% of Pool",
		"Utilities$300.006% of Pool",
		"Food$900.0018% of Pool",
		"Groceries$700.0014% of Pool",
		"Dining$200.004% of Pool",
	]);
	// The desktop's ways to narrow the diagram are not offered.
	await expect
		.element(page.getByRole("group", { name: "Isolate Group" }))
		.not.toBeInTheDocument();

	await living.getByRole("button", { name: /^Rent/ }).click();
	await expect
		.element(drawer)
		.toHaveAccessibleName("Transactions for Living → Rent");
	await expect
		.poll(() => targets(urls()))
		.toEqual([
			{ role: "net_spending", filters: { include: { categoryIds: ["rent"] } } },
		]);
});

it("shows what each Flex Bucket sends to its Category Groups", async () => {
	await openCashFlow({ "cash-flow": makeFlexCashFlow(true) });
	await expect.element(spending).toBeVisible();
	// Lifestyle's two parts, not its whole beside them.
	expect(figures(spending)).toEqual([
		"Fixed$2,200.0050% of Pool",
		"Home$2,200.0050% of Pool",
		"Non-Monthly$1,000.0022.7% of Pool",
		"Lifestyle$1,000.0022.7% of Pool",
		"Flex$1,200.0027.3% of Pool",
		"Lifestyle$1,200.0027.3% of Pool",
	]);
	const lifestyle = spending
		.getByRole("list", { name: "Within Non-Monthly" })
		.getByRole("button", { name: /^Lifestyle/ });
	await lifestyle.click();
	await expect
		.element(drawer)
		.toHaveAccessibleName("Transactions for Non-Monthly → Lifestyle");
	// A ribbon's part is still in the report the drawer reads.
	await expect
		.element(drawer.getByTestId("drill-down-total"))
		.toBeInTheDocument();
	await expect.element(lifestyle).toHaveAttribute("aria-current", "true");
});

it("says when nothing flowed, and keeps the Positive Inflow Categories", async () => {
	await openCashFlow({
		"cash-flow": makeCashFlow([], [], {
			positiveInflowCategories: FEBRUARY.positiveInflowCategories,
		}),
	});
	await expect
		.element(page.getByText("No income or expenses in this date range."))
		.toBeVisible();
	await expect.element(spending).not.toBeInTheDocument();
	await rail.getByRole("button", { name: "Clothing +$80.00" }).click();
	await expect
		.element(drawer)
		.toHaveAccessibleName("Transactions for Clothing");
});

it("draws the Sankey again once the window is wide", async () => {
	await openCashFlow();
	await expect.element(spending).toBeVisible();
	await page.viewport(1280, 800);
	await expect.element(diagram).toBeVisible();
	await expect.element(spending).not.toBeInTheDocument();
	await page.viewport(390, 844);
	await expect.element(spending).toBeVisible();
	await expect.element(diagram).not.toBeInTheDocument();
});

it.each([390, 360, 320])(
	"fits long names and large amounts, and every control, at %ipx",
	async (width) => {
		await page.viewport(width, 800);
		const long = "Subscriptions_memberships_and_everything_else_forgotten";
		await openCashFlow({
			"cash-flow": makeCashFlow(
				[
					{ id: "a", label: long, amount: 98_765_432_100, kind: "income" },
					{
						id: "deficit",
						label: "Deficit (From Cash / Savings)",
						amount: 98_765_432_100,
						kind: "deficit",
					},
				],
				[
					{
						id: "use",
						label: long,
						amount: 197_530_864_200,
						kind: "category",
					},
				],
			),
		});
		await expect.element(spending).toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
		for (const part of [inflows, pool, spending]) {
			const clipped = [part.element(), ...part.element().querySelectorAll("*")]
				.filter((element) => element.scrollWidth > element.clientWidth + 1)
				.filter((element) => element.clientWidth > 0);
			expect(clipped).toEqual([]);
		}
		const controls = page.getByRole("region", { name: "Report controls" });
		for (const name of [
			/^Saved Report/,
			"Save Report",
			/^Date preset/,
			"Custom range",
			"Export",
			"Filters",
		]) {
			await expect
				.element(controls.getByRole("button", { name, exact: true }).first())
				.toBeVisible();
		}
		await expect
			.element(controls.getByRole("combobox", { name: "Group spending by" }))
			.toBeVisible();
	},
);

it.each([
	[390, 844],
	[360, 640],
	// Landscape phones.
	[667, 375],
	[568, 320],
])(
	"keeps the tapped figure between the command bar and the drawer at %ix%i",
	async (width, height) => {
		await renderReportsInShell(width, {
			height,
			reportType: "cash_flow",
			overrides: { "cash-flow": FEBRUARY },
		});
		for (const [figure, name] of [
			[spending.getByRole("button", { name: /^Groceries/ }), "Groceries"],
			[rail.getByRole("button", { name: "Clothing +$80.00" }), "Clothing"],
			[inflows.getByRole("button", { name: /^Salary/ }), "Salary"],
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
			const box = figure.element().getBoundingClientRect();
			// A short viewport scrolls the bar away, so the window's top counts too.
			expect(box.top, name).toBeGreaterThanOrEqual(Math.max(0, bar.bottom));
			expect(box.bottom, name).toBeLessThanOrEqual(
				drawer.element().getBoundingClientRect().top,
			);
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
		}
	},
);
