import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { stubAmountsWorkspaceFetch } from "@/__tests__/components/amounts-workspace";
import { DRILL_DOWN } from "@/__tests__/components/reports/drill-down-stub";
import { MAY } from "@/__tests__/components/reports/report-stub";
import {
	renderReports,
	renderReportsPage,
	stubReports,
} from "@/__tests__/components/reports/reports-harness";
import type { SpendingBreakdownReport } from "@/lib/contracts/planning";

beforeEach(() => page.viewport(1280, 800));
afterEach(() => vi.unstubAllGlobals());

const INFLOWS: SpendingBreakdownReport["positiveInflowCategories"] = [
	{
		categoryId: "dining",
		categoryName: "Dining",
		groupName: "Food",
		amount: 4000,
	},
	{ categoryId: "rent", categoryName: "Rent", groupName: "Home", amount: 1000 },
];

const section = page.getByRole("region", {
	name: "Positive Inflow Categories",
});
const inflowTable = section.getByRole("table");
const drawer = page.getByRole("dialog", { name: /^Transactions for / });

it("lists each Category with its group and net inflow apart from spending, and drills into one", async () => {
	const { urls } = stubReports({
		"spending-breakdown": { positiveInflowCategories: INFLOWS },
		"drill-down": () => ({ ...DRILL_DOWN, total: 4000 }),
	});
	await renderReportsPage();

	await expect
		.element(inflowTable.getByRole("row", { name: "Dining Food $40.00" }))
		.toBeVisible();
	await expect
		.element(inflowTable.getByRole("row", { name: "Rent Home $10.00" }))
		.toBeVisible();
	await expect
		.element(section)
		.toMatchTextContent(
			"left out of Total Spending, the bars and the shares, so Total Spending can differ from Income vs. Expense",
		);
	await expect
		.element(page.getByTestId("report-stat-Total Spending"))
		.toMatchTextContent("$120.50");
	const bars = page
		.getByRole("list", { name: "Category shares of spending" })
		.getByRole("listitem");
	expect(bars.elements()).toHaveLength(1);

	await inflowTable.getByRole("button", { name: "$40.00" }).click();
	await expect.element(drawer).toHaveAccessibleName("Transactions for Dining");
	await expect
		.element(drawer.getByTestId("drill-down-total"))
		.toHaveTextContent("Net inflow $40.00");
	const url = urls().find((url) => url.includes("/reports/drill-down?"));
	const target = new URLSearchParams(url?.split("?")[1]).get("target");
	expect(JSON.parse(target ?? "null")).toEqual({
		role: "net_inflow",
		filters: { include: { categoryIds: ["dining"] } },
	});
});

it("hides the section when no Category has a positive inflow", async () => {
	stubReports();
	await renderReports();

	await expect
		.element(page.getByRole("table", { name: "Ranked spending categories" }))
		.toBeVisible();
	await expect.element(section).not.toBeInTheDocument();
});

it("shows the section in a period with only refunds", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async () =>
			Response.json({
				...MAY,
				total: 0,
				items: [],
				positiveInflowCategories: INFLOWS,
			}),
		),
	);
	await renderReports();

	await expect
		.element(page.getByText("No spending in this date range."))
		.toBeVisible();
	await expect
		.element(inflowTable.getByRole("row", { name: "Dining Food $40.00" }))
		.toBeVisible();
});

it("masks the inflows under Hide Amounts", async () => {
	stubReports({
		"spending-breakdown": { positiveInflowCategories: INFLOWS },
	});
	const fetch = globalThis.fetch;
	stubAmountsWorkspaceFetch(fetch);
	await renderReports();
	await expect
		.element(inflowTable.getByRole("row", { name: "Dining Food $40.00" }))
		.toBeVisible();

	await page.getByRole("button", { name: "Hide Amounts" }).click();

	await expect
		.element(inflowTable.getByRole("row", { name: "Dining Food ••••••" }))
		.toBeVisible();
	await expect
		.element(inflowTable.getByRole("row", { name: "Rent Home ••••••" }))
		.toBeVisible();
	await expect.element(section).not.toMatchTextContent("$");
});
