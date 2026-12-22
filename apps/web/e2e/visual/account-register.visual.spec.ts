import { expect, type Page, test } from "@playwright/test";
import {
	createAuthenticatedVisualUser,
	installVisualClock,
	settleVisualPage,
	type VisualApiClient,
} from "../helpers/visual";

/**
 * A Checking register with a reconciled row, a split, a transfer, and a row in
 * the Review Queue. Every transaction has its own date, so the ledger order
 * does not depend on generated IDs.
 */
async function seedRegister(api: VisualApiClient) {
	const budget = await api.createBudget({
		name: "Household",
		template: "blank",
	});
	const checking = await api.createAccount(budget.id, {
		name: "Checking",
		type: "checking",
		openingBalance: 500_000,
		openingDate: "2026-06-01",
	});
	const savings = await api.createAccount(budget.id, {
		name: "Emergency Savings",
		type: "savings",
		openingBalance: 1_250_000,
		openingDate: "2026-06-01",
	});
	await api.createAccount(budget.id, {
		name: "Everyday Visa",
		type: "credit_card",
		openingBalance: -34_210,
		openingDate: "2026-06-01",
	});

	const group = await api.createCategoryGroup(budget.id, { name: "Everyday" });
	const createCategory = (name: string) =>
		api.createCategory(budget.id, { groupId: group.id, name });
	const coffee = await createCategory("Coffee");
	const groceries = await createCategory("Groceries");
	const household = await createCategory("Household");
	const travel = await api.request<{ id: string }>(
		`/api/budgets/${budget.id}/tags`,
		{
			method: "POST",
			body: { name: "Travel", color: "blue" },
			expectedStatus: 201,
		},
	);

	const add = (
		input: Omit<
			Parameters<VisualApiClient["createTransaction"]>[1],
			"accountId"
		>,
	) => api.createTransaction(budget.id, { accountId: checking.id, ...input });

	await add({
		date: "2026-06-02",
		amount: -185_000,
		payeeName: "Riverside Apartments",
		categoryId: household.id,
		memo: "Rent",
		cleared: true,
	});
	// Locks the Opening Balance and the rent.
	await api.request(
		`/api/budgets/${budget.id}/accounts/${checking.id}/reconcile`,
		{
			method: "POST",
			body: { date: "2026-06-02", statementBalance: 315_000 },
		},
	);
	await add({
		date: "2026-06-05",
		amount: 250_000,
		payeeName: "Acme Payroll",
		memo: "June paycheck, first half, after retirement contributions",
		cleared: true,
	});
	await add({
		date: "2026-06-09",
		amount: -25_000,
		transferAccountId: savings.id,
		cleared: true,
	});
	await add({
		date: "2026-06-11",
		amount: -12_000,
		payeeName: "Whole Foods Market",
		memo: "Weekly shop",
		cleared: true,
		splits: [
			{ amount: -7_500, categoryId: groceries.id },
			{ amount: -4_500, categoryId: household.id },
		],
	});
	await add({
		date: "2026-06-12",
		amount: -4_250,
		payeeName: "Blue Bottle Coffee",
		originalStatement: "SQ *BLUE BOTTLE 0412 OAKLAND CA",
		categoryId: coffee.id,
		memo: "Team offsite beans",
		tagIds: [travel.id],
		reviewStatus: "needs_review",
	});

	return { budget, checking };
}

/**
 * The ledger scrolls inside its card. Nothing around it may scroll sideways:
 * the shell's content box scrolls on its own, so the document alone would not
 * show an overflow.
 */
async function expectNoShellOverflow(page: Page) {
	const overflowing = await page
		.getByTestId("transaction-register")
		.evaluate((register) => {
			const found: string[] = [];
			for (
				let element: Element | null = register;
				element;
				element = element.parentElement
			) {
				if (element.scrollWidth > element.clientWidth) {
					found.push(
						`${element.tagName} ${element.className}: ${element.scrollWidth} > ${element.clientWidth}`,
					);
				}
			}
			return found;
		});
	expect(overflowing).toEqual([]);
}

test.describe("Account Register visuals", () => {
	test("renders the register inside the app shell", async ({
		page,
		baseURL,
		viewport,
	}) => {
		if (!baseURL) throw new Error("The visual config must set baseURL");
		await installVisualClock(page);
		const api = await createAuthenticatedVisualUser(page, baseURL);
		const { budget, checking } = await seedRegister(api);

		await page.goto(`/budgets/${budget.id}/accounts/${checking.id}`);
		const register = page.getByTestId("transaction-register");
		await expect(register.getByText("Blue Bottle Coffee")).toBeVisible();
		await expect(register.getByTestId(/^reconciled-lock-/)).toHaveCount(2);
		// The narrow shell keeps the sidebar, and its accounts, in a closed sheet.
		if ((viewport?.width ?? 0) >= 768) {
			await expect(
				page.getByRole("link", { name: /Emergency Savings/ }),
			).toBeVisible();
		}
		await settleVisualPage(page);
		await expectNoShellOverflow(page);
		await expect(page).toHaveScreenshot("account-register.png");

		await register
			.getByRole("table")
			.evaluate((table) => table.scrollIntoView({ block: "start" }));
		await settleVisualPage(page);
		await expectNoShellOverflow(page);
		await expect(page).toHaveScreenshot("account-register-ledger.png");
	});
});
