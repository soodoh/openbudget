import { page } from "vitest/browser";

/**
 * Rests the pointer on the top-left pixel before a capture. A click leaves it
 * on a row, and `setup.ts` unhovering `body` leaves it at the body's centre;
 * either way a hover style would end up in the PNG.
 */
export async function parkPointer(): Promise<void> {
	await page.elementLocator(document.body).hover({ position: { x: 1, y: 1 } });
}
