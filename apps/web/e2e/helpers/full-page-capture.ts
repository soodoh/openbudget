import { expect, type Page } from "@playwright/test";
import { settleVisualPage } from "./visual";

/**
 * Compares the whole document, with no pointer or focus left over from the
 * steps before it. Wait for the page's content first: network idle only covers
 * what the app shell loads beside it.
 *
 * The viewport grows to the document's height instead of using `fullPage`,
 * which repaints dotted underlines below the fold differently from one capture
 * to the next.
 */
export async function expectFullPageScreenshot(
	page: Page,
	name: string,
): Promise<void> {
	const viewport = page.viewportSize();
	if (!viewport) throw new Error("Full-page captures need a viewport size");
	await page.waitForLoadState("networkidle");
	await page.mouse.move(0, 0);
	const height = await page.evaluate(() => {
		(document.activeElement as HTMLElement | null)?.blur();
		window.scrollTo(0, 0);
		return document.documentElement.scrollHeight;
	});
	await page.setViewportSize({ width: viewport.width, height });
	await repaint(page);
	await settleVisualPage(page);
	expect(
		await page.evaluate(() =>
			[...document.fonts].some(
				(font) =>
					font.family.includes("Geist Variable") && font.status === "loaded",
			),
		),
		"the bundled Geist Variable font is loaded",
	).toBe(true);
	await expect(page).toHaveScreenshot(name);
	await page.setViewportSize(viewport);
}

/** Discards painted tiles, so none are left from the smaller viewport. */
async function repaint(page: Page): Promise<void> {
	await page.evaluate(async () => {
		const frame = () =>
			new Promise<void>((resolve) => {
				requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
			});
		document.body.style.display = "none";
		await frame();
		document.body.style.display = "";
		await frame();
	});
}
