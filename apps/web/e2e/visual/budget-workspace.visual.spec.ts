import { expect, type Page, test } from "@playwright/test";
import {
	createAuthenticatedVisualUser,
	installVisualClock,
	settleVisualPage,
} from "../helpers/visual";

const MONTH = "2026-06";

/**
 * One Category per status of the worked example: funded, underfunded, cash
 * overspent and credit overspent. The card gets its Credit Card Payment
 * Category from the server.
 */
async function seedBudget(page: Page, baseURL: string, project: string) {
	const client = await createAuthenticatedVisualUser(page, baseURL, {
		// Fixed per project: the sidebar shows it, and both share one server.
		email: `budget-workspace-${project}@example.test`,
		differentiateWithoutColor: true,
	});
	const budget = await client.createBudget({
		name: "Household",
		mode: "zero_based",
		template: "blank",
	});
	const account = (
		name: string,
		type: "checking" | "credit_card",
		openingBalance: number,
	) =>
		client.createAccount(budget.id, {
			name,
			type,
			openingBalance,
			openingDate: `${MONTH}-01`,
		});
	const checking = await account("Joint Checking", "checking", 200_000);
	const card = await account("Visa Signature", "credit_card", 0);

	const group = (name: string) =>
		client.createCategoryGroup(budget.id, { name });
	const category = (groupId: string, name: string) =>
		client.createCategory(budget.id, { groupId, name });
	const bills = await group("Monthly Bills");
	const rent = await category(bills.id, "Rent");
	const internet = await category(bills.id, "Internet");
	const everyday = await group("Everyday Spending");
	const groceries = await category(everyday.id, "Groceries");
	const dining = await category(everyday.id, "Dining Out");

	for (const [categoryId, amount] of [
		[rent.id, 50_000],
		[internet.id, 25_000],
	] as const)
		await client.request(`/api/budgets/${budget.id}/targets/${categoryId}`, {
			method: "PUT",
			body: {
				cadence: "monthly",
				rolloverBehavior: "refill_up_to",
				amount,
			},
		});
	for (const [categoryId, amount] of [
		[rent.id, 50_000],
		[internet.id, 10_000],
	] as const)
		await client.assignCategory(budget.id, {
			categoryId,
			month: MONTH,
			amount,
		});
	for (const [accountId, categoryId, amount, payeeName] of [
		[checking.id, groceries.id, -4_500, "Corner Market"],
		[card.id, dining.id, -8_000, "Noodle House"],
	] as const)
		await client.createTransaction(budget.id, {
			accountId,
			categoryId,
			amount,
			payeeName,
			date: `${MONTH}-10`,
		});
	return budget;
}

/** Drops focus and hover, which would otherwise be drawn into the capture. */
async function capture(page: Page, name: string) {
	await page.evaluate(() => {
		if (document.activeElement instanceof HTMLElement)
			document.activeElement.blur();
	});
	await page.mouse.move(0, 0);
	await settleVisualPage(page);
	await expect(page).toHaveScreenshot(name);
}

test.describe("Zero-Based Budget workspace inside AppShell", () => {
	test("shows the grid, the Inspector and Hide Amounts", async ({
		page,
		baseURL,
	}, testInfo) => {
		const budget = await seedBudget(
			page,
			baseURL as string,
			testInfo.project.name,
		);
		await installVisualClock(page);
		await page.goto(`/budgets/${budget.id}/budget`);

		const phone = (page.viewportSize()?.width ?? 0) < 1024;
		const grid = page.getByRole("region", { name: "Budget grid" });
		const inspector = page.getByRole("region", { name: "Budget inspector" });
		const sheet = page.getByRole("dialog", { name: "Inspector" });
		const aside = page.locator("aside").filter({ has: inspector });
		for (const pill of [
			"Rent: $500.00 available, funded",
			"Internet: $100.00 available, underfunded",
			"Groceries: -$45.00 available, overspent",
			"Dining Out: -$80.00 available, credit overspending",
		]) {
			const button = grid.getByRole("button", {
				name: `Move money for ${pill}`,
			});
			await expect(button.locator("svg")).toHaveCount(1);
		}

		if (phone) {
			await expect(aside).toBeHidden();
		} else {
			// The sidebar's balances load apart from the grid.
			await expect(
				page.getByRole("link", { name: /Joint Checking/ }),
			).toBeVisible();
			await expect(inspector).toBeVisible();
			const gridBox = await grid.boundingBox();
			const asideBox = await aside.boundingBox();
			expect(asideBox?.x).toBeGreaterThan(
				(gridBox?.x ?? 0) + (gridBox?.width ?? 0),
			);
		}
		await capture(page, "budget-workspace.png");

		await grid.getByRole("button", { name: "Groceries", exact: true }).click();
		await expect(
			inspector.getByRole("heading", { name: "Groceries" }),
		).toBeVisible();
		await expect(inspector.getByText("No moves yet.")).toBeVisible();
		if (phone) {
			await expect(sheet).toBeInViewport({ ratio: 1 });
		}
		await capture(page, "budget-overspent-inspector.png");

		await inspector.getByRole("button", { name: "Clear selection" }).click();
		if (phone) {
			await sheet.getByRole("button", { name: "Close" }).click();
			await expect(sheet).toBeHidden();
		}
		await page.getByRole("button", { name: "Hide Amounts" }).click();
		await expect(page.locator("body")).not.toContainText(/\$\s?\d/);
		await expect(grid.locator("progress")).not.toHaveCount(0);
		await expect(grid.locator("progress[value]")).toHaveCount(0);
		await capture(page, "budget-workspace-hide-amounts.png");
	});
});
