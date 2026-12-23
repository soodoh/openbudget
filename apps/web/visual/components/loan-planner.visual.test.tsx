import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { LoanPlannerPage } from "@/components/loans/loan-planner-page";
import { captureWholeElement } from "../capture";
import {
	freezeVisualDate,
	restoreVisualStubs,
	stubVisualApi,
} from "../fixtures";
import { APP_PAGE_CLASS, inRouter } from "../fixtures/app-page";
import { loanPlannerResponses } from "../fixtures/loan-planner";
import { type RenderVisualOptions, renderVisual } from "../helpers";

beforeEach(freezeVisualDate);
afterEach(restoreVisualStubs);

function renderPlanner(options: RenderVisualOptions) {
	const responses = loanPlannerResponses();
	stubVisualApi((url) => responses[url]);
	return renderVisual(
		inRouter(
			<LoanPlannerPage
				budgetId="budget"
				currency="USD"
				timezone="UTC"
				readOnly={false}
			/>,
		),
		{ ...options, wrapperClassName: APP_PAGE_CLASS },
	);
}

/** The mortgage with an extra payment tried, so the chart has two lines. */
async function showLoan(options: RenderVisualOptions) {
	const screen = await renderPlanner(options);
	// A phone starts on the list, and desktop on the first debt.
	await page.getByRole("button", { name: /^Home Mortgage/ }).click();
	await page.getByRole("textbox", { name: "Extra monthly amount" }).fill("500");
	await expect
		.element(page.getByTestId("what-if-time-saved"))
		.toMatchTextContent("sooner");
	await expect.element(page.getByTestId("loan-paired-target")).toBeVisible();
	await expect.element(page.getByText("Manual loan")).toBeVisible();
	return screen;
}

/** The Arena with an extra budget, scrubbed to where some debts are paid off. */
async function showArena(options: RenderVisualOptions) {
	const screen = await renderPlanner(options);
	await page.getByRole("button", { name: /^Strategy Arena/ }).click();
	await page.getByRole("slider", { name: "Extra monthly budget" }).fill("20");
	await page.getByRole("slider", { name: "Time Machine month" }).fill("36");
	await expect.element(page.getByText("PAID OFF ✓").first()).toBeVisible();
	return screen;
}

describe("Loan Planner page", () => {
	it.for([
		{ viewport: "desktop", theme: "light" },
		{ viewport: "phone", theme: "dark" },
	] as const)(
		"shows a loan with its What-If on $viewport in the $theme theme",
		async ({ viewport, theme }) => {
			const { root } = await showLoan({ viewport, theme });
			await captureWholeElement(root, viewport, `loan-${viewport}-${theme}`);
		},
	);

	it.for([
		{ viewport: "desktop", theme: "dark" },
		{ viewport: "phone", theme: "light" },
	] as const)(
		"shows the Strategy Arena on $viewport in the $theme theme",
		async ({ viewport, theme }) => {
			const { root } = await showArena({ viewport, theme });
			await captureWholeElement(root, viewport, `arena-${viewport}-${theme}`);
		},
	);

	it("shows no money amounts with Hide Amounts on", async () => {
		const { root } = await showArena({ hideAmounts: true });
		expect(root.element().textContent).not.toMatch(/\$\s?\d/);
		await captureWholeElement(root, "desktop", "arena-hide-amounts");
	});
});
