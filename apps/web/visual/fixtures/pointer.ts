import { page } from "vitest/browser";

/**
 * Rests the pointer on the top-left pixel. `userEvent.unhover(document.body)`
 * is a hover on the body's centre, so whatever sits there keeps its hover style.
 */
export async function parkPointer(): Promise<void> {
	await page.elementLocator(document.body).hover({ position: { x: 1, y: 1 } });
}
