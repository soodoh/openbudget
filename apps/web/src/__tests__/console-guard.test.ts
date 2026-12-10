import { afterEach, describe, expect, it, vi } from "vitest";

// The guard in console-guard.ts fails a test on an unexpected console.error or
// console.warn. A failing guard can't be asserted from inside a passing test,
// so this is a smoke test of the opt-in paths that must keep passing, including
// after the hooks many tests use. It would also pass without a guard; the
// failing path was checked with throwaway tests.
describe("console guard opt-in", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.resetModules();
	});

	it.each(["error", "warn"] as const)(
		"lets a test spy on console.%s and assert on the calls",
		(method) => {
			const spy = vi.spyOn(console, method).mockImplementation(() => {});
			console[method]("expected", 1);
			expect(spy).toHaveBeenCalledWith("expected", 1);
		},
	);

	it("lets a test spy again after restoreAllMocks in an earlier afterEach", () => {
		const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
		console.warn("again");
		expect(spy).toHaveBeenCalledTimes(1);
	});
});
