import { expect, type Page, test } from "@playwright/test";
import { expectFullPageScreenshot } from "../helpers/full-page-capture";
import {
	createAuthenticatedVisualUser,
	installVisualClock,
	type VisualApiClient,
	type VisualTheme,
} from "../helpers/visual";

const THEMES: readonly VisualTheme[] = ["light", "dark"];

/** An initials avatar takes its color from the user's random ID; an emoji doesn't. */
async function useEmojiAvatar(
	client: VisualApiClient,
	emoji: string,
): Promise<void> {
	await client.request("/api/settings/avatar", {
		method: "PUT",
		body: { mode: "emoji", emoji },
	});
}

async function captureLanding(
	page: Page,
	client: VisualApiClient,
	state: "empty" | "populated",
): Promise<void> {
	for (const theme of THEMES) {
		await client.setTheme(theme);
		await page.goto("/");
		await expect(page.locator("html")).toHaveClass(theme);
		if (state === "empty") {
			await expect(page.getByText("No budgets yet")).toBeVisible();
		} else {
			await expect(
				page.getByRole("link", { name: /^Open Budget:/ }),
			).toHaveCount(5);
		}
		await expectFullPageScreenshot(page, `budgets-${state}-${theme}.png`);
	}
}

test.describe("Budgets landing", () => {
	test("empty and multi-Budget states in both themes", async ({
		page,
		browser,
		baseURL,
	}) => {
		if (!baseURL) throw new Error("The visual suite needs a baseURL");
		await installVisualClock(page);
		const client = await createAuthenticatedVisualUser(page, baseURL);
		await useEmojiAvatar(client, "🦊");
		await captureLanding(page, client, "empty");

		await client.createBudget({ name: "Household" });
		await client.createBudget({ name: "Travel Fund", currency: "EUR" });
		await client.createBudget({ name: "Side Business", currency: "GBP" });

		// A second member's Budgets give this user the Editor and Viewer roles.
		const ownerContext = await browser.newContext();
		const owner = await createAuthenticatedVisualUser(
			await ownerContext.newPage(),
			baseURL,
			{ name: "Jordan Rivera" },
		);
		await useEmojiAvatar(owner, "🐼");
		for (const shared of [
			{ name: "Family Home", currency: "CAD", role: "editor" },
			{ name: "Trip to Kyoto", currency: "JPY", role: "viewer" },
		]) {
			const budget = await owner.createBudget(shared);
			const { token } = await owner.request<{ token: string }>(
				`/api/budgets/${budget.id}/invites`,
				{
					method: "POST",
					body: { role: shared.role },
					expectedStatus: 201,
				},
			);
			await client.request("/api/invites/redeem", {
				method: "POST",
				body: { token },
			});
		}
		await ownerContext.close();

		await captureLanding(page, client, "populated");
	});
});
