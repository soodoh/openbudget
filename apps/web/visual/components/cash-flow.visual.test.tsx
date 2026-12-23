import { afterEach, beforeEach, expect, it } from "vitest";
import { page } from "vitest/browser";
import { CashFlow } from "@/components/reports/cash-flow";
import {
	NO_REPORT_FILTERS,
	withSpendFromGoal,
} from "@/lib/contracts/report-filters";
import { DEFAULT_REPORT_GROUPING } from "@/lib/contracts/report-grouping";
import { makeFlexCashFlow } from "../../src/__tests__/components/reports/cash-flow-stub";
import { captureWholeElement } from "../capture";
import {
	freezeVisualDate,
	restoreVisualStubs,
	stubVisualApi,
} from "../fixtures";
import { APP_PAGE_CLASS } from "../fixtures/app-page";
import { renderVisual } from "../helpers";

beforeEach(freezeVisualDate);
afterEach(restoreVisualStubs);

const noop = () => {};

it.each([
	{ name: "surplus-light", theme: "light", spendFromGoal: false },
	{ name: "deficit-light", theme: "light", spendFromGoal: true },
	{ name: "deficit-dark", theme: "dark", spendFromGoal: true },
	{
		name: "hide-amounts",
		theme: "light",
		spendFromGoal: false,
		hideAmounts: true,
	},
	{
		name: "phone-funnel-deficit",
		theme: "light",
		spendFromGoal: true,
		viewport: "phone",
	},
] as const)(
	"renders the Flex Bucket grouping and the rail's edge cases: $name",
	async ({ name, spendFromGoal, ...options }) => {
		const viewport = ("viewport" in options && options.viewport) || "desktop";
		stubVisualApi((url) =>
			url.startsWith("/api/budgets/budget/reports/cash-flow?")
				? makeFlexCashFlow(spendFromGoal)
				: undefined,
		);
		const { root } = await renderVisual(
			<CashFlow
				budgetId="budget"
				currency="USD"
				mode="forecast"
				period={{ kind: "relative", preset: "this_month" }}
				filters={withSpendFromGoal(NO_REPORT_FILTERS, spendFromGoal)}
				filtered={false}
				comparison="prior_period"
				cashFlowGrouping="flex_bucket"
				grouping={DEFAULT_REPORT_GROUPING}
				onGroupingChange={noop}
				includeCurrentMonth={false}
				onIncludeCurrentMonthChange={noop}
				onIncludeSpendFromGoal={noop}
				onSpendFromGoalChange={noop}
			/>,
			{ ...options, viewport, wrapperClassName: APP_PAGE_CLASS },
		);
		await expect
			.element(
				viewport === "phone"
					? page.getByRole("region", { name: "Spending Allocation" })
					: page.getByRole("group", { name: "Cash flow diagram" }),
			)
			.toBeVisible();

		await captureWholeElement(root, viewport, `flex-bucket-${name}`);
	},
);
