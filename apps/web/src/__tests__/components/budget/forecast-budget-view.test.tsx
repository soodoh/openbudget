import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { TransactionDto } from "@/lib/contracts/ledger";
import {
	type ForecastHarnessOptions,
	renderForecastBudget,
} from "./forecast-budget-harness";

const commandRibbon = () =>
	page.getByRole("region", { name: "Forecast Command Ribbon" });
const ledger = () =>
	page.getByRole("region", { name: "Forecast Command Ledger" });
const allocationBar = () =>
	page.getByRole("region", { name: "Flex Allocation Bar" });
const yearlyCalendar = () =>
	page.getByRole("region", { name: "Yearly Budget Calendar" });
const button = (name: string) =>
	page.getByRole("button", { name, exact: true });
const focusedViewsGroup = () =>
	page.getByRole("group", { name: "Focused Views" });

const openRow = async (name: string) => {
	await ledger().getByRole("button", { name, exact: true }).click();
	return ledger().getByRole("region", { name: `${name} settings` });
};
const openYearly = async () => {
	await commandRibbon()
		.getByRole("button", { name: "Yearly", exact: true })
		.click();
	await expect.element(yearlyCalendar()).toBeVisible();
};
const stepMonth = (step: "Next month" | "Previous month") =>
	commandRibbon().getByRole("button", { name: step, exact: true }).click();
const expectMonth = (month: string) =>
	expect
		.element(commandRibbon().getByRole("button", { name: month }))
		.toBeVisible();
// An uncached month reloads the ledger and closes the open row accordion, so
// load April before opening one.
const renderMayWithAprilCached = async () => {
	await renderForecastBudget();
	await stepMonth("Previous month");
	await expectMonth("April 2026");
	await stepMonth("Next month");
	await expectMonth("May 2026");
};
const expectPlanned = (row: string, amount: string) =>
	expect
		.element(
			ledger().getByRole("button", {
				name: `Edit Planned for ${row}: ${amount}`,
			}),
		)
		.toBeVisible();

// Uncategorized money, an active Hidden Category, and one saved Focused View.
const activityOptions = {
	uncategorized: { "2026-05": { inflow: 15_000, outflow: 6_500 } },
	hiddenGiftActual: { "2026-05": 3_500 },
	focusedViews: [
		{ id: "view-housing", name: "Housing Only", categoryIds: ["cat-rent"] },
	],
} satisfies ForecastHarnessOptions;

// A Hidden Category in the Flex Bucket with suspended Planned and Rollover.
const hiddenFlexOptions = {
	hiddenGiftBucket: "flex",
	hiddenGiftPlanned: 20_000,
	hiddenGiftActual: { "2026-05": 3_500 },
	hiddenGiftRolloverStartMonth: "2026-04",
} satisfies ForecastHarnessOptions;

const baseTxn: Omit<
	TransactionDto & { onBudget: boolean },
	"id" | "date" | "payeeName"
> = {
	accountId: "acc-1",
	accountName: "Joint Checking",
	onBudget: true,
	amount: -4_000,
	payeeId: null,
	categoryId: null,
	categoryName: null,
	memo: null,
	originalStatement: null,
	cleared: true,
	reconciled: false,
	reviewStatus: "reviewed",
	reviewerId: null,
	reviewNote: null,
	isHidden: false,
	transferTransactionId: null,
	scheduledTransactionId: null,
	importId: null,
	entryKind: "normal",
	tags: [],
	splits: [],
};

const drilldownOptions = {
	currency: "EUR",
	hiddenGiftPlanned: 50_000,
	uncategorized: {
		"2026-05": { inflow: 0, outflow: 9_000 },
		"2026-06": { inflow: 0, outflow: 2_500 },
	},
	transactionPageSize: 1,
	transactions: [
		{
			...baseTxn,
			id: "txn-may-rent-newer",
			date: "2026-05-20",
			payeeName: "Landlord Newer Rent",
			categoryId: "cat-rent",
			categoryName: "Rent",
			amount: -200_000,
		},
		{
			...baseTxn,
			id: "txn-may-coffee",
			date: "2026-05-19",
			payeeName: "Blue Bottle Flex Coffee",
			categoryId: "cat-coffee",
			categoryName: "Coffee Shops",
			amount: -4_500,
		},
		{
			...baseTxn,
			id: "txn-may-1",
			date: "2026-05-15",
			payeeName: "Uncategorized Cafe Page 1",
			amount: -4_000,
		},
		{
			...baseTxn,
			id: "txn-may-tracking",
			accountId: "acc-tracking",
			accountName: "Vehicle Asset",
			onBudget: false,
			date: "2026-05-14",
			payeeName: "Tracking Valuation Entry",
			amount: -50_000,
		},
		{
			...baseTxn,
			id: "txn-may-opening",
			date: "2026-05-01",
			payeeName: "Starting Balance",
			entryKind: "opening",
			amount: 100_000,
		},
		{
			...baseTxn,
			id: "txn-may-adjustment",
			date: "2026-05-02",
			payeeName: "Reconciliation Balance Adjustment",
			entryKind: "adjustment",
			amount: -1_500,
		},
		{
			...baseTxn,
			id: "txn-may-2",
			date: "2026-05-10",
			payeeName: "Uncategorized Bookstore Page 2",
			amount: -5_000,
		},
		{
			...baseTxn,
			id: "txn-jun-1",
			date: "2026-06-04",
			payeeName: "June Mystery Charge",
			amount: -2_500,
		},
	],
} satisfies ForecastHarnessOptions;

beforeEach(async () => {
	await page.viewport(1440, 960);
	await userEvent.unhover(document.body);
});
afterEach(() => vi.restoreAllMocks());

describe("Forecast Mode Command Ledger & Yearly Budget Calendar", () => {
	it("renders Flex Layout by default with a live allocation bar and no zero-Planned badges on Flex sub-rows", async () => {
		await renderForecastBudget();

		await expect.element(commandRibbon()).toBeVisible();
		await expect.element(ledger()).toBeVisible();
		await expect
			.element(page.getByRole("region", { name: "Budget inspector" }))
			.not.toBeInTheDocument();

		await expect.element(commandRibbon()).toMatchTextContent("Expected Income");
		await expect.element(commandRibbon()).toMatchTextContent("$5,000.00");
		await expect.element(commandRibbon()).toMatchTextContent("Planned Goals");
		await expect.element(commandRibbon()).toMatchTextContent("Left to Budget");
		await expect.element(commandRibbon()).toMatchTextContent("$1,700.00");
		await expect.element(allocationBar()).toBeVisible();
		await expect
			.element(allocationBar())
			.toMatchTextContent("Fixed 40% ($0.00 left)");
		await expect
			.element(allocationBar())
			.toMatchTextContent("Flex 20% ($475.00 left)");

		// Flex sub-rows (Coffee Shops has $0 individual plan and $45 Actual) are covered by Flex Budget, so no zero-Planned badge renders
		await expect.element(ledger()).not.toMatchTextContent(/\$0(\.00)? Planned/);
	});

	it("shows the formula tooltip on a focused progress bar and a current-day pacing tick", async () => {
		await renderForecastBudget();

		// Non-rollover row progress bar is keyboard-focusable (tabIndex=0) and surfaces the formula breakdown tooltip on focus
		const rentProgressBar = ledger().getByRole("progressbar", {
			name: "Rent: Planned ($2,000.00) − Actual ($2,000.00) = Remaining ($0.00)",
		});
		await expect.element(rentProgressBar).toBeVisible();
		expect(rentProgressBar.element().tabIndex).toBe(0);
		rentProgressBar.element().focus();
		await expect
			.element(
				page.getByText(
					"Planned ($2,000.00) − Actual ($2,000.00) = Remaining ($0.00)",
				),
			)
			.toBeVisible();
		rentProgressBar.element().blur();

		// Current-day pacing tick renders on expense rows in the current month (May 18 of 31)
		const progressBar = ledger().getByRole("progressbar", {
			name: /Auto Insurance: Prior Rollover \(\+\$100\.00\) \+ Planned \(\$300\.00\) − Actual \(\$120\.00\) = Remaining \(\$280\.00\)/,
		});
		await expect.element(progressBar).toBeVisible();
		const tick = progressBar
			.element()
			.querySelector<HTMLElement>('[data-slot="pacing-tick"]');
		expect(tick).not.toBeNull();
		expect(Number.parseFloat(tick?.style.left ?? "0")).toBeCloseTo(
			(18 / 31) * 100,
			1,
		);
	});

	it("narrows visible expense rows with the bucket filter pills and resets cleanly", async () => {
		await renderForecastBudget();
		const flexBudget = ledger().getByRole("button", {
			name: "Flex Budget",
			exact: true,
		});

		await allocationBar()
			.getByRole("button", { name: /Fixed 40%/ })
			.click();
		await expect
			.element(ledger().getByRole("button", { name: "Rent", exact: true }))
			.toBeVisible();
		await expect.element(flexBudget).not.toBeInTheDocument();
		await allocationBar()
			.getByRole("button", { name: "All Buckets", exact: true })
			.click();
		await expect.element(flexBudget).toBeVisible();
	});

	it("updates allocation live on a Flex Budget edit and keeps it and individual plans across layout switches", async () => {
		await renderForecastBudget();

		// Edit Flex Budget from $1,000 to $1,500 (30% of $5,000) and verify live allocation update
		await ledger()
			.getByRole("button", { name: /Edit Planned for Flex Budget/ })
			.click();
		const flexInput = page.getByRole("textbox", {
			name: "Planned amount for Flex Budget",
		});
		await flexInput.fill("1200 + 300");
		await button("Save Planned").click();

		await expect.element(commandRibbon()).toMatchTextContent("$1,200.00");
		await expect
			.element(allocationBar())
			.toMatchTextContent("Flex 30% ($975.00 left)");

		// Lossless 1-click switch to Category Layout: Groceries preserved its $600.00 individual plan!
		await button("Category Layout").click();
		await expect.element(allocationBar()).not.toBeInTheDocument();
		await expectPlanned("Groceries", "$600.00");

		// Switch back to Flex Layout: $1,500.00 lump-sum Flex Budget is preserved!
		await button("Flex Layout").click();
		await expectPlanned("Flex Budget", "$1,500.00");
	});

	it("keeps zero height jump and locked placement side when toggling Apply to future months in the inline-math popover", async () => {
		const server = await renderForecastBudget();

		// Auto Insurance has custom overrides in Jul ($450) and Dec ($500)
		await ledger()
			.getByRole("button", {
				name: "Edit Planned for Auto Insurance: $300.00",
			})
			.click();

		const popup = document.querySelector<HTMLElement>(
			'[data-slot="popover-content"]',
		);
		if (!popup) throw new Error("Expected Planned popover to be mounted");
		const positioner = popup.parentElement;
		if (!positioner) throw new Error("Expected Popover positioner");

		const checkbox = page.getByRole("checkbox", {
			name: /Apply to future months/,
		});
		await expect.element(checkbox).not.toBeChecked();
		await expect
			.element(
				page.getByText("Overwrites 2 custom months (Jul, Dec)", {
					exact: true,
				}),
			)
			.toBeVisible();

		const beforeRect = popup.getBoundingClientRect();
		const beforeSide = positioner.getAttribute("data-side");

		await checkbox.click();
		await expect.element(checkbox).toBeChecked();

		const checkedRect = popup.getBoundingClientRect();
		const checkedSide = positioner.getAttribute("data-side");
		expect(Math.round(checkedRect.height)).toBe(Math.round(beforeRect.height));
		expect(Math.round(checkedRect.top)).toBe(Math.round(beforeRect.top));
		expect(checkedSide).toBe(beforeSide);

		await checkbox.click();
		await expect.element(checkbox).not.toBeChecked();
		const uncheckedRect = popup.getBoundingClientRect();
		expect(Math.round(uncheckedRect.height)).toBe(
			Math.round(beforeRect.height),
		);

		// Re-check and save with inline math expression
		await checkbox.click();
		await page
			.getByRole("textbox", { name: "Planned amount for Auto Insurance" })
			.fill("300 + 50");
		await button("Save Planned").click();

		expect(
			server.requests.find(
				(r) => r.path === "forecast/plans" && r.method === "PUT",
			)?.body,
		).toEqual({
			target: { kind: "category", categoryId: "cat-insurance" },
			month: "2026-05",
			amount: 35_000,
			applyToFuture: true,
		});
		await expect
			.element(
				ledger().getByRole("button", {
					name: "Edit Planned for Auto Insurance: $350.00",
				}),
			)
			.toBeVisible();
	});

	it("reassigns a Flex Bucket from the inline row accordion", async () => {
		await renderForecastBudget();

		// Expand Groceries (under Flex sub-rows) and reassign its Flex Bucket to Fixed
		const groceriesSettings = await openRow("Groceries");
		await expect.element(groceriesSettings).toBeVisible();
		await expect
			.element(groceriesSettings.getByText("Trader Joe's"))
			.toBeVisible();
		await groceriesSettings
			.getByRole("group", { name: "Flex Bucket for Groceries" })
			.getByRole("button", { name: "Fixed", exact: true })
			.click();

		// Groceries is now a planned Fixed row ($600), so Planned Expenses = $3,900 and Left to Budget = $1,100
		await expectPlanned("Groceries", "$600.00");
		await expect.element(commandRibbon()).toMatchTextContent("$1,100.00");
	});

	it("switches a group to By Group with rolled-up child actuals and back to By Category losslessly", async () => {
		await renderForecastBudget({ groceriesBucket: "fixed" });

		// Switch Everyday Spending to By Group and verify rolled-up child actuals
		const groceriesSettings = await openRow("Groceries");
		await groceriesSettings
			.getByRole("button", { name: "By Group", exact: true })
			.click();
		// Everyday Spending group's own flexBucket is "flex", so in Flex Layout it appears under Flex sub-rows
		await expect
			.element(
				ledger().getByRole("button", {
					name: "Everyday Spending",
					exact: true,
				}),
			)
			.toBeVisible();
		const groupSettings = await openRow("Everyday Spending");
		await expect
			.element(groupSettings)
			.toMatchTextContent(/Groceries:\s*\$480\.00/);
		await expect
			.element(groupSettings)
			.toMatchTextContent(/Coffee Shops:\s*\$45\.00/);
		// Switch back to By Category losslessly
		await groupSettings
			.getByRole("button", { name: "By Category", exact: true })
			.click();
		await expectPlanned("Groceries", "$600.00");
	});

	it("enables Rollover with a starting balance from the row accordion", async () => {
		await renderForecastBudget();

		const rentSettings = await openRow("Rent");
		await rentSettings
			.getByRole("textbox", { name: "Rollover starting balance for Rent" })
			.fill("75");
		await rentSettings
			.getByRole("button", { name: "Save Rollover", exact: true })
			.click();
		await expect
			.element(ledger().getByLabelText("Rent Rollover: +$75.00"))
			.toBeVisible();
	});

	it("preselects the opening row in Move Rollover and drops a cancelled draft", async () => {
		await renderForecastBudget({ rentRolloverStartBalance: 7_500 });

		// First open Move Rollover from the first rollover row (Rent), enter a draft, and cancel
		const rentSettings = await openRow("Rent");
		await rentSettings
			.getByRole("button", { name: "Move Rollover", exact: true })
			.click();
		const initialMoveDialog = page.getByRole("dialog", {
			name: /Move Rollover/,
		});
		await expect.element(initialMoveDialog).toBeVisible();
		await expect
			.element(initialMoveDialog.getByLabelText("From Rollover row"))
			.toHaveValue("category:cat-rent");
		await initialMoveDialog.getByLabelText("Move amount (USD)").fill("99");
		await initialMoveDialog
			.getByRole("button", { name: "Cancel", exact: true })
			.click();
		await expect.element(initialMoveDialog).not.toBeInTheDocument();

		// Reopen from Auto Insurance (non-first rollover row): From preselects Auto Insurance and the prior draft resets
		const autoSettings = await openRow("Auto Insurance");
		await expect
			.element(autoSettings.getByText("State Farm Insurance"))
			.toBeVisible();
		await autoSettings
			.getByRole("button", { name: "Move Rollover", exact: true })
			.click();
		const moveDialog = page.getByRole("dialog", { name: /Move Rollover/ });
		await expect.element(moveDialog).toBeVisible();
		await expect
			.element(moveDialog.getByLabelText("From Rollover row"))
			.toHaveValue("category:cat-insurance");
		await expect
			.element(moveDialog.getByLabelText("To Rollover row"))
			.toHaveValue("category:cat-rent");
		await expect
			.element(moveDialog.getByLabelText("Move amount (USD)"))
			.toHaveValue("");
	});

	it("moves Rollover between rows without altering Left to Budget", async () => {
		await renderForecastBudget({
			groceriesBucket: "fixed",
			rentRolloverStartBalance: 7_500,
		});
		await expect.element(commandRibbon()).toMatchTextContent("$1,100.00");

		// Move $50 Rollover from Auto Insurance to Rent
		const autoSettings = await openRow("Auto Insurance");
		await autoSettings
			.getByRole("button", { name: "Move Rollover", exact: true })
			.click();
		const moveDialog = page.getByRole("dialog", { name: /Move Rollover/ });
		await moveDialog.getByLabelText("Move amount (USD)").fill("50");
		await moveDialog
			.getByRole("button", { name: "Confirm Move Rollover", exact: true })
			.click();

		// Auto Insurance Remaining drops from $280 to $230 with truthful Move Rollover formula and adjusted progress capacity ($120 / $350 = 34%); Left to Budget remains $1,100.00
		const movedAutoBar = ledger().getByRole("progressbar", {
			name: "Auto Insurance: Prior Rollover (+$100.00) + Planned ($300.00) + Move Rollover (-$50.00) − Actual ($120.00) = Remaining ($230.00)",
		});
		await expect.element(movedAutoBar).toBeVisible();
		expect(movedAutoBar.element().getAttribute("aria-valuenow")).toBe("34");
		await expect
			.element(
				ledger().getByRole("progressbar", {
					name: "Rent: Prior Rollover (+$75.00) + Planned ($2,000.00) + Move Rollover (+$50.00) − Actual ($2,000.00) = Remaining ($125.00)",
				}),
			)
			.toBeVisible();
		await expect.element(commandRibbon()).toMatchTextContent("$1,100.00");
	});

	it("resets a row's prior Rollover carry to $0", async () => {
		await renderForecastBudget();

		const autoSettings = await openRow("Auto Insurance");
		await autoSettings
			.getByRole("button", { name: "Reset Rollover", exact: true })
			.click();
		await expect
			.element(ledger().getByLabelText("Auto Insurance Rollover: $0.00"))
			.toBeVisible();
	});

	it("previews Quick-Fill row deltas before applying them", async () => {
		await renderForecastBudget({ groceriesBucket: "fixed" });

		await commandRibbon()
			.getByRole("button", { name: "Quick-Fill", exact: true })
			.click();
		await page
			.getByRole("button", { name: "Last month's Actual", exact: true })
			.click();
		await expect
			.element(page.getByText("Confirm Quick-Fill (Last month's Actual)"))
			.toBeVisible();
		const previewPopup = document.querySelector<HTMLElement>(
			'[data-slot="popover-content"]',
		);
		expect(previewPopup?.textContent).toContain(
			"Auto Insurance$300.00 → $250.00",
		);
		expect(previewPopup?.textContent).toContain("Groceries$600.00 → $580.00");
		expect(previewPopup?.textContent).toContain(
			"Flex Budget$1,000.00 → $120.00",
		);
		await page
			.getByRole("button", { name: "Apply Quick-Fill", exact: true })
			.click();
		await expectPlanned("Auto Insurance", "$250.00");
		await expectPlanned("Groceries", "$580.00");
		await expectPlanned("Flex Budget", "$120.00");
	});

	it("renders the Yearly Budget Calendar below the Command Ribbon with an expandable Left to Budget header", async () => {
		await renderForecastBudget();
		await openYearly();

		// Scroll wrapper isolates sticky table header/corner z-indices below the sticky Command Ribbon
		const calendarScrollWrapper =
			yearlyCalendar().element().querySelector("table")?.parentElement ?? null;
		expect(calendarScrollWrapper).not.toBeNull();
		expect(
			calendarScrollWrapper &&
				getComputedStyle(calendarScrollWrapper).isolation,
		).toBe("isolate");

		// Sticky Left to Budget summary header row & expandable summary rows
		await expect
			.element(yearlyCalendar().getByRole("button", { name: "Left to Budget" }))
			.toBeVisible();
		await yearlyCalendar()
			.getByRole("button", { name: "Left to Budget" })
			.click();
		await expect
			.element(yearlyCalendar().getByText("Expected Income", { exact: true }))
			.toBeVisible();
	});

	it("drills into past Actuals and surfaces Past Variance in the Yearly Budget Calendar", async () => {
		await renderForecastBudget();
		await openYearly();

		// Past month (Apr 2026) shows Actual ($250.00 for Auto Insurance) and drills into transactions
		const aprAutoBtn = yearlyCalendar().getByRole("button", {
			name: "View Auto Insurance transactions for Apr 2026: $250.00",
		});
		await expect.element(aprAutoBtn).toBeVisible();
		await aprAutoBtn.click();
		await expect
			.element(page.getByText("Auto Insurance · Apr 2026 Transactions"))
			.toBeVisible();
		await expect.element(page.getByText("State Farm Insurance")).toBeVisible();
		await userEvent.keyboard("{Escape}");

		// Past Variance toggle surfaces +$50.00 variance on Apr 2026 Auto Insurance ($300 plan vs $250 actual)
		await yearlyCalendar()
			.getByRole("button", { name: "Past Variance", exact: true })
			.click();
		await expect.element(aprAutoBtn).toMatchTextContent("+$50.00");
	});

	it("toggles the Annual Total between Projected Actual and Full-Year Planned", async () => {
		await renderForecastBudget();
		await openYearly();

		// Annual Total toggle switches between Projected Actual and Full-Year Planned
		// Auto Insurance: Jan=$0 act, Feb=$0 act, Mar=$100 act, Apr=$250 act (past sum=$350);
		// May..Dec Planned: 6 * $300 + Jul $450 + Dec $500 = $2,750 -> Projected Actual = $3,100.00
		// Full-Year Planned: 10 * $300 + $450 + $500 = $3,950.00
		await expect.element(yearlyCalendar()).toMatchTextContent("$3,100.00");
		await yearlyCalendar()
			.getByRole("button", { name: "Annual Total: Projected Actual" })
			.click();
		await expect
			.element(
				yearlyCalendar().getByRole("button", {
					name: "Annual Total: Full-Year Planned",
				}),
			)
			.toBeVisible();
		await expect.element(yearlyCalendar()).toMatchTextContent("$3,950.00");
	});

	it("edits a future month inline in the Yearly Budget Calendar", async () => {
		await renderForecastBudget();
		await openYearly();
		await yearlyCalendar()
			.getByRole("button", { name: "Annual Total: Projected Actual" })
			.click();

		// Inline future-month edit (Jun 2026 Auto Insurance from $300 to $400) updates cell and Full-Year Planned ($4,050.00)
		await yearlyCalendar()
			.getByRole("button", {
				name: "Edit Planned for Auto Insurance (Jun 2026): $300.00",
			})
			.click();
		await page
			.getByRole("textbox", { name: "Planned amount for Auto Insurance" })
			.fill("400");
		await button("Save Planned").click();
		await expect
			.element(
				yearlyCalendar().getByRole("button", {
					name: "Edit Planned for Auto Insurance (Jun 2026): $400.00",
				}),
			)
			.toBeVisible();
		await expect.element(yearlyCalendar()).toMatchTextContent("$4,050.00");
	});

	it("keeps the Flex Budget row visible when searching a Flex-bucket category in the Yearly Budget Calendar", async () => {
		await renderForecastBudget();
		await openYearly();

		await commandRibbon()
			.getByRole("searchbox", { name: "Search categories" })
			.fill("Groceries");
		await expect
			.element(yearlyCalendar().getByText("Flex Budget", { exact: true }))
			.toBeVisible();
		await expect
			.element(yearlyCalendar().getByText("Rent", { exact: true }))
			.not.toBeInTheDocument();
	});

	it("does not offer the Target editor to a Forecast Mode Editor", async () => {
		await renderForecastBudget();

		await ledger()
			.getByRole("button", { name: "Groceries", exact: true })
			.click();
		await expect
			.element(page.getByRole("region", { name: "Groceries settings" }))
			.toBeVisible();
		await expect
			.element(page.getByRole("region", { name: "Budget inspector" }))
			.not.toBeInTheDocument();
		await expect
			.element(page.getByRole("combobox", { name: "Target cadence" }))
			.not.toBeInTheDocument();
		await expect.element(button("Create Target")).not.toBeInTheDocument();
	});

	it("renders Forecast Focused Views without Zero-Based Target views or Inspector", async () => {
		await renderForecastBudget();

		await expect
			.element(focusedViewsGroup().getByRole("button", { name: "Snoozed" }))
			.not.toBeInTheDocument();
		await expect
			.element(focusedViewsGroup().getByRole("button", { name: "Overfunded" }))
			.not.toBeInTheDocument();
		await focusedViewsGroup()
			.getByRole("button", { name: "Under Budget", exact: true })
			.click();
		await expect
			.element(page.getByRole("region", { name: "Budget inspector" }))
			.not.toBeInTheDocument();
	});

	it("surfaces Uncategorized activity and zero-planned active rows", async () => {
		await renderForecastBudget({
			...activityOptions,
			initialLayout: "category",
		});

		// Uncategorized banner
		const uncatBanner = ledger().getByRole("region", {
			name: "Uncategorized activity",
		});
		await expect.element(uncatBanner).toBeVisible();
		await expect.element(uncatBanner).toMatchTextContent("Outflows $65.00");
		await expect.element(uncatBanner).toMatchTextContent("Inflows $150.00");

		// Zero-planned active row (Coffee Shops: $0.00 planned, $45.00 actual)
		await expectPlanned("Coffee Shops", "$0.00");
		await expect.element(ledger()).toMatchTextContent("$0.00 Planned");
	});

	it("lists active Hidden Categories in a collapsible footer", async () => {
		await renderForecastBudget({
			...activityOptions,
			initialLayout: "category",
		});

		const hiddenRegion = ledger().getByRole("region", {
			name: "Hidden Categories",
		});
		await expect.element(hiddenRegion).toBeVisible();
		await hiddenRegion
			.getByRole("button", { name: /Hidden Categories \(1 active/ })
			.click();
		await expect.element(hiddenRegion).toMatchTextContent("Hidden Gifts");
		await expect.element(hiddenRegion).toMatchTextContent("$35.00");
	});

	it("narrows rows and Hidden Categories with Focused Views", async () => {
		await renderForecastBudget({
			...activityOptions,
			initialLayout: "category",
		});

		// Focused Views: Overspent (Coffee Shops + Hidden Gifts at -$35.00), Under Budget (Auto Insurance + Groceries; excludes overspent Hidden Gifts), and saved view (Housing Only excludes unrelated Hidden Gifts)
		await focusedViewsGroup()
			.getByRole("button", { name: "Overspent", exact: true })
			.click();
		await expect
			.element(
				ledger().getByRole("button", { name: "Coffee Shops", exact: true }),
			)
			.toBeVisible();
		await expect
			.element(ledger().getByRole("button", { name: "Rent", exact: true }))
			.not.toBeInTheDocument();
		await expect
			.element(ledger().getByRole("region", { name: "Hidden Categories" }))
			.toBeVisible();

		await focusedViewsGroup()
			.getByRole("button", { name: "Under Budget", exact: true })
			.click();
		await expect
			.element(
				ledger().getByRole("button", { name: "Auto Insurance", exact: true }),
			)
			.toBeVisible();
		await expect
			.element(
				ledger().getByRole("button", { name: "Coffee Shops", exact: true }),
			)
			.not.toBeInTheDocument();
		await expect
			.element(ledger().getByRole("region", { name: "Hidden Categories" }))
			.not.toBeInTheDocument();

		await focusedViewsGroup()
			.getByRole("button", { name: "Housing Only", exact: true })
			.click();
		await expect
			.element(ledger().getByRole("button", { name: "Rent", exact: true }))
			.toBeVisible();
		await expect
			.element(ledger().getByRole("button", { name: "Groceries", exact: true }))
			.not.toBeInTheDocument();
		await expect
			.element(ledger().getByRole("region", { name: "Hidden Categories" }))
			.not.toBeInTheDocument();

		await focusedViewsGroup()
			.getByRole("button", { name: "All", exact: true })
			.click();
		await expect
			.element(ledger().getByRole("region", { name: "Hidden Categories" }))
			.toBeVisible();
	});

	it("discards an open Planned draft and masks every figure under Hide Amounts", async () => {
		await renderForecastBudget(activityOptions);
		const uncatBanner = ledger().getByRole("region", {
			name: "Uncategorized activity",
		});

		// Expand the Hidden Categories footer so its figures are covered by the masking checks
		const hiddenRegion = ledger().getByRole("region", {
			name: "Hidden Categories",
		});
		await hiddenRegion
			.getByRole("button", { name: /Hidden Categories \(1 active/ })
			.click();
		await expect.element(hiddenRegion).toMatchTextContent("Hidden Gifts");

		// Open a Planned draft, then toggle Hide Amounts -> discards draft, locks edits, and masks every figure uniformly
		await ledger()
			.getByRole("button", { name: "Edit Planned for Rent: $2,000.00" })
			.click();
		const rentInput = page.getByRole("textbox", {
			name: "Planned amount for Rent",
		});
		await rentInput.fill("9999");

		await button("Hide Amounts").click();
		await expect.element(rentInput).not.toBeInTheDocument();
		await expect.element(commandRibbon()).toMatchTextContent("••••••");
		await expect.element(commandRibbon()).not.toMatchTextContent(/\$\d/);
		await expect
			.element(allocationBar())
			.toMatchTextContent("Fixed (•••••• left)");
		await expect.element(allocationBar()).not.toMatchTextContent(/\$\d/);
		await expect.element(ledger()).toMatchTextContent("••••••");
		await expect.element(ledger()).not.toMatchTextContent(/\$\d/);
		// Masked Uncategorized banner collapses to one mask: no Outflows/Inflows direction
		await expect.element(uncatBanner).toMatchTextContent("••••••");
		await expect.element(uncatBanner).not.toMatchTextContent("Outflows");
		await expect.element(uncatBanner).not.toMatchTextContent("Inflows");
		await expect
			.element(
				ledger().getByRole("button", { name: "Edit Planned for Rent: ••••••" }),
			)
			.toBeDisabled();
		await expect
			.element(
				ledger().getByRole("progressbar", {
					name: /Auto Insurance: Prior Rollover \(••••••\) \+ Planned \(••••••\) \+ Move Rollover \(••••••\) − Actual \(••••••\) = Remaining \(••••••\)/,
				}),
			)
			.toBeVisible();
	});

	it("disables Rollover controls in row accordions under Hide Amounts", async () => {
		await renderForecastBudget();

		// Under Hide Amounts (readOnly=false), all Rollover mutation controls in row accordions are disabled so masked startBalance cannot be overwritten
		await button("Hide Amounts").click();
		const maskedAutoSettings = await openRow("Auto Insurance");
		await expect
			.element(
				maskedAutoSettings.getByRole("button", {
					name: "Toggle Rollover for Auto Insurance",
				}),
			)
			.toBeDisabled();
		await expect
			.element(
				maskedAutoSettings.getByRole("textbox", {
					name: "Rollover start month for Auto Insurance",
				}),
			)
			.toBeDisabled();
		await expect
			.element(
				maskedAutoSettings.getByRole("button", {
					name: "Save Rollover",
					exact: true,
				}),
			)
			.toBeDisabled();
		await expect
			.element(
				maskedAutoSettings.getByRole("button", {
					name: "Reset Rollover",
					exact: true,
				}),
			)
			.toBeDisabled();
	});

	it("disables Move Rollover for a Viewer once two Rollover rows are active", async () => {
		const server = await renderForecastBudget();
		const moveRollover = commandRibbon().getByRole("button", {
			name: "Move Rollover",
			exact: true,
		});

		// Enable Rollover on Rent as Editor first so 2 active Rollover rows exist when reloading as Viewer (proving readOnly disables Move Rollover)
		const rentSettings = await openRow("Rent");
		await rentSettings
			.getByRole("button", { name: "Save Rollover", exact: true })
			.click();
		await expect.element(moveRollover).toBeEnabled();

		await server.reload({ readOnly: true });
		await expect.element(moveRollover).toBeDisabled();
	});

	it("locks layout switching, Planned cells, Quick-Fill and Focused View management for a Viewer", async () => {
		await renderForecastBudget({ ...activityOptions, readOnly: true });

		await expect.element(button("Category Layout")).toBeDisabled();
		await expect.element(button("Quick-Fill")).toBeDisabled();
		await expect
			.element(page.getByRole("button", { name: "New View" }))
			.not.toBeInTheDocument();
		await expect
			.element(
				ledger().getByRole("button", {
					name: "Edit Planned for Rent: $2,000.00",
				}),
			)
			.toBeDisabled();
	});

	it("disables every accordion control on an active-Rollover row for a Viewer", async () => {
		await renderForecastBudget({
			readOnly: true,
			rentRolloverStartBalance: 0,
		});

		// Active-Rollover row (Auto Insurance) under Viewer RBAC (with amounts unmasked): Quick-Fill Row, Save/Move/Reset Rollover, and Rollover inputs are all disabled
		const viewerAutoSettings = await openRow("Auto Insurance");
		await expect
			.element(
				viewerAutoSettings
					.getByRole("group", { name: "Flex Bucket for Auto Insurance" })
					.getByRole("button", { name: "Flex", exact: true }),
			)
			.toBeDisabled();
		await expect
			.element(
				viewerAutoSettings.getByRole("button", {
					name: "By Group",
					exact: true,
				}),
			)
			.toBeDisabled();
		await expect
			.element(
				viewerAutoSettings.getByRole("button", {
					name: "Quick-Fill Row",
					exact: true,
				}),
			)
			.toBeDisabled();
		await expect
			.element(
				viewerAutoSettings.getByRole("button", {
					name: "Toggle Rollover for Auto Insurance",
				}),
			)
			.toBeDisabled();
		await expect
			.element(
				viewerAutoSettings.getByRole("textbox", {
					name: "Rollover start month for Auto Insurance",
				}),
			)
			.toBeDisabled();
		await expect
			.element(
				viewerAutoSettings.getByRole("textbox", {
					name: "Rollover starting balance for Auto Insurance",
				}),
			)
			.toBeDisabled();
		await expect
			.element(
				viewerAutoSettings.getByRole("button", {
					name: "Save Rollover",
					exact: true,
				}),
			)
			.toBeDisabled();
		await expect
			.element(
				viewerAutoSettings.getByRole("button", {
					name: "Move Rollover",
					exact: true,
				}),
			)
			.toBeDisabled();
		await expect
			.element(
				viewerAutoSettings.getByRole("button", {
					name: "Reset Rollover",
					exact: true,
				}),
			)
			.toBeDisabled();
		await expect
			.element(
				viewerAutoSettings.getByRole("textbox", {
					name: "Custom Reset Rollover balance for Auto Insurance",
				}),
			)
			.toBeDisabled();
	});

	it("disables current and future Planned cells in the Yearly Budget Calendar for a Viewer", async () => {
		await renderForecastBudget({ readOnly: true });
		await openYearly();

		await expect
			.element(
				yearlyCalendar().getByRole("button", {
					name: "Edit Planned for Rent (May 2026): $2,000.00",
				}),
			)
			.toBeDisabled();
		await expect
			.element(
				yearlyCalendar().getByRole("button", {
					name: "Edit Planned for Auto Insurance (Jun 2026): $300.00",
				}),
			)
			.toBeDisabled();
	});

	it("disables Switch to By Group in Category Layout for a Viewer", async () => {
		await renderForecastBudget({ initialLayout: "category", readOnly: true });

		await expect.element(button("Flex Layout")).toBeDisabled();
		await expect
			.element(
				ledger().getByRole("button", {
					name: "Switch Bills & Housing to By Group",
				}),
			)
			.toBeDisabled();
	});

	it("keeps the stacked monthly ledger interactive with labelled Hidden Categories on a 390px viewport", async () => {
		await renderForecastBudget({
			...activityOptions,
			initialLayout: "category",
			readOnly: true,
		});

		await page.viewport(390, 844);
		await expect.element(commandRibbon()).toBeVisible();
		await expect.element(ledger()).toBeVisible();
		const mobileHiddenRegion = ledger().getByRole("region", {
			name: "Hidden Categories",
		});
		await mobileHiddenRegion
			.getByRole("button", { name: /Hidden Categories \(1 active/ })
			.click();
		await expect
			.element(mobileHiddenRegion.getByText("Planned", { exact: true }))
			.toBeVisible();
		await expect
			.element(mobileHiddenRegion.getByText("Actual", { exact: true }))
			.toBeVisible();
		await expect
			.element(mobileHiddenRegion.getByText("Remaining", { exact: true }))
			.toBeVisible();
	});

	it("includes hidden Planned expenses in Flex Allocation and formats non-USD zero-Planned badges", async () => {
		await renderForecastBudget(drilldownOptions);

		// Expected Income = €5,000; Auto Insurance (€300, Remaining €280 w/ +€100 carry) + Hidden Gifts (€500) = €800 Non-Monthly (16%, €780 left), Left to Budget = €1,200 (24%)
		await expect
			.element(allocationBar())
			.toMatchTextContent("Non-Monthly 16% (€780.00 left)");
		// No zero-Planned badge on Flex sub-rows in Flex Layout
		await expect.element(ledger()).not.toMatchTextContent("€0.00 Planned");

		// Switch to Category Layout on May 2026 to verify non-USD zero-Planned badge formatting (€0.00 Planned)
		await button("Category Layout").click();
		await expect.element(ledger()).toMatchTextContent("€0.00 Planned");
	});

	it("filters the multi-category Flex Budget drill-down on the server", async () => {
		const server = await renderForecastBudget(drilldownOptions);

		// Multi-category drill-down (Flex Budget covers cat-groceries + cat-coffee) filters on the server so newer Rent row doesn't blank page 1
		const flexSettings = await openRow("Flex Budget");
		await expect
			.element(flexSettings.getByText("Blue Bottle Flex Coffee"))
			.toBeVisible();
		await expect
			.element(flexSettings.getByText("Landlord Newer Rent"))
			.not.toBeInTheDocument();
		const flexTxnReq = server.requests.find(
			(r) => r.path === "transactions" && r.search.includes("categoryIds="),
		);
		expect(flexTxnReq?.search).toContain("categoryIds=cat-coffee");
		expect(flexTxnReq?.search).toContain("categoryIds=cat-groceries");
	});

	it("paginates the server-filtered Uncategorized drill-down and resets its cursor on a month switch", async () => {
		const server = await renderForecastBudget(drilldownOptions);

		// Warm June 2026 in the query cache so switching May -> June keeps ForecastTransactionDrilldown mounted
		await stepMonth("Next month");
		await expectMonth("June 2026");
		await stepMonth("Previous month");
		await expectMonth("May 2026");

		// Uncategorized drill-down sends uncategorized=true&onBudget=true&entryKind=normal and paginates past newer categorized rows cleanly
		const uncatBanner = ledger().getByRole("region", {
			name: "Uncategorized activity",
		});
		await uncatBanner
			.getByRole("button", { name: "View Uncategorized", exact: true })
			.click();
		await expect
			.element(uncatBanner.getByText("Uncategorized Cafe Page 1"))
			.toBeVisible();
		await expect
			.element(uncatBanner.getByText("Landlord Newer Rent"))
			.not.toBeInTheDocument();
		await expect
			.element(uncatBanner.getByText("Tracking Valuation Entry"))
			.not.toBeInTheDocument();
		await expect
			.element(uncatBanner.getByText("Starting Balance"))
			.not.toBeInTheDocument();
		await expect
			.element(uncatBanner.getByText("Reconciliation Balance Adjustment"))
			.not.toBeInTheDocument();

		const mayUncatReq = server.requests.find(
			(r) =>
				r.path === "transactions" &&
				r.search.includes("2026-05-01") &&
				r.search.includes("uncategorized=true"),
		);
		expect(mayUncatReq?.search).toContain("onBudget=true");
		expect(mayUncatReq?.search).toContain("entryKind=normal");

		// Advance to page 2, then switch to cached June while mounted -> Hide Uncategorized stays open and cursor resets to page 1
		await uncatBanner
			.getByRole("button", { name: "Next", exact: true })
			.click();
		await expect
			.element(uncatBanner.getByText("Uncategorized Bookstore Page 2"))
			.toBeVisible();

		await stepMonth("Next month");
		await expect
			.element(
				uncatBanner.getByRole("button", {
					name: "Hide Uncategorized",
					exact: true,
				}),
			)
			.toBeVisible();
		await expect
			.element(uncatBanner.getByText("June Mystery Charge"))
			.toBeVisible();
		await expect
			.element(uncatBanner.getByRole("button", { name: "Previous" }))
			.not.toBeInTheDocument();
		const juneTxnReqs = server.requests.filter(
			(r) => r.path === "transactions" && r.search.includes("2026-06-01"),
		);
		expect(juneTxnReqs.length).toBe(1);
		expect(juneTxnReqs[0]?.search).not.toContain("cursor=");
	});

	it("shows Rollover as off in a month before its start month", async () => {
		// Auto Insurance starts Rollover in Apr 2026
		await renderForecastBudget({ initialMonth: "2026-03" });
		await expectMonth("March 2026");

		const autoSettings = await openRow("Auto Insurance");
		await expect
			.element(
				autoSettings.getByRole("button", {
					name: "Toggle Rollover for Auto Insurance",
				}),
			)
			.toHaveTextContent("Rollover Off");
		await expect
			.element(autoSettings.getByText("Inactive in Mar 2026 · Starts Apr 2026"))
			.toBeVisible();
	});

	it("locks the closed historical Rollover span after turning Rollover off", async () => {
		await renderMayWithAprilCached();

		// Disable Rollover from May 2026 onward
		const autoSettings = await openRow("Auto Insurance");
		const toggle = autoSettings.getByRole("button", {
			name: "Toggle Rollover for Auto Insurance",
		});
		await toggle.click();
		await expect.element(toggle).toHaveTextContent("Rollover Off");
		await expect
			.element(autoSettings.getByText("Off since May 2026"))
			.toBeVisible();

		// Step back to Apr 2026 (closed historical span before disabledFromMonth): toggle shows "Rollover On" and is disabled so it cannot 422, while Reset Rollover stays active
		await stepMonth("Previous month");
		await expectMonth("April 2026");
		await expect.element(toggle).toHaveTextContent("Rollover On");
		await expect.element(toggle).toBeDisabled();
		await expect
			.element(autoSettings.getByText("Active in Apr 2026 · Off from May 2026"))
			.toBeVisible();
		await expect
			.element(
				autoSettings.getByRole("button", {
					name: "Reset Rollover",
					exact: true,
				}),
			)
			.toBeVisible();

		// Closed historical span: Start month, Starting balance and Save Rollover are disabled too, so Save cannot re-open Rollover and erase "Off since May" or later periods
		await expect
			.element(
				autoSettings.getByRole("textbox", {
					name: "Rollover start month for Auto Insurance",
				}),
			)
			.toBeDisabled();
		await expect
			.element(
				autoSettings.getByRole("textbox", {
					name: "Rollover starting balance for Auto Insurance",
				}),
			)
			.toBeDisabled();
		await expect
			.element(
				autoSettings.getByRole("button", {
					name: "Save Rollover",
					exact: true,
				}),
			)
			.toBeDisabled();
	});

	it("keeps the closed historical Rollover span locked after re-enabling from a later month", async () => {
		await renderMayWithAprilCached();

		// Turn Rollover off from May 2026, then re-enable it starting Jun 2026 (preserving Apr 2026 as a closed earlierPeriod)
		const autoSettings = await openRow("Auto Insurance");
		const toggle = autoSettings.getByRole("button", {
			name: "Toggle Rollover for Auto Insurance",
		});
		await toggle.click();
		await expect
			.element(autoSettings.getByText("Off since May 2026"))
			.toBeVisible();
		await autoSettings
			.getByRole("textbox", {
				name: "Rollover start month for Auto Insurance",
			})
			.fill("2026-06");
		await autoSettings
			.getByRole("button", { name: "Save Rollover", exact: true })
			.click();

		// Apr 2026 toggle remains disabled so it cannot wipe the Jun 2026 active period
		await stepMonth("Previous month");
		await expectMonth("April 2026");
		await expect
			.element(autoSettings.getByText("Active in Apr 2026 · Off from May 2026"))
			.toBeVisible();
		await expect.element(toggle).toBeDisabled();
	});

	it("surfaces a hidden active Flex-bucket category without double-counting its Planned or Rollover", async () => {
		await renderForecastBudget(hiddenFlexOptions);

		// Hidden Flex-bucket category ($200 suspended Planned, $35 Actual, suspended Rollover):
		// 1) Flex Allocation Bar uses only Flex Budget Planned ($1,000 = 20% of $5,000), Remaining = $1,000 − ($480 + $45 + $35) = $440.00
		await expect
			.element(allocationBar())
			.toMatchTextContent("Flex 20% ($440.00 left)");
		// 2) Suspended Flex-bucket Rollover is not counted in activeRolloverRows (only Auto Insurance is active, so Move Rollover stays disabled)
		await expect
			.element(
				commandRibbon().getByRole("button", {
					name: "Move Rollover",
					exact: true,
				}),
			)
			.toBeDisabled();
		// 3) Hidden Gifts appears in the collapsible Hidden Categories footer with "In Flex" Planned/Remaining and $35.00 Actual
		const hiddenRegion = ledger().getByRole("region", {
			name: "Hidden Categories",
		});
		await expect.element(hiddenRegion).toBeVisible();
		await hiddenRegion
			.getByRole("button", { name: /Hidden Categories \(1 active/ })
			.click();
		await expect.element(hiddenRegion).toMatchTextContent("Hidden Gifts");
		await expect.element(hiddenRegion).toMatchTextContent("In Flex");
		await expect.element(hiddenRegion).toMatchTextContent("$35.00");
	});

	it("renders Income Remaining unsigned", async () => {
		await renderForecastBudget(hiddenFlexOptions);

		// Income row Remaining renders unsigned formatAmount ($7,000 Planned − $5,000 Actual = $2,000.00, not +$2,000.00), matching Income section header
		await ledger()
			.getByRole("button", { name: "Edit Planned for Salary: $5,000.00" })
			.click();
		await page
			.getByRole("textbox", { name: "Planned amount for Salary" })
			.fill("7000");
		await button("Save Planned").click();
		await expectPlanned("Salary", "$7,000.00");
		await expect.element(ledger()).toMatchTextContent("$2,000.00");
		await expect.element(ledger()).not.toMatchTextContent("+$2,000.00");
	});

	it("hides the Flex-bucket Hidden Categories footer under the Fixed bucket filter", async () => {
		await renderForecastBudget(hiddenFlexOptions);
		const hiddenRegion = ledger().getByRole("region", {
			name: "Hidden Categories",
		});

		await allocationBar()
			.getByRole("button", { name: /Fixed 40%/ })
			.click();
		await expect.element(hiddenRegion).not.toBeInTheDocument();
		await allocationBar()
			.getByRole("button", { name: "All Buckets", exact: true })
			.click();
		await expect.element(hiddenRegion).toBeVisible();
	});

	it("keeps the Command Ribbon mounted with annual KPIs when switching Monthly to Yearly", async () => {
		const server = await renderForecastBudget(hiddenFlexOptions);
		await expect.element(allocationBar()).toBeVisible();

		// Switching Monthly -> Yearly keeps the exact Command Ribbon DOM node mounted with zero unkeyed /forecast/structure refetch, and shows 2026 annual KPI totals
		const ribbonElementBefore = commandRibbon().element();
		const structureReqCountBefore = server.requests.filter(
			(r) => r.path === "forecast/structure",
		).length;

		await openYearly();
		expect(commandRibbon().element()).toBe(ribbonElementBefore);
		expect(
			server.requests.filter((r) => r.path === "forecast/structure").length,
		).toBe(structureReqCountBefore);
		// 2026 Annual KPIs: Expected Income = 12 * $5,000 = $60,000.00; Left to Budget = $60,000 − $39,950 = $20,050.00
		await expect.element(commandRibbon()).toMatchTextContent("$60,000.00");
		await expect.element(commandRibbon()).toMatchTextContent("$20,050.00");
		await expect
			.element(commandRibbon())
			.toMatchTextContent("2026 Expected − Planned");
	});

	it("never shows single-month totals while an uncached year loads", async () => {
		const gate2027 = Promise.withResolvers<void>();
		await renderForecastBudget({
			...hiddenFlexOptions,
			onBeforeCalendarResponse: async (year) => {
				if (year === 2027) {
					await gate2027.promise;
				}
			},
		});
		await openYearly();
		await expect.element(commandRibbon()).toMatchTextContent("$20,050.00");

		// Switching to uncached 2027 never falls back to May 2026's $1,700.00 single-month totals while loading
		await commandRibbon()
			.getByRole("button", { name: "Next year", exact: true })
			.click();
		await expect
			.element(commandRibbon())
			.toMatchTextContent("2027 Expected − Planned");
		await expect.element(commandRibbon()).not.toMatchTextContent("$1,700.00");
		await expect.element(commandRibbon()).not.toMatchTextContent("$20,050.00");
		gate2027.resolve();
		await expect.element(yearlyCalendar()).toBeVisible();
		await commandRibbon()
			.getByRole("button", { name: "Previous year", exact: true })
			.click();
		await expect.element(commandRibbon()).toMatchTextContent("$20,050.00");
	});

	it("masks Past Variance uniformly under Hide Amounts", async () => {
		await renderForecastBudget(hiddenFlexOptions);
		await openYearly();

		// Hide Amounts on Past Variance: hides non-zero variance sub-lines so Apr Rent ($0 variance) and Apr Auto Insurance (+$50 variance) render uniformly
		await yearlyCalendar()
			.getByRole("button", { name: "Past Variance", exact: true })
			.click();
		const aprRentUnmasked = yearlyCalendar().getByRole("button", {
			name: "View Rent transactions for Apr 2026: $2,000.00",
		});
		const aprAutoUnmasked = yearlyCalendar().getByRole("button", {
			name: "View Auto Insurance transactions for Apr 2026: $250.00",
		});
		await expect.element(aprRentUnmasked).toBeVisible();
		expect(aprRentUnmasked.element().querySelectorAll("span").length).toBe(1);
		expect(aprAutoUnmasked.element().querySelectorAll("span").length).toBe(2);

		await button("Hide Amounts").click();
		const aprRentMasked = yearlyCalendar().getByRole("button", {
			name: "View Rent transactions for Apr 2026: ••••••",
		});
		const aprAutoMasked = yearlyCalendar().getByRole("button", {
			name: "View Auto Insurance transactions for Apr 2026: ••••••",
		});
		expect(aprRentMasked.element().querySelectorAll("span").length).toBe(1);
		expect(aprAutoMasked.element().querySelectorAll("span").length).toBe(1);
	});

	it("filters the Yearly Calendar's Hidden Categories by search after switching to Category Layout", async () => {
		await renderForecastBudget(hiddenFlexOptions);
		await openYearly();
		const hiddenToggle = yearlyCalendar().getByRole("button", {
			name: "Hidden Categories (1 active in 2026)",
		});

		// Switch to Category Layout so Hidden Gifts is in calendar.hiddenActiveCategories
		await button("Category Layout").click();
		await expect.element(hiddenToggle).toBeVisible();
		const yearlySearch = commandRibbon().getByRole("searchbox", {
			name: "Search categories",
		});
		await yearlySearch.fill("Rent");
		await expect.element(hiddenToggle).not.toBeInTheDocument();
		await yearlySearch.fill("");
		await expect.element(hiddenToggle).toBeVisible();
	});

	it("keeps the mobile Yearly Calendar unclipped with a pinned Hidden Categories toggle", async () => {
		await renderForecastBudget({
			...hiddenFlexOptions,
			initialLayout: "category",
		});
		await openYearly();
		const hiddenToggle = yearlyCalendar().getByRole("button", {
			name: "Hidden Categories (1 active in 2026)",
		});
		await expect.element(hiddenToggle).toBeVisible();

		await page.viewport(390, 844);
		const table = yearlyCalendar().element().querySelector("table");
		const scrollWrapper = table?.parentElement ?? null;
		if (!table || !scrollWrapper) {
			throw new Error("Expected Yearly Calendar scroll wrapper");
		}
		const categoryHeader = yearlyCalendar()
			.getByRole("columnheader", { name: "Category" })
			.element();
		const totalHeader = yearlyCalendar()
			.getByRole("columnheader", { name: /2026 Total/ })
			.element();
		expect(getComputedStyle(categoryHeader).position).toBe("sticky");
		expect(getComputedStyle(totalHeader).position).toBe("static");

		scrollWrapper.scrollLeft = 420;
		const wrapperRect = scrollWrapper.getBoundingClientRect();
		const hiddenBtnRect = hiddenToggle.element().getBoundingClientRect();
		expect(hiddenBtnRect.left).toBeGreaterThanOrEqual(wrapperRect.left);
		expect(hiddenBtnRect.right).toBeLessThanOrEqual(wrapperRect.right);

		await hiddenToggle.click();
		await expect
			.element(yearlyCalendar().getByText("Hidden Gifts", { exact: true }))
			.toBeVisible();
	});
});
