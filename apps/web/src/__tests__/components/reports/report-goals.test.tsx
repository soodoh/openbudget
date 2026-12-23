import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DRILL_DOWN } from "@/__tests__/components/reports/drill-down-stub";
import { mayIncomeExpense } from "@/__tests__/components/reports/income-expense-stub";
import {
	renderReports,
	renderReportsPage,
	stubReports,
} from "@/__tests__/components/reports/reports-harness";
import { savedReportsStub } from "@/__tests__/components/reports/saved-reports-stub";
import { reportFiltersInput } from "@/lib/contracts/report-filters";

afterEach(() => vi.unstubAllGlobals());

const button = (name: string) =>
	page.getByRole("button", { name, exact: true });
const spendFromGoal = () =>
	page.getByRole("checkbox", { name: "Include Spend from Goal" });

/** The filters of the latest request for `report`, or null when it had none. */
function lastFilters(urls: string[], report: string) {
	const url = urls
		.filter((each) => each.includes(`/reports/${report}?`))
		.at(-1);
	const json = new URLSearchParams(url?.split("?")[1]).get("filters");
	return json === null ? null : JSON.parse(json);
}

async function closeFilters() {
	await userEvent.keyboard("{Escape}");
	await expect
		.element(page.getByLabelText("Search filters"))
		.not.toBeInTheDocument();
}

it("filters by Goal, archived ones included, without changing Include Spend from Goal", async () => {
	const { urls } = stubReports({ mode: "forecast" });
	await renderReports({ mode: "forecast" });
	await expect.element(spendFromGoal()).not.toBeChecked();

	await button("Filters").click();
	await button("Goals").click();
	await expect
		.element(page.getByRole("list", { name: "Goals" }))
		.toMatchTextContent(/Old Car\s*Archived/);
	await button("Include Goal Japan Trip").click();
	await button("Exclude Goal Old Car").click();
	await expect
		.poll(() => lastFilters(urls(), "spending-breakdown"))
		.toEqual({
			include: { goalIds: ["japan"] },
			exclude: { goalIds: ["car"] },
		});
	await closeFilters();
	await expect.element(spendFromGoal()).not.toBeChecked();

	await spendFromGoal().click();
	await expect
		.poll(() => lastFilters(urls(), "spending-breakdown"))
		.toEqual({
			include: { goalIds: ["japan"] },
			exclude: { goalIds: ["car"] },
			includeSpendFromGoal: true,
		});

	// Clearing the filters keeps the setting, which isn't one of them.
	await button("Filters 2 active").click();
	await button("Clear all").click();
	await expect
		.poll(() => lastFilters(urls(), "spending-breakdown"))
		.toEqual({ include: {}, exclude: {}, includeSpendFromGoal: true });
	await closeFilters();
	await expect.element(spendFromGoal()).toBeChecked();

	// Neither applies to Net Worth.
	await page.getByRole("tab", { name: "Net Worth" }).click();
	await expect.element(spendFromGoal()).not.toBeInTheDocument();
});

it("hides both controls in Zero-Based Mode", async () => {
	const { urls } = stubReports();
	await renderReports();
	await button("Filters").click();

	await expect.element(button("Categories")).toBeVisible();
	await expect.element(button("Goals")).not.toBeInTheDocument();
	await expect.element(spendFromGoal()).not.toBeInTheDocument();
	expect(urls().some((url) => url.endsWith("/goals"))).toBe(false);
});

it.each([["Spending Breakdown"], ["Spending Trends"], ["Income vs. Expense"]])(
	"offers to turn on Include Spend from Goal on an empty %s",
	async (tab) => {
		const empty = { spendFromGoalHidden: true as const };
		const range = { startDate: "2026-05-01", endDate: "2026-05-31" };
		const { urls } = stubReports({
			mode: "forecast",
			"spending-breakdown": { ...empty, total: 0, items: [] },
			"spending-trends": () => ({
				...range,
				...empty,
				months: ["2026-05"],
				groups: [],
			}),
			"income-expense": { ...mayIncomeExpense(0, 0), ...empty },
		});
		await renderReports({ mode: "forecast" });
		await page.getByRole("tab", { name: tab }).click();

		// The outgoing report's panel, which offers it too, stays mounted for a
		// moment after the tab click.
		await page
			.getByRole("tabpanel", { name: tab })
			.getByRole("button", {
				name: "Turn on Include Spend from Goal",
				exact: true,
			})
			.click();

		await expect.element(spendFromGoal()).toBeChecked();
		const report = {
			"Spending Breakdown": "spending-breakdown",
			"Spending Trends": "spending-trends",
			"Income vs. Expense": "income-expense",
		}[tab] as string;
		await expect
			.poll(() => lastFilters(urls(), report))
			.toEqual({ include: {}, exclude: {}, includeSpendFromGoal: true });
	},
);

it("shows a Goal pill on linked rows in the drill-down", async () => {
	const [first, ...rest] = DRILL_DOWN.rows;
	stubReports({
		mode: "forecast",
		"income-expense": mayIncomeExpense(25_000, 12_050),
		"drill-down": () => ({
			...DRILL_DOWN,
			rows: [
				{
					...first,
					goalLink: {
						goalId: "japan",
						goalName: "Japan Trip",
						goalLinkKind: "spend_from_goal",
					},
				},
				...rest,
			],
		}),
	});
	await renderReportsPage();
	await page.getByRole("tab", { name: "Income vs. Expense" }).click();
	await page
		.getByRole("tabpanel", { name: "Income vs. Expense" })
		.getByRole("button", { name: "$120.50" })
		.first()
		.click();

	await expect
		.element(page.getByTestId("drill-down-row-bought"))
		.toMatchTextContent("Spend from Goal: Japan Trip");
	await expect
		.element(page.getByTestId("drill-down-row-refund"))
		.not.toMatchTextContent("Japan Trip");
});

it("saves both settings, and restores them on load", async () => {
	const savedReports = savedReportsStub([
		{
			id: "saved-japan",
			name: "Japan",
			reportType: "spending_breakdown",
			groupingMode: null,
			period: { kind: "relative", preset: "this_month" },
			filters: reportFiltersInput.parse({
				include: { goalIds: ["japan"] },
				includeSpendFromGoal: true,
			}),
			removedFilters: [],
		},
	]);
	const { urls } = stubReports({ mode: "forecast", savedReports });
	await renderReports({ mode: "forecast" });

	await button("Saved Reports").click();
	await page.getByRole("menuitemradio", { name: /Japan/ }).click();
	await expect.element(spendFromGoal()).toBeChecked();
	await expect
		.poll(() => lastFilters(urls(), "spending-breakdown"))
		.toEqual({
			include: { goalIds: ["japan"] },
			exclude: {},
			includeSpendFromGoal: true,
		});
	await expect.element(button("Save changes")).toBeDisabled();

	// Turning the setting off is a change to save.
	await spendFromGoal().click();
	await expect.element(page.getByText("Modified")).toBeVisible();
	await button("Save changes").click();
	await expect.element(button("Save changes")).toBeDisabled();
	await spendFromGoal().click();
	await expect.element(page.getByText("Modified")).toBeVisible();
});
