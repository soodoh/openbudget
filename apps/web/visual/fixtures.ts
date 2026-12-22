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

const unstubbedRequests: string[] = [];

/**
 * Answers `fetch` from `answer`, as JSON or as the `Response` it returns (for an
 * error status). A request it returns `undefined` for throws instead of reaching
 * the network, and fails the test even when the code under it catches that.
 */
export function stubVisualApi(
	answer: (url: string, method: string) => unknown,
): void {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			const body = answer(url, method);
			if (body === undefined) {
				unstubbedRequests.push(`${method} ${url}`);
				throw new Error(`Unexpected request ${method} ${url}`);
			}
			return body instanceof Response ? body : Response.json(body);
		}),
	);
}

/**
 * Throws if a `stubVisualApi` stub left a request unanswered since the last
 * call. `setup.ts` runs it after each test and after each spec file.
 */
export function failOnUnstubbedRequests(scope: string): void {
	if (unstubbedRequests.length === 0) return;
	const requests = unstubbedRequests.splice(0);
	throw new Error(
		`Unanswered requests during the ${scope}:\n\n${requests.join("\n")}\n\n` +
			"Answer each one in the spec's stub. For an error state, answer with " +
			"an error `Response`. See apps/web/TESTING.md.",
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
