import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { mayIncomeExpense } from "@/__tests__/components/reports/income-expense-stub";
import {
	renderReports,
	stubReports,
} from "@/__tests__/components/reports/reports-harness";
import { MAY_TRENDS } from "@/__tests__/components/reports/spending-trends-stub";
import type { ReportComparison } from "@/lib/contracts/report-comparison";

afterEach(() => vi.unstubAllGlobals());

function compared<Figure extends string>(
	current: Record<Figure, number>,
	earlier: Record<Figure, number>,
	earlierRanges = [{ startDate: "2026-02-01", endDate: "2026-02-10" }],
): ReportComparison<Figure> {
	return {
		status: "compared",
		range: { startDate: "2026-03-01", endDate: "2026-03-10" },
		earlierRanges,
		current,
		earlier,
	};
}

const change = (label: string) => page.getByTestId(`report-change-${label}`);
const compareWith = () => page.getByRole("combobox", { name: "Compare with" });
const openTab = (name: string) => page.getByRole("tab", { name }).click();

it("compares Total Spending with the prior period until another comparison is chosen", async () => {
	const byKind = {
		prior_period: compared({ total: 50000 }, { total: 40000 }),
		last_year: compared({ total: 50000 }, { total: 0 }, [
			{ startDate: "2025-03-01", endDate: "2025-03-10" },
		]),
		trailing_average: compared({ total: 50000 }, { total: 30000 }, [
			{ startDate: "2026-02-01", endDate: "2026-02-10" },
			{ startDate: "2026-01-01", endDate: "2026-01-10" },
		]),
	};
	const { urls } = stubReports({
		"spending-breakdown": { comparison: (kind) => byKind[kind] },
		"spending-trends": (params) => ({
			...MAY_TRENDS,
			comparison: byKind[params.get("comparison") as keyof typeof byKind],
		}),
	});
	await renderReports();

	await expect.element(compareWith()).toHaveValue("prior_period");
	await expect
		.element(change("Total Spending"))
		.toMatchTextContent("+$100.00 (+25%)Unfavorable");
	await expect
		.element(
			page.getByText(
				"Comparing Mar 1, 2026 – Mar 10, 2026 with Feb 1, 2026 – Feb 10, 2026",
			),
		)
		.toBeVisible();

	await compareWith().selectOptions("Same period last year");
	await expect
		.element(change("Total Spending"))
		.toMatchTextContent("+$500.00 (—)Unfavorable");
	expect(urls().at(-1)).toContain("comparison=last_year");

	await compareWith().selectOptions("Trailing average");
	await expect
		.element(change("Total Spending"))
		.toMatchTextContent("+$200.00 (+66.7%)Unfavorable");
	await expect
		.element(
			page.getByText(
				"Comparing Mar 1, 2026 – Mar 10, 2026 with the average of Feb 1, 2026 – Feb 10, 2026; Jan 1, 2026 – Jan 10, 2026",
			),
		)
		.toBeVisible();

	// The choice holds across reports.
	await openTab("Spending Trends");
	// Both spending reports have this figure, so look only in the new one's panel.
	const trends = page.getByRole("tabpanel", { name: "Spending Trends" });
	await expect
		.element(trends.getByTestId("report-change-Total Spending"))
		.toMatchTextContent("+$200.00 (+66.7%)Unfavorable");
	await expect
		.element(
			trends.getByTestId("report-stat-Total Spending").getByRole("button"),
		)
		.toHaveTextContent("$120.50");
});

it("says which changes are favorable, in percentage points for Savings Rate", async () => {
	stubReports({
		"income-expense": {
			...mayIncomeExpense(25000, 12050),
			comparison: compared(
				{ income: 200000, expenses: 50000, net: 150000 },
				{ income: 100000, expenses: 80000, net: 20000 },
			),
		},
	});
	await renderReports();
	await openTab("Income vs. Expense");

	await expect
		.element(change("Total Income"))
		.toMatchTextContent("+$1,000.00 (+100%)Favorable");
	await expect
		.element(change("Total Expenses"))
		.toMatchTextContent("-$300.00 (-37.5%)Favorable");
	await expect
		.element(change("Net Savings"))
		.toMatchTextContent("+$1,300.00 (+650%)Favorable");
	await expect
		.element(change("Savings Rate"))
		.toMatchTextContent("+55 ppFavorable");
});

it("has no Savings Rate change without earlier income, and calls no change none", async () => {
	stubReports({
		"income-expense": {
			...mayIncomeExpense(25000, 12050),
			comparison: compared(
				{ income: 1000, expenses: 0, net: 1000 },
				{ income: 0, expenses: 0, net: 0 },
			),
		},
	});
	await renderReports();
	await openTab("Income vs. Expense");

	await expect.element(change("Savings Rate")).toHaveTextContent("—");
	await expect
		.element(change("Total Expenses"))
		.toMatchTextContent("$0.00 (—)No change");
});

it("compares Net Worth, assets and liabilities as balances on a day", async () => {
	stubReports({
		"net-worth": {
			comparison: compared(
				{ netWorth: 55000, assets: 75000, liabilities: 20000 },
				{ netWorth: 60000, assets: 70000, liabilities: 10000 },
			),
		},
	});
	await renderReports();
	await openTab("Net Worth");

	await expect
		.element(change("Latest Net Worth"))
		.toMatchTextContent("-$50.00 (-8.3%)Unfavorable");
	await expect
		.element(change("Latest Assets"))
		.toMatchTextContent("+$50.00 (+7.1%)Favorable");
	await expect
		.element(change("Latest Liabilities"))
		.toMatchTextContent("+$100.00 (+100%)Unfavorable");
	await expect
		.element(
			page.getByText("Comparing balances on Mar 10, 2026 with Feb 10, 2026"),
		)
		.toBeVisible();
});

it("says when there is no earlier data", async () => {
	stubReports({
		"spending-breakdown": {
			comparison: () => ({ status: "no_earlier_data" }),
		},
	});
	await renderReports();

	await expect
		.element(change("Total Spending"))
		.toHaveTextContent("No earlier data");
	await expect.element(page.getByText(/^Comparing/)).not.toBeInTheDocument();
});

it("masks the compared amounts under Hide Amounts", async () => {
	stubReports({
		"spending-breakdown": {
			comparison: () => compared({ total: 50000 }, { total: 40000 }),
		},
	});
	await renderReports();
	await expect
		.element(change("Total Spending"))
		.toMatchTextContent("+$100.00 (+25%)");

	await page.getByRole("button", { name: "Hide Amounts" }).click();

	await expect
		.element(change("Total Spending"))
		.toMatchTextContent("+•••••• (+25%)Unfavorable");
	expect(change("Total Spending").element().textContent).not.toContain(
		"100.00",
	);
});
