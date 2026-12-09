import { describe, expect, it } from "vitest";
import { resolveAuthBaseUrl } from "@/lib/auth-client";

describe("resolveAuthBaseUrl", () => {
	it("uses the page origin so the image works at any host name", () => {
		expect(
			resolveAuthBaseUrl("http://localhost:3000", "https://budget.example.com"),
		).toBe("https://budget.example.com");
	});

	it("falls back to the build-time URL without a page origin", () => {
		expect(resolveAuthBaseUrl("http://127.0.0.1:3100", undefined)).toBe(
			"http://127.0.0.1:3100",
		);
	});

	it("falls back to localhost when nothing is configured", () => {
		expect(resolveAuthBaseUrl(undefined, undefined)).toBe(
			"http://localhost:3000",
		);
	});
});
