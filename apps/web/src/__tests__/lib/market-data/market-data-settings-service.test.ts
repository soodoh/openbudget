import { beforeEach, describe, expect, it, vi } from "vitest";
import { budget, user } from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { readBudgetFrankfurterBaseUrl } from "@/lib/market-data/market-data-settings";
import type { LookupFn } from "@/lib/net/ssrf";
import { MarketDataSettingsService } from "@/lib/services/market-data-settings-service";
import { ServiceError } from "@/lib/services/payee-service";
import { createTestDb } from "../../test-utils";

const INSTANCE_URL = "https://api.frankfurter.dev";

function lookupTo(address: string): LookupFn {
	return vi.fn(async () => [{ address, family: 4 as const }]);
}

describe("MarketDataSettingsService", () => {
	let db: ReturnType<typeof createTestDb>;

	beforeEach(() => {
		db = createTestDb();
		db.insert(user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(budget)
			.values({ id: "b1", name: "Budget", currency: "USD", createdBy: "owner" })
			.run();
	});

	function service(lookup: LookupFn = lookupTo("93.184.215.14")) {
		return new MarketDataSettingsService(db, {
			instanceFrankfurterBaseUrl: () => INSTANCE_URL,
			lookup,
		});
	}

	async function refusal(promise: Promise<unknown>) {
		const error = await promise.then(
			() => null,
			(caught: unknown) => caught,
		);
		expect(error).toBeInstanceOf(ServiceError);
		return error as ServiceError;
	}

	it("uses the instance Frankfurter server until the Owner sets the budget's own", async () => {
		const settings = service();
		expect(settings.get("b1", "viewer")).toEqual({
			frankfurter: {
				customBaseUrl: null,
				instanceBaseUrl: INSTANCE_URL,
				effectiveBaseUrl: INSTANCE_URL,
			},
			permissions: { canConfigure: false },
		});

		const updated = await settings.updateFrankfurter(
			"b1",
			{ baseUrl: " https://fx.example.com/frankfurter/ " },
			"owner",
		);

		expect(updated).toEqual({
			frankfurter: {
				customBaseUrl: "https://fx.example.com/frankfurter",
				instanceBaseUrl: INSTANCE_URL,
				effectiveBaseUrl: "https://fx.example.com/frankfurter",
			},
			permissions: { canConfigure: true },
		});
		expect(readBudgetFrankfurterBaseUrl(db, "b1")).toBe(
			"https://fx.example.com/frankfurter",
		);
	});

	it("resets the budget to the instance server", async () => {
		const settings = service();
		await settings.updateFrankfurter(
			"b1",
			{ baseUrl: "https://fx.example.com" },
			"owner",
		);

		const reset = await settings.updateFrankfurter(
			"b1",
			{ baseUrl: null },
			"owner",
		);

		expect(reset.frankfurter).toEqual({
			customBaseUrl: null,
			instanceBaseUrl: INSTANCE_URL,
			effectiveBaseUrl: INSTANCE_URL,
		});
		expect(readBudgetFrankfurterBaseUrl(db, "b1")).toBeNull();
	});

	it.each<BudgetRole>(["editor", "viewer"])(
		"refuses a %s with 403 and changes nothing",
		async (role) => {
			const error = await refusal(
				service().updateFrankfurter(
					"b1",
					{ baseUrl: "https://fx.example.com" },
					role,
				),
			);
			expect(error.status).toBe(403);
			expect(readBudgetFrankfurterBaseUrl(db, "b1")).toBeNull();
		},
	);

	it.each([
		["a plain-HTTP URL", "http://fx.example.com", "93.184.215.14"],
		["a private network host", "https://fx.lan.example", "192.168.1.20"],
		["a loopback host", "https://localhost", "127.0.0.1"],
		["a cloud metadata address", "https://169.254.169.254", "169.254.169.254"],
		["text that is not a URL", "fx dot example", "93.184.215.14"],
	])(
		"refuses %s with 422 and changes nothing",
		async (_label, url, address) => {
			const error = await refusal(
				service(lookupTo(address)).updateFrankfurter(
					"b1",
					{ baseUrl: url },
					"owner",
				),
			);
			expect(error.status).toBe(422);
			expect(readBudgetFrankfurterBaseUrl(db, "b1")).toBeNull();
		},
	);

	it("refuses a malformed body with 400", async () => {
		const error = await refusal(
			service().updateFrankfurter("b1", { baseUrl: 42 }, "owner"),
		);
		expect(error.status).toBe(400);
	});

	it("answers 404 for an unknown budget", () => {
		expect(() => service().get("missing", "owner")).toThrow(
			expect.objectContaining({ status: 404 }),
		);
	});
});
