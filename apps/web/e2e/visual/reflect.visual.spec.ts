import { expect, type Page, test } from "@playwright/test";
import type { AccountType } from "../../src/lib/contracts/common";
import { expectFullPageScreenshot } from "../helpers/full-page-capture";
import {
	createAuthenticatedVisualUser,
	installVisualClock,
	type VisualApiClient,
	type VisualTheme,
} from "../helpers/visual";

const THEMES: readonly VisualTheme[] = ["light", "dark"];

/** The day before the range, so Net Worth has balances to compare with. */
const OPENING_DATE = "2026-03-31";

const REPORTS = [
	{
		tab: "Spending Breakdown",
		slug: "spending-breakdown",
		content: (page: Page) =>
			page.getByRole("list", { name: "Category shares of spending" }),
		empty: "No spending in this date range.",
	},
	{
		tab: "Income vs. Expense",
		slug: "income-expense",
		content: (page: Page) => page.getByText("Monthly income and expenses"),
		empty: "No income or expenses in this date range.",
	},
	{
		tab: "Cash Flow",
		slug: "cash-flow",
		// A phone draws the funnel in the diagram's place.
		content: (page: Page) =>
			page
				.getByRole("group", { name: "Cash flow diagram" })
				.or(page.getByRole("region", { name: "Spending Allocation" })),
		empty: "No income or expenses in this date range.",
	},
	{
		tab: "Net Worth",
		slug: "net-worth",
		content: (page: Page) => page.getByTestId("net-worth-chart"),
		empty: "No account balances in this date range.",
	},
];

/**
 * Opens Reflect and fixes the range before anything is captured: relative
 * presets resolve against the server's real clock.
 */
async function openReflect(
	page: Page,
	budgetId: string,
	theme: VisualTheme,
): Promise<void> {
	await page.goto(`/budgets/${budgetId}/reflect`);
	await expect(page).toHaveURL(/\/reports$/);
	const panel = page.getByRole("tabpanel");
	await expect(panel).toBeVisible();
	// The first report has loaded, so the controls are hydrated.
	await expect(panel.getByRole("status")).toHaveCount(0);
	await expect(page.locator("html")).toHaveClass(theme);

	await page.getByRole("button", { name: "Custom range" }).click();
	await page.getByLabel("Start date").fill("2026-04-01");
	await page.getByLabel("End date").fill("2026-06-30");
	await page.getByRole("button", { name: "Apply" }).click();
	await expect(
		page.getByRole("button", {
			name: "Custom range: Apr 1, 2026 – Jun 30, 2026",
		}),
	).toBeVisible();
}

async function showReport(page: Page, tab: string): Promise<void> {
	await page.getByRole("tab", { name: tab }).click();
	// The panel being left stays in the document until its exit finishes.
	const panel = page.getByRole("tabpanel");
	await expect(panel).toHaveCount(1);
	await expect(panel).toHaveAccessibleName(tab);
	await expect(
		panel.getByText("Apr 1, 2026 – Jun 30, 2026", { exact: true }),
	).toBeVisible();
}

/** Three months of activity across Budget Accounts and a Tracking Account. */
async function seedLedger(
	client: VisualApiClient,
	budgetId: string,
): Promise<void> {
	const openAccount = (
		name: string,
		type: AccountType,
		openingBalance: number,
		onBudget = true,
	) =>
		client.createAccount(budgetId, {
			name,
			type,
			onBudget,
			openingBalance,
			openingDate: OPENING_DATE,
		});
	const checking = await openAccount("Everyday Checking", "checking", 420_000);
	const card = await openAccount("Rewards Card", "credit_card", -180_000);
	const car = await openAccount("Family Car", "vehicle", 1_400_000, false);

	const group = await client.createCategoryGroup(budgetId, {
		name: "Everyday",
	});
	const categoryId = async (name: string) =>
		(await client.createCategory(budgetId, { groupId: group.id, name })).id;
	const rent = await categoryId("Rent");
	const groceries = await categoryId("Groceries");
	const dining = await categoryId("Dining Out");
	const transport = await categoryId("Transportation");

	const post = (
		accountId: string,
		date: string,
		amount: number,
		payeeName: string,
		category: string | null = null,
	) =>
		client.createTransaction(budgetId, {
			accountId,
			date,
			amount,
			payeeName,
			categoryId: category,
		});
	const months = [
		{
			month: "2026-04",
			pay: 450_000,
			groceries: 52_000,
			dining: 18_500,
			transport: 9_000,
			uncategorized: 4_500,
			cardPayment: 60_000,
		},
		{
			month: "2026-05",
			pay: 450_000,
			groceries: 68_000,
			dining: 31_000,
			transport: 14_500,
			uncategorized: 12_000,
			cardPayment: 40_000,
		},
		{
			month: "2026-06",
			pay: 390_000,
			groceries: 39_000,
			dining: 12_500,
			transport: 7_000,
			uncategorized: 2_500,
			cardPayment: 210_000,
		},
	];
	for (const entry of months) {
		const day = (number: string) => `${entry.month}-${number}`;
		await post(checking.id, day("01"), entry.pay, "Northwind Payroll");
		await post(checking.id, day("02"), -160_000, "Maple Court", rent);
		await post(
			card.id,
			day("05"),
			-entry.groceries,
			"Corner Market",
			groceries,
		);
		await post(card.id, day("07"), -entry.dining, "Blue Door Cafe", dining);
		await post(
			checking.id,
			day("09"),
			-entry.transport,
			"Metro Transit",
			transport,
		);
		await post(card.id, day("11"), -entry.uncategorized, "Hardware Store");
		await client.createTransaction(budgetId, {
			accountId: checking.id,
			date: day("12"),
			amount: -entry.cardPayment,
			transferAccountId: card.id,
		});
		await post(car.id, day("14"), -45_000, "Depreciation");
	}
	await post(checking.id, "2026-05-15", 85_000, "Freelance Client");
}

test.describe("Reflect reports", () => {
	test("populated, masked and empty reports in both themes", async ({
		page,
		baseURL,
	}) => {
		if (!baseURL) throw new Error("The visual suite needs a baseURL");
		// One sign-up covers every capture, since sign-ups are rate limited.
		test.setTimeout(180_000);
		await installVisualClock(page);
		const client = await createAuthenticatedVisualUser(page, baseURL);
		const budget = await client.createBudget({ name: "Household" });
		await seedLedger(client, budget.id);
		const emptyBudget = await client.createBudget({ name: "Fresh Start" });

		for (const theme of THEMES) {
			await client.setTheme(theme);
			await openReflect(page, budget.id, theme);
			for (const report of REPORTS) {
				await showReport(page, report.tab);
				await expect(report.content(page)).toBeVisible();
				await expectFullPageScreenshot(page, `${report.slug}-${theme}.png`);
			}
		}

		await client.setTheme("light");
		await client.setHideAmounts(true);
		await openReflect(page, budget.id, "light");
		for (const report of REPORTS) {
			await showReport(page, report.tab);
			await expect(report.content(page)).toBeVisible();
			await expect(page.getByRole("tabpanel")).toContainText("••••••");
			await expect(page.getByRole("tabpanel")).not.toContainText("$");
			await expectFullPageScreenshot(page, `${report.slug}-hide-amounts.png`);
		}
		await client.setHideAmounts(false);

		for (const theme of THEMES) {
			await client.setTheme(theme);
			await openReflect(page, emptyBudget.id, theme);
			for (const report of REPORTS) {
				await showReport(page, report.tab);
				await expect(page.getByText(report.empty)).toBeVisible();
				await expectFullPageScreenshot(
					page,
					`${report.slug}-empty-${theme}.png`,
				);
			}
		}
	});
});
