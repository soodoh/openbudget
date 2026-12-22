import { expect, test } from "@playwright/test";
import { installVisualClock, settleVisualPage } from "../helpers/visual";

test.describe("Login page visual tracer", () => {
	test("renders the login screen deterministically", async ({ page }) => {
		await installVisualClock(page);
		await page.goto("/login");
		await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
		await settleVisualPage(page);

		await expect(page).toHaveScreenshot("login-page.png");
	});
});
