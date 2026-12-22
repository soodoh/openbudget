import { describe, expect, it } from "vitest";
import {
	failOnUnstubbedRequests,
	restoreVisualStubs,
	stubVisualApi,
} from "./fixtures";

describe("stubVisualApi", () => {
	it("fails the test for a request it does not answer, even when the caller catches it", async () => {
		stubVisualApi(() => undefined);

		await fetch("/api/members").catch(() => {});
		await fetch("/api/payees", { method: "POST" }).catch(() => {});

		expect(() => failOnUnstubbedRequests("test")).toThrow(
			"GET /api/members\nPOST /api/payees",
		);
		restoreVisualStubs();
	});

	it("serves an explicit error response without failing the test", async () => {
		stubVisualApi(() => Response.json({ error: "nope" }, { status: 500 }));

		const response = await fetch("/api/members");

		expect(response.status).toBe(500);
		expect(() => failOnUnstubbedRequests("test")).not.toThrow();
		restoreVisualStubs();
	});
});
