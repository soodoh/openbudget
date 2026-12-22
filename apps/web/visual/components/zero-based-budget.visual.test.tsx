import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { BudgetView } from "@/components/budget/budget-view";
import { parkPointer } from "../fixtures/pointer";
import {
	stubZeroBasedBudgetApi,
	VISUAL_BUDGET_ID,
	VISUAL_MONTH,
	VISUAL_NOW,
	zeroBasedGrid,
} from "../fixtures/zero-based-budget";
import {
	type RenderVisualOptions,
	renderVisual,
	settleVisualFrame,
} from "../helpers";

/** Tall enough that neither the grid nor the Inspector scrolls. */
const TALL = { width: 1280, height: 1600 };

const grid = () => page.getByRole("region", { name: "Budget grid" });
const inspector = () => page.getByRole("region", { name: "Budget inspector" });
const aside = () => page.getByRole("complementary");
const sheet = () => page.getByRole("dialog", { name: "Inspector" });
/** The whole viewport, so a portalled Sheet is captured where it sits. */
const viewport = () => page.elementLocator(document.body);
const checkbox = (name: string) =>
	page.getByRole("checkbox", { name: `Select ${name}`, exact: true });

async function renderBudget(
	options: RenderVisualOptions & { readyToAssign?: number } = {},
) {
	const { readyToAssign, ...renderOptions } = options;
	stubZeroBasedBudgetApi(zeroBasedGrid({ readyToAssign }));
	const screen = await renderVisual(
		<BudgetView
			budgetId={VISUAL_BUDGET_ID}
			readOnly={false}
			mode="zero_based"
			initialMonth={VISUAL_MONTH}
		/>,
		{
			// The body is exactly one viewport, so fixed overlays are not cut off.
			wrapperClassName:
				"h-dvh overflow-hidden bg-background p-4 text-foreground",
			...renderOptions,
		},
	);
	await expect.element(grid()).toBeVisible();
	await settleVisualFrame();
	return screen;
}

/** Each status pill's accessible name and the lucide icons drawn inside it. */
function statusPills() {
	return Object.fromEntries(
		Array.from(
			grid()
				.element()
				.querySelectorAll('button[aria-label^="Move money for "]'),
		).map((pill) => [
			pill.getAttribute("aria-label")?.slice("Move money for ".length),
			Array.from(pill.querySelectorAll("svg"), (icon) =>
				Array.from(icon.classList)
					.find((name) => name.startsWith("lucide-"))
					?.slice("lucide-".length),
			),
		]),
	);
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(VISUAL_NOW);
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("Zero-Based Budget grid and sticky Inspector at 1280x800", () => {
	it.for(["light", "dark"] as const)(
		"shows the month summary beside the four-column grid in the %s theme",
		async (theme) => {
			const { root } = await renderBudget({ theme });
			await expect.element(inspector()).toBeVisible();

			const gridBox = grid().element().getBoundingClientRect();
			const asideBox = aside().element().getBoundingClientRect();
			expect(asideBox.left).toBeGreaterThan(gridBox.right);
			await parkPointer();
			await settleVisualFrame();
			await expect(root).toMatchScreenshot(`desktop-month-summary-${theme}`);
		},
	);

	it("shows the overspent Ready to Assign banner and its cover action", async () => {
		const { root } = await renderBudget({ readyToAssign: -45_000 });
		await expect
			.element(page.getByRole("button", { name: "Cover Overspending" }))
			.toBeVisible();
		await parkPointer();
		await settleVisualFrame();
		await expect(root).toMatchScreenshot("desktop-ready-to-assign-overspent");
	});

	it("keeps the Inspector beside the grid with a Category selected", async () => {
		const { root } = await renderBudget();
		await checkbox("Groceries").click();
		await expect
			.element(inspector().getByRole("heading", { name: "Groceries" }))
			.toBeVisible();
		await parkPointer();
		await settleVisualFrame();
		await expect(root).toMatchScreenshot("desktop-category-selected");
	});

	it("masks every figure and locks assignment with Hide Amounts", async () => {
		const { root } = await renderBudget({ hideAmounts: true });
		expect(root.element().textContent).not.toMatch(/\$\s?\d/);
		await expect
			.element(
				grid()
					.getByRole("button", { name: /Edit assigned for Rent/ })
					.first(),
			)
			.toBeDisabled();
		const bars = Array.from(grid().element().querySelectorAll("progress"));
		expect(bars.length).toBeGreaterThan(0);
		expect(bars.filter((bar) => bar.hasAttribute("value"))).toEqual([]);
		await parkPointer();
		await settleVisualFrame();
		await expect(root).toMatchScreenshot("desktop-hide-amounts");
	});
});

describe("Zero-Based Available status cues and Target progress", () => {
	it.for([
		{ theme: "light", differentiateWithoutColor: false, name: "standard" },
		{ theme: "light", differentiateWithoutColor: true, name: "differentiate" },
		{ theme: "dark", differentiateWithoutColor: false, name: "standard-dark" },
		{
			theme: "dark",
			differentiateWithoutColor: true,
			name: "differentiate-dark",
		},
	] as const)(
		"draws every status in the $name grid",
		async ({ theme, differentiateWithoutColor, name }) => {
			await renderBudget({
				theme,
				differentiateWithoutColor,
				viewport: TALL,
			});
			const cue = (icon: string) => (differentiateWithoutColor ? [icon] : []);
			expect(statusPills()).toMatchObject({
				"Rent: $1,500.00 available, funded": cue("circle-check"),
				"Internet: $100.00 available, underfunded": cue(
					"circle-exclamation-point",
				),
				"Electricity: $40.00 available, upcoming shortfall": cue("clock"),
				"Groceries: -$45.00 available, overspent": cue(
					"triangle-exclamation-point",
				),
				// Credit overspending keeps its card icon without the preference.
				"Dining Out: -$80.00 available, credit overspending": ["credit-card"],
				[differentiateWithoutColor
					? "Vacation: $400.00 available, snoozed"
					: "Vacation: $400.00 available"]: cue("pause"),
				"Visa Signature: $200.00 available, underfunded": cue(
					"circle-exclamation-point",
				),
			});
			await parkPointer();
			await settleVisualFrame();
			await expect(grid()).toMatchScreenshot(`status-grid-${name}`);
		},
	);
});

describe("Zero-Based Inspector cards", () => {
	it("shows the month summary, Rollover and Targets Summary", async () => {
		await renderBudget({ viewport: TALL });
		await expect
			.element(inspector().getByRole("heading", { name: "Targets Summary" }))
			.toBeVisible();
		await parkPointer();
		await settleVisualFrame();
		await expect(aside()).toMatchScreenshot("inspector-month-summary");
	});

	it("shows a Target category with its editor and Auto-Assign", async () => {
		await renderBudget({ viewport: TALL });
		await checkbox("Internet").click();
		await expect
			.element(inspector().getByRole("region", { name: "Auto-Assign" }))
			.toBeVisible();
		await parkPointer();
		await settleVisualFrame();
		await expect(aside()).toMatchScreenshot("inspector-target-category");
	});

	it("shows a Credit Card Payment Category's debt and underfunded notice", async () => {
		await renderBudget({ viewport: TALL });
		await checkbox("Visa Signature").click();
		await expect
			.element(inspector().getByRole("status"))
			.toMatchTextContent("Credit Card Payment Underfunded");
		await parkPointer();
		await settleVisualFrame();
		await expect(aside()).toMatchScreenshot("inspector-card-payment");
	});

	it("totals a multi-selected Category Group", async () => {
		await renderBudget({ viewport: TALL });
		await checkbox("all in Monthly Bills").click();
		await expect
			.element(
				inspector().getByRole("heading", { name: "3 Categories Selected" }),
			)
			.toBeVisible();
		await parkPointer();
		await settleVisualFrame();
		await expect(aside()).toMatchScreenshot("inspector-multi-select");
	});
});

describe("Zero-Based Budget and bottom Sheet Inspector at 390x844", () => {
	const phone = { viewport: "phone" } as const;
	const openInspector = () =>
		page.getByRole("button", { name: "Inspector", exact: true }).click();

	it.for(["light", "dark"] as const)(
		"shows the narrow grid without the sticky Inspector in the %s theme",
		async (theme) => {
			await renderBudget({ ...phone, theme });
			await expect.element(aside()).not.toBeInTheDocument();
			await parkPointer();
			await settleVisualFrame();
			await expect(viewport()).toMatchScreenshot(`phone-grid-${theme}`);
		},
	);

	it("scrolls sideways to the Available column", async () => {
		await renderBudget({ ...phone, differentiateWithoutColor: true });
		const scroller = grid().element();
		scroller.scrollLeft = scroller.scrollWidth;
		expect(scroller.scrollLeft).toBeGreaterThan(0);
		await parkPointer();
		await settleVisualFrame();
		await expect(viewport()).toMatchScreenshot("phone-grid-available-column");
	});

	it("opens the month summary in a bottom Sheet", async () => {
		await renderBudget(phone);
		await openInspector();
		await expect.element(sheet()).toBeVisible();
		await parkPointer();
		await settleVisualFrame();
		await expect(viewport()).toMatchScreenshot("phone-sheet-month-summary");
	});

	it("opens the Credit Card Payment Category in a bottom Sheet", async () => {
		await renderBudget(phone);
		await page
			.getByRole("button", { name: "Visa Signature", exact: true })
			.click();
		await expect
			.element(sheet().getByRole("status"))
			.toMatchTextContent("Credit Card Payment Underfunded");
		await parkPointer();
		await settleVisualFrame();
		await expect(viewport()).toMatchScreenshot("phone-sheet-card-payment");
	});

	it("opens a multi-selected Category Group in a bottom Sheet", async () => {
		await renderBudget(phone);
		await checkbox("all in Monthly Bills").click();
		await expect
			.element(sheet().getByRole("heading", { name: "3 Categories Selected" }))
			.toBeVisible();
		await parkPointer();
		await settleVisualFrame();
		await expect(viewport()).toMatchScreenshot("phone-sheet-multi-select");
	});
});
