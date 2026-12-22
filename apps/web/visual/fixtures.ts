/** Deterministic clock, API, and focus helpers for component visual specs. */
import { expect, vi } from "vitest";
import type { Locator } from "vitest/browser";
import { parkPointer } from "./fixtures/pointer";
import { settleVisualFrame } from "./helpers";

/** Pins `Date` (and only `Date`) so "today" defaults render the same every run. */
export function freezeVisualDate(): void {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date("2026-03-15T12:00:00.000Z"));
}

/**
 * Answers `fetch` from `answer`; a request it returns `undefined` for fails the
 * test's request instead of reaching the network.
 */
export function stubVisualApi(
	answer: (url: string, method: string) => unknown,
): void {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string, init?: RequestInit) => {
			const method = init?.method ?? "GET";
			const body = answer(url, method);
			if (body === undefined) {
				throw new Error(`Unexpected request ${method} ${url}`);
			}
			return Response.json(body);
		}),
	);
}

export function restoreVisualStubs(): void {
	vi.useRealTimers();
	vi.unstubAllGlobals();
}

/** Removes the pointer's hover and settles the frame. */
export async function settleUnhovered(): Promise<void> {
	await parkPointer();
	await settleVisualFrame();
}

/** Leaves no focus or hover behind from setting a capture up. */
export async function settleAtRest(): Promise<void> {
	(document.activeElement as HTMLElement).blur();
	await settleUnhovered();
}

/**
 * Waits for a modal to take its initial focus, then removes it and the pointer
 * so the capture does not depend on how the modal was opened.
 */
export async function settleDialog(dialog: Locator): Promise<void> {
	await expect
		.poll(() => dialog.element().contains(document.activeElement))
		.toBe(true);
	await settleAtRest();
}
