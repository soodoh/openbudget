import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { stubAmountsWorkspaceFetch } from "@/__tests__/components/amounts-workspace";
import {
	renderReports,
	stubReports,
} from "@/__tests__/components/reports/reports-harness";
import { EXPORTS_DISABLED_MESSAGE } from "@/lib/contracts/export";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const exportUrl = (query: string) =>
	`/api/budgets/report-budget/reports/export?${query}`;

const attachment = () =>
	new Response("Section", {
		headers: {
			"Content-Disposition": 'attachment; filename="from-the-server.csv"',
		},
	});

/** Stubs the reports and their export, and records what gets downloaded. */
async function renderWithExports(respond: () => Response = attachment) {
	const { requests } = stubReports();
	const exports = vi.fn(async (_url: string) => respond());
	stubAmountsWorkspaceFetch((url) =>
		url.includes("/reports/export?") ? exports(url) : requests(url),
	);
	const downloads: string[] = [];
	vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
		this: HTMLAnchorElement,
	) {
		downloads.push(this.download);
	});
	await renderReports();
	return {
		urls: () => exports.mock.calls.map(([url]) => url),
		downloads,
	};
}

const exportButton = () =>
	page.getByRole("button", { name: "Export", exact: true });

async function exportAs(format: "CSV" | "TSV") {
	await exportButton().click();
	await page.getByRole("menuitem", { name: `Export as ${format}` }).click();
}

it("downloads the report on screen in the chosen format", async () => {
	const { urls, downloads } = await renderWithExports();

	await exportAs("CSV");
	await expect.poll(() => downloads).toEqual(["from-the-server.csv"]);
	await exportAs("TSV");
	await expect.poll(() => downloads).toHaveLength(2);

	expect(urls()).toEqual([
		exportUrl("preset=this_month&report=spending_breakdown&format=csv"),
		exportUrl("preset=this_month&report=spending_breakdown&format=tsv"),
	]);
});

it("exports Income vs. Expense with Include current month as it is shown", async () => {
	const { urls } = await renderWithExports();
	const tab = (name: string) => page.getByRole("tab", { name });
	const include = page.getByRole("checkbox", {
		name: "Include current month",
	});

	await tab("Income vs. Expense").click();
	await include.click();
	await exportAs("CSV");
	// Leaving the report puts the setting back.
	await tab("Net Worth").click();
	await tab("Income vs. Expense").click();
	await expect.element(include).not.toBeChecked();
	await exportAs("CSV");

	await expect
		.poll(urls)
		.toEqual([
			exportUrl(
				"preset=this_month&report=income_expense&format=csv&includeCurrentMonth=true",
			),
			exportUrl("preset=this_month&report=income_expense&format=csv"),
		]);
});

it("exports Cash Flow by its own grouping, which other reports leave out", async () => {
	const { urls } = await renderWithExports();
	await page.getByRole("tab", { name: "Cash Flow" }).click();
	await exportAs("CSV");
	await page
		.getByRole("combobox", { name: "Group spending by" })
		.selectOptions("Group → Category");
	await exportAs("TSV");
	await page.getByRole("tab", { name: "Net Worth" }).click();
	await exportAs("CSV");

	await expect
		.poll(urls)
		.toEqual([
			exportUrl("preset=this_month&report=cash_flow&format=csv"),
			exportUrl(
				"preset=this_month&report=cash_flow&format=tsv&cashFlowGrouping=group_to_category",
			),
			exportUrl("preset=this_month&report=net_worth&format=csv"),
		]);
});

it("shows the server's refusal, until another report is chosen", async () => {
	const { downloads } = await renderWithExports(() =>
		Response.json({ error: EXPORTS_DISABLED_MESSAGE }, { status: 403 }),
	);

	await exportAs("CSV");
	await expect
		.element(page.getByRole("alert"))
		.toHaveTextContent(EXPORTS_DISABLED_MESSAGE);
	expect(downloads).toEqual([]);

	await page.getByRole("tab", { name: "Spending Trends" }).click();
	await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
});

it("locks the export under Hide Amounts, explaining why to the keyboard", async () => {
	const { urls } = await renderWithExports();
	await expect
		.element(exportButton())
		.toHaveAttribute("aria-disabled", "false");

	await page.getByRole("button", { name: "Hide Amounts" }).click();

	await expect.element(exportButton()).toHaveAttribute("aria-disabled", "true");
	await expect
		.element(exportButton())
		.toHaveAccessibleDescription(EXPORTS_DISABLED_MESSAGE);
	await expect.element(page.getByTestId("report-export-lock")).toBeVisible();

	const tooltips = () =>
		[...document.querySelectorAll('[data-slot="tooltip-content"]')].map(
			(tooltip) => tooltip.textContent,
		);
	expect(tooltips()).not.toContain(EXPORTS_DISABLED_MESSAGE);

	// Tab into the button from the control before it, as a keyboard user would.
	(
		page.getByRole("button", { name: "Custom range" }).element() as HTMLElement
	).focus();
	await userEvent.tab();
	await expect.element(exportButton()).toHaveFocus();
	await expect.poll(tooltips).toContain(EXPORTS_DISABLED_MESSAGE);

	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
	expect(urls()).toEqual([]);
});
