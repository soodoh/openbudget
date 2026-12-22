import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import {
	renderReportsPage,
	stubReports,
} from "@/__tests__/components/reports/reports-harness";
import type { NetWorthPoint } from "@/lib/contracts/planning";

beforeEach(() => page.viewport(1280, 800));
afterEach(() => vi.unstubAllGlobals());

/** April in the red, a May that nets to zero, then today. */
const POINTS: NetWorthPoint[] = [
	{
		month: "2026-04",
		isToday: false,
		assets: 150_000,
		liabilities: 250_000,
		netWorth: -100_000,
		families: [
			{ family: "cash", assets: 150_000, liabilities: 0 },
			{ family: "tracking", assets: 0, liabilities: 250_000 },
		],
	},
	{
		month: "2026-05",
		isToday: false,
		assets: 240_000,
		liabilities: 240_000,
		netWorth: 0,
		families: [
			{ family: "cash", assets: 240_000, liabilities: 0 },
			{ family: "tracking", assets: 0, liabilities: 240_000 },
		],
	},
	{
		month: "2026-06",
		isToday: true,
		assets: 400_000,
		liabilities: 230_000,
		netWorth: 170_000,
		families: [
			{ family: "cash", assets: 399_000, liabilities: 0 },
			{ family: "tracking", assets: 1_000, liabilities: 230_000 },
		],
	},
];

const button = (name: string) =>
	page.getByRole("button", { name, exact: true });
const table = (name: string) => page.getByRole("table", { name });
const details = table("Monthly net worth details");
const drawer = page.getByRole("dialog", { name: /^Transactions for / });
const NOTE =
	"Valuation and snapshot changes have no transactions, so this total can differ from the change in Net Worth.";

async function openNetWorth(options: Parameters<typeof stubReports>[0] = {}) {
	const stub = stubReports({ "net-worth": { points: POINTS }, ...options });
	await renderReportsPage();
	await page.getByRole("tab", { name: "Net Worth" }).click();
	return stub;
}

/** Each row's cells, with its header first. */
const rowsOf = (name: string) =>
	table(name)
		.getByRole("row")
		.elements()
		.map((row) => [...row.children].map((cell) => cell.textContent));

it("shows month-ends, then Today, with assets and liabilities by account family", async () => {
	await openNetWorth();
	await expect.element(details).toBeVisible();

	expect(rowsOf("Monthly net worth details")).toEqual([
		["Month", "Assets", "Liabilities", "Net Worth"],
		["Apr 2026", "$1,500.00", "$2,500.00", "-$1,000.00"],
		["May 2026", "$2,400.00", "$2,400.00", "$0.00"],
		["Today", "$4,000.00", "$2,300.00", "$1,700.00"],
	]);
	expect(rowsOf("Assets by account family")).toEqual([
		["Month", "Cash", "Tracking"],
		["Apr 2026", "$1,500.00", "$0.00"],
		["May 2026", "$2,400.00", "$0.00"],
		["Today", "$3,990.00", "$10.00"],
	]);
	// Cash owes nothing in any month.
	expect(rowsOf("Liabilities by account family")).toEqual([
		["Month", "Tracking"],
		["Apr 2026", "$2,500.00"],
		["May 2026", "$2,400.00"],
		["Today", "$2,300.00"],
	]);
	await expect
		.element(page.getByTestId("report-stat-Latest Net Worth"))
		.toHaveTextContent("Latest Net Worth$1,700.00");
	expect(
		page
			.getByTestId("net-worth-axis")
			.element()
			.textContent?.match(/-?\$[\d,.]+/g),
	).toEqual(["$4,000.00", "$2,000.00", "$0.00", "-$2,000.00"]);
});

it("opens a point's entries from the chart or the table, even at zero", async () => {
	const { urls } = await openNetWorth();

	for (const [figure, name, target] of [
		[
			button("Net Worth, Apr 2026: -$1,000.00"),
			"Net Worth, Apr 2026",
			{ role: "net_worth", month: "2026-04" },
		],
		[
			button("Net Worth, May 2026: $0.00"),
			"Net Worth, May 2026",
			{ role: "net_worth", month: "2026-05" },
		],
		[
			details.getByRole("button", { name: "$1,700.00" }),
			"Net Worth, Today",
			{ role: "net_worth", month: "2026-06" },
		],
	] as const) {
		await figure.click();
		await expect
			.element(drawer)
			.toHaveAccessibleName(`Transactions for ${name}`);
		await expect.element(drawer.getByText(NOTE)).toBeVisible();
		const request = urls()
			.filter((url) => url.includes("/drill-down?"))
			.at(-1);
		expect(
			JSON.parse(
				new URLSearchParams(request?.split("?")[1]).get("target") ?? "",
			),
		).toEqual(target);
	}
	await expect
		.element(drawer.getByTestId("drill-down-total"))
		.toHaveTextContent("Net $120.50");
	await userEvent.keyboard("{Escape}");
	await expect
		.element(details.getByRole("button", { name: "$1,700.00" }))
		.toHaveFocus();

	// A chart point keeps its own id under the tooltip, so focus finds it too.
	const april = button("Net Worth, Apr 2026: -$1,000.00");
	await expect
		.element(april)
		.toHaveAccessibleDescription("Show transactions for Net Worth, Apr 2026");
	await april.click();
	await expect.element(drawer).toHaveFocus();
	await expect.element(april).toHaveAttribute("aria-current", "true");
	await userEvent.keyboard("{Escape}");
	await expect.element(drawer).not.toBeInTheDocument();
	await expect.element(april).toHaveFocus();
});

it("explains the total only for Net Worth", async () => {
	await openNetWorth();
	await page.getByRole("tab", { name: "Spending Breakdown" }).click();
	await page
		.getByTestId("report-stat-Total Spending")
		.getByRole("button")
		.click();
	await expect.element(drawer).toBeVisible();
	await expect.element(drawer.getByText(NOTE)).not.toBeInTheDocument();
});

it("shows a point's figures in a tooltip, on hover and keyboard focus", async () => {
	await openNetWorth();
	const tooltip = page.getByTestId("net-worth-tooltip");
	const today = button("Net Worth, Today: $1,700.00");

	await today.hover();
	await expect
		.element(tooltip)
		.toHaveTextContent(
			"TodayAssets$4,000.00Liabilities$2,300.00Net Worth$1,700.00Cash$3,990.00Tracking-$2,290.00",
		);
	await userEvent.unhover(today);
	await expect.element(tooltip).not.toBeInTheDocument();

	await page.getByRole("tab", { name: "Net Worth" }).click();
	await userEvent.keyboard("{Tab}{Tab}");
	await expect.element(button("Net Worth, Apr 2026: -$1,000.00")).toHaveFocus();
	await expect
		.element(tooltip)
		.toHaveTextContent(
			"Apr 2026Assets$1,500.00Liabilities$2,500.00Net Worth-$1,000.00Cash$1,500.00Tracking-$2,500.00",
		);
});

it("masks figures, axis values, tooltips and labels with Hide Amounts", async () => {
	await openNetWorth();
	await expect.element(details).toBeVisible();
	await button("Hide Amounts").click();

	const today = button("Net Worth, Today: ••••••");
	await today.hover();
	await expect
		.element(page.getByTestId("net-worth-tooltip"))
		.toHaveTextContent(
			"TodayAssets••••••Liabilities••••••Net Worth••••••Cash••••••Tracking••••••",
		);
	await expect
		.element(page.getByTestId("net-worth-axis"))
		.toHaveTextContent("••••••".repeat(4));
	const labels = [
		...document.querySelectorAll("[aria-label], [title], [aria-description]"),
	].flatMap((element) =>
		["aria-label", "title", "aria-description"].map((name) =>
			element.getAttribute(name),
		),
	);
	expect([document.body.textContent, ...labels].join(" ")).not.toMatch(
		/\$|\d\.\d\d/,
	);
});

it("explains a range with no month-end and no today", async () => {
	await openNetWorth({ "net-worth": { points: [] } });
	await expect
		.element(
			page.getByText(
				"No month ends in this date range, and it doesn't include today.",
			),
		)
		.toBeVisible();
});

it("fits a narrow screen", async () => {
	await page.viewport(360, 700);
	await openNetWorth();
	await expect.element(details).toBeVisible();
	const chart = page.getByTestId("net-worth-chart").element();
	expect(chart.scrollWidth).toBeLessThanOrEqual(chart.clientWidth);
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(360);
});
