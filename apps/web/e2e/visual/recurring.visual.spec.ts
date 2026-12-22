import { expect, type Page, test } from "@playwright/test";
import type { ScheduledTransactionDto } from "../../src/lib/contracts/planning";
import {
	DETECTED_CANDIDATES,
	RECURRING_MONTH,
	RECURRING_TODAY,
	WORKED_MONTH,
} from "../../visual/fixtures/recurring";
import {
	createAuthenticatedVisualUser,
	installVisualClock,
	settleVisualPage,
	type VisualApiClient,
	type VisualTheme,
} from "../helpers/visual";

/**
 * The live month and Detected Recurring responses use the server's wall-clock
 * today, which the browser clock can't pin, so they are answered from fixtures.
 */
async function fixRecurringResponses(page: Page): Promise<void> {
	await page.route(/\/api\/budgets\/[^/]+\/recurring[^/]*(\/|$)/, (route) => {
		const { pathname, searchParams } = new URL(route.request().url());
		if (pathname.endsWith("/recurring/detected")) {
			return route.fulfill({ json: DETECTED_CANDIDATES });
		}
		if (
			pathname.endsWith("/recurring") &&
			searchParams.get("month") === RECURRING_MONTH
		) {
			return route.fulfill({ json: WORKED_MONTH });
		}
		return route.fulfill({
			status: 500,
			json: { error: `No fixture for ${pathname}?${searchParams}` },
		});
	});
}

/**
 * Real Scheduled Transactions in each lifecycle status, with two Linked
 * occurrences of history. Every one is `autoPost: false`: reading a budget
 * posts its due auto-post schedules by the server's today, even with the
 * background tick disabled.
 */
async function seedSchedules(api: VisualApiClient): Promise<string> {
	const budget = await api.createBudget({ name: "Household" });
	const account = await api.createAccount(budget.id, {
		name: "Checking",
		type: "checking",
		openingBalance: 500_000,
		openingDate: "2026-01-01",
	});
	const group = await api.createCategoryGroup(budget.id, { name: "Bills" });
	const category = await api.createCategory(budget.id, {
		groupId: group.id,
		name: "Utilities",
	});

	async function createSchedule(
		payee: string,
		input: {
			nextDate: string;
			amount: number;
			status?: "paused" | "ended";
			endDate?: string;
		},
	) {
		const { id: payeeId } = await api.request<{ id: string }>(
			`/api/budgets/${budget.id}/payees`,
			{ method: "POST", body: { name: payee }, expectedStatus: 201 },
		);
		const schedule = await api.request<ScheduledTransactionDto>(
			`/api/budgets/${budget.id}/scheduled-transactions`,
			{
				method: "POST",
				body: {
					accountId: account.id,
					categoryId: category.id,
					payeeId,
					frequency: "monthly",
					autoPost: false,
					...input,
				},
				expectedStatus: 201,
			},
		);
		return { scheduleId: schedule.id, payeeId };
	}

	const power = await createSchedule("City Power", {
		nextDate: "2026-04-05",
		amount: -5_500,
	});
	for (const [date, amount] of [
		["2026-04-05", -5_500],
		["2026-05-05", -5_800],
	] as const) {
		const posted = await api.createTransaction(budget.id, {
			accountId: account.id,
			payeeId: power.payeeId,
			categoryId: category.id,
			date,
			amount,
			cleared: true,
		});
		await api.request(
			`/api/budgets/${budget.id}/scheduled-transactions/${power.scheduleId}/link`,
			{
				method: "POST",
				body: { occurrenceDate: date, transactionId: posted.id },
			},
		);
	}
	// Overdue on the pinned today.
	await createSchedule("Gym", { nextDate: "2026-06-08", amount: -4_000 });
	await createSchedule("Streamflix", {
		nextDate: "2026-06-20",
		amount: -1_599,
		status: "paused",
	});
	await createSchedule("Weekly Magazine", {
		nextDate: "2026-03-10",
		endDate: "2026-03-31",
		amount: -899,
		status: "ended",
	});
	return budget.id;
}

async function openRecurring(
	page: Page,
	baseURL: string,
	theme: VisualTheme = "light",
): Promise<{ api: VisualApiClient; budgetId: string }> {
	await installVisualClock(page);
	await fixRecurringResponses(page);
	const api = await createAuthenticatedVisualUser(page, baseURL, { theme });
	const budgetId = await seedSchedules(api);
	await page.goto(`/budgets/${budgetId}/recurring`);
	await expect(
		page.getByRole("list", { name: "Scheduled occurrences" }),
	).toBeVisible();
	// The sidebar's account list loads on its own; on a phone it is closed.
	if ((page.viewportSize()?.width ?? 0) >= 768) {
		await expect(page.getByRole("link", { name: /Checking/ })).toBeVisible();
	}
	return { api, budgetId };
}

async function capture(page: Page, name: string): Promise<void> {
	await page.mouse.move(0, 0);
	await page.evaluate(() => {
		(document.activeElement as HTMLElement | null)?.blur();
		window.scrollTo(0, 0);
	});
	await settleVisualPage(page);
	await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true });
}

test.describe("Recurring workspace visuals", () => {
	test("renders the Schedule List and Calendar", async ({ page, baseURL }) => {
		await openRecurring(page, baseURL as string);
		await capture(page, "recurring-list");

		await page.getByRole("button", { name: "Calendar" }).click();
		const phone = (page.viewportSize()?.width ?? 0) < 768;
		await expect(
			page.getByTestId(
				phone
					? `recurring-strip-day-${RECURRING_TODAY}`
					: `recurring-day-${RECURRING_TODAY}`,
			),
		).toHaveAttribute("aria-current", "date");
		await capture(page, "recurring-calendar");
	});

	test("renders All Recurring from seeded schedules and leaves the overdue one alone", async ({
		page,
		baseURL,
	}) => {
		const { api, budgetId } = await openRecurring(page, baseURL as string);
		await page.getByRole("tab", { name: "All Recurring" }).click();
		await page
			.getByRole("button", { name: "Show history of City Power" })
			.click();
		await expect(
			page.getByRole("list", { name: "History of City Power" }),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Add schedule" }),
		).toBeEnabled();
		await capture(page, "recurring-all");

		const schedules = await api.request<ScheduledTransactionDto[]>(
			`/api/budgets/${budgetId}/scheduled-transactions`,
		);
		expect(
			schedules.find(({ payeeName }) => payeeName === "Gym")?.nextDate,
		).toBe("2026-06-08");
	});

	test("renders Detected Recurring in the dark theme", async ({
		page,
		baseURL,
	}) => {
		await openRecurring(page, baseURL as string, "dark");
		await capture(page, "recurring-list-dark");

		await page.getByRole("tab", { name: "Detected Recurring" }).click();
		await expect(
			page.getByRole("list", { name: "Detected Recurring" }),
		).toBeVisible();
		await capture(page, "recurring-detected-dark");
	});
});
