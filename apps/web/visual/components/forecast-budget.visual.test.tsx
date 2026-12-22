import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { stubForecastBudgetApi } from "@/__tests__/components/budget/forecast-budget-harness";
import { BudgetGrid } from "@/components/budget/budget-grid";
import { BudgetView } from "@/components/budget/budget-view";
import { CategoryInspector } from "@/components/budget/category-inspector";
import type { GridData } from "@/lib/contracts/budget";
import { parkPointer } from "../fixtures/pointer";
import {
	VISUAL_BUDGET_ID,
	VISUAL_DAY,
	VISUAL_MONTH,
	VISUAL_NOW,
	zeroBasedGrid,
} from "../fixtures/zero-based-budget";
import {
	type RenderVisualOptions,
	renderVisual,
	settleVisualFrame,
} from "../helpers";

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(VISUAL_NOW);
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

async function capture(
	root: ReturnType<typeof page.getByTestId>,
	name: string,
) {
	await parkPointer();
	await settleVisualFrame();
	await expect(root).toMatchScreenshot(name);
}

/** Controls only a Zero-Based Budget offers. */
async function expectNoZeroBasedControls() {
	for (const locator of [
		page.getByRole("heading", { name: "Target", exact: true }),
		page.getByRole("heading", { name: "Targets Summary" }),
		page.getByRole("region", { name: "Auto-Assign" }),
		page.getByRole("button", { name: "Recent Moves" }),
		page.getByRole("heading", { name: "Move History" }),
	])
		await expect.element(locator).not.toBeInTheDocument();
}

/**
 * The Zero-Based fixture without what a Forecast Budget can't hold: Credit Card
 * Payment Categories and Targets.
 */
function forecastModeGrid(): GridData {
	const grid = zeroBasedGrid();
	return {
		...grid,
		targetsSummary: null,
		groups: grid.groups
			.filter((group) => group.name !== "Credit Card Payments")
			.map((group) => ({
				...group,
				categories: group.categories.map((category) => ({
					...category,
					plan: {
						...category.plan,
						target: null,
						targetProgress: null,
						targetSnoozed: false,
						needed: 0,
						scheduledOutflow: 0,
						scheduledCount: 0,
						status: "none" as const,
					},
				})),
			})),
	};
}

// `BudgetView` now sends Forecast Mode to the ledger below, so these two
// components are composed here to cover their `mode="forecast"` rendering.
describe("Budget grid and Category Inspector in Forecast Mode", () => {
	function renderForecastGrid(
		selected: string | null,
		options: RenderVisualOptions = {},
	) {
		const gridData = forecastModeGrid();
		const selectedCategories = gridData.groups
			.flatMap((group) => group.categories)
			.filter((category) => category.name === selected);
		const noop = () => {};
		const save = async () => true;
		return renderVisual(
			<div className="flex flex-col items-start gap-4 lg:flex-row">
				<div className="w-full min-w-0 flex-1">
					<BudgetGrid
						gridData={gridData}
						visibleGroups={gridData.groups}
						filtered={false}
						view="all"
						onViewChange={noop}
						search=""
						onSearchChange={noop}
						budgetId={VISUAL_BUDGET_ID}
						readOnly={false}
						selectedCategoryIds={
							new Set(selectedCategories.map(({ id }) => id))
						}
						assignmentPending={false}
						canUndo={false}
						canRedo={false}
						onReplay={noop}
						onSelectCategory={noop}
						onToggleCategorySelection={noop}
						onToggleGroupSelection={noop}
						onRemoveSelection={noop}
						onAssign={noop}
						onMove={noop}
						onError={noop}
					/>
				</div>
				<aside className="w-full shrink-0 rounded-lg border bg-card p-4 lg:w-80">
					<CategoryInspector
						budgetId={VISUAL_BUDGET_ID}
						gridData={gridData}
						readOnly={false}
						mode="forecast"
						selectedCategories={selectedCategories}
						assignmentPending={false}
						onAssign={save}
						onAutoAssign={save}
						onRemoveSelection={noop}
						onClearSelection={noop}
						onMove={noop}
						onError={noop}
					/>
				</aside>
			</div>,
			options,
		);
	}

	it.for([
		{ selected: null, name: "forecast-grid-month-summary" },
		{ selected: "Groceries", name: "forecast-grid-category" },
	] as const)(
		"aligns the grid beside the $name Inspector",
		async ({ selected, name }) => {
			const { root } = await renderForecastGrid(selected);
			await expectNoZeroBasedControls();
			await capture(root, name);
		},
	);

	it("stacks the grid and Inspector at 390x844", async () => {
		await renderForecastGrid("Groceries", { viewport: "phone" });
		await expectNoZeroBasedControls();
		await capture(
			page.getByRole("region", { name: "Budget grid" }),
			"phone-forecast-grid",
		);
		await capture(
			page.getByRole("complementary"),
			"phone-forecast-grid-category",
		);
	});
});

describe("Forecast Mode Budget workspace", () => {
	async function renderLedger(options: RenderVisualOptions) {
		stubForecastBudgetApi({ today: VISUAL_DAY, initialLayout: "category" });
		const screen = await renderVisual(
			<BudgetView
				budgetId="budget"
				readOnly={false}
				mode="forecast"
				initialMonth={VISUAL_MONTH}
			/>,
			options,
		);
		await expect.element(page.getByText("Coffee Shops").first()).toBeVisible();
		await expectNoZeroBasedControls();
		return screen;
	}

	it.for(["light", "dark"] as const)(
		"shows the monthly ledger at 1280x800 in the %s theme",
		async (theme) => {
			const { root } = await renderLedger({ theme });
			await capture(root, `forecast-ledger-desktop-${theme}`);
		},
	);

	it("shows the first screen of the ledger at 390x844", async () => {
		const { root } = await renderLedger({
			viewport: "phone",
			wrapperClassName:
				"h-dvh overflow-hidden bg-background p-4 text-foreground",
		});
		await capture(root, "forecast-ledger-phone");
	});

	it("stacks every ledger row at 390 wide", async () => {
		// Taller than a phone, so every row is drawn without scrolling.
		const { root } = await renderLedger({
			viewport: { width: 390, height: 1600 },
		});
		await capture(root, "forecast-ledger-phone-all-rows");
	});
});
