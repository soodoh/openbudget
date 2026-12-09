import { describe, expect, it } from "vitest";
import { handleLivenessProbe, handleReadinessProbe } from "@/server/health";

describe("health probes", () => {
	it("answers liveness with ok and no-store", async () => {
		const response = handleLivenessProbe("GET");

		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(await response.json()).toEqual({ status: "ok" });
	});

	it("answers HEAD without a body", async () => {
		const response = await handleReadinessProbe(() => true, "HEAD");

		expect(response.status).toBe(200);
		expect(response.body).toBeNull();
	});

	it("answers readiness with ok once the database is ready", async () => {
		const response = await handleReadinessProbe(() => true);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ status: "ok" });
	});

	it.each([
		["not ready", () => false],
		[
			"failing to open",
			() => {
				throw new Error("migration failed");
			},
		],
	])("answers 503 while the database is %s", async (_case, isReady) => {
		const response = await handleReadinessProbe(isReady);

		expect(response.status).toBe(503);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(await response.json()).toEqual({ status: "unavailable" });
	});
});
