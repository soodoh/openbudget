import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { budget, marketDataProviderConfig, user } from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import type { MarketDataSettings } from "@/lib/contracts/market-data";
import { createVault, type Vault } from "@/lib/crypto/vault";
import { readBudgetFrankfurterBaseUrl } from "@/lib/market-data/market-data-settings";
import type { LookupFn } from "@/lib/net/ssrf";
import { ExportService } from "@/lib/services/export-service";
import { MarketDataSettingsService } from "@/lib/services/market-data-settings-service";
import { ServiceError } from "@/lib/services/payee-service";
import { createTestDb } from "../../test-utils";

const INSTANCE_URL = "https://api.frankfurter.dev";

function lookupTo(address: string): LookupFn {
	return vi.fn(async () => [{ address, family: 4 as const }]);
}

describe("MarketDataSettingsService", () => {
	let db: ReturnType<typeof createTestDb>;
	let vault: Vault;

	beforeEach(() => {
		vault = createVault({ key: Buffer.alloc(32, 1).toString("base64") });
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
			vault: () => vault,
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
		expect(settings.get("b1", "viewer")).toMatchObject({
			frankfurter: {
				customBaseUrl: null,
				instanceBaseUrl: INSTANCE_URL,
				effectiveBaseUrl: INSTANCE_URL,
			},
			permissions: { canConfigure: false, canRefresh: false },
		});

		const updated = await settings.updateFrankfurter(
			"b1",
			{ baseUrl: " https://fx.example.com/frankfurter/ " },
			"owner",
		);

		expect(updated).toMatchObject({
			frankfurter: {
				customBaseUrl: "https://fx.example.com/frankfurter",
				instanceBaseUrl: INSTANCE_URL,
				effectiveBaseUrl: "https://fx.example.com/frankfurter",
			},
			permissions: { canConfigure: true, canRefresh: true },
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

	describe("provider API keys", () => {
		const API_KEY = "first-secret-api-key";
		const savedKey = () =>
			db
				.select()
				.from(marketDataProviderConfig)
				.where(eq(marketDataProviderConfig.provider, "tiingo"))
				.get()?.encryptedApiKey ?? "";
		const tiingo = (settings: MarketDataSettings) => settings.providers[0];
		const thrown = (action: () => unknown) => {
			try {
				action();
			} catch (error) {
				expect(error).toBeInstanceOf(ServiceError);
				return error as ServiceError;
			}
			throw new Error("Expected a ServiceError");
		};

		it("lists every provider, unconfigured at first", () => {
			expect(service().get("b1", "owner").providers).toEqual(
				["tiingo", "twelve_data", "coingecko_demo"].map((provider) => ({
					provider,
					configured: false,
					enabled: false,
					lastRefreshAt: null,
					lastError: null,
				})),
			);
		});

		it("seals a saved key and never returns or backs it up", () => {
			const saved = service().updateProvider(
				"b1",
				"tiingo",
				{ apiKey: ` ${API_KEY} ` },
				"owner",
			);

			expect(tiingo(saved)).toMatchObject({ configured: true, enabled: true });
			expect(vault.open(savedKey())).toBe(API_KEY);
			const backup = JSON.stringify(
				new ExportService(db).exportBackup("b1", "owner"),
			);
			for (const text of [JSON.stringify(saved), backup]) {
				expect(text).not.toContain(API_KEY);
				expect(text).not.toContain(JSON.parse(savedKey()).ct);
			}
		});

		it("rotates a key, clearing its old error and keeping it turned off", () => {
			service().updateProvider("b1", "tiingo", { apiKey: API_KEY }, "owner");
			service().updateProvider("b1", "tiingo", { enabled: false }, "owner");
			db.update(marketDataProviderConfig)
				.set({ lastError: "Tiingo rejected the API key." })
				.run();

			const rotated = service().updateProvider(
				"b1",
				"tiingo",
				{ apiKey: "second-key" },
				"owner",
			);

			expect(vault.open(savedKey())).toBe("second-key");
			expect(tiingo(rotated)).toMatchObject({
				enabled: false,
				lastError: null,
			});
		});

		it("removes a key", () => {
			service().updateProvider("b1", "tiingo", { apiKey: API_KEY }, "owner");
			const removed = service().removeProvider("b1", "tiingo", "owner");
			expect(tiingo(removed).configured).toBe(false);
			expect(savedKey()).toBe("");
		});

		it("answers 503 for a key while the vault is not set up, leaving Frankfurter usable", async () => {
			vault = createVault({});
			const error = thrown(() =>
				service().updateProvider("b1", "tiingo", { apiKey: API_KEY }, "owner"),
			);
			expect(error.status).toBe(503);
			expect(error.message).toContain("OPENBUDGET_ENCRYPTION_KEY_FILE");
			expect(service().get("b1", "owner").vault).toMatchObject({
				enabled: false,
				reason: "missing_key",
			});
			await expect(
				service().updateFrankfurter(
					"b1",
					{ baseUrl: "https://fx.example.com" },
					"owner",
				),
			).resolves.toBeDefined();
		});

		it.each<BudgetRole>(["editor", "viewer"])(
			"refuses a %s with 403",
			(role) => {
				service().updateProvider("b1", "tiingo", { apiKey: API_KEY }, "owner");
				const before = savedKey();
				for (const action of [
					() => service().updateProvider("b1", "tiingo", { apiKey: "x" }, role),
					() =>
						service().updateProvider("b1", "tiingo", { enabled: false }, role),
					() => service().removeProvider("b1", "tiingo", role),
				]) {
					expect(thrown(action).status).toBe(403);
				}
				expect(savedKey()).toBe(before);
				expect(tiingo(service().get("b1", role)).enabled).toBe(true);
			},
		);

		it.each([
			["an empty key", "tiingo", { apiKey: " " }, 400],
			["a key with a line break inside", "tiingo", { apiKey: "a\nb" }, 400],
			["nothing to change", "tiingo", {}, 400],
			["turning on a provider without a key", "tiingo", { enabled: true }, 404],
			["an unknown provider", "yahoo", { apiKey: "x" }, 404],
		])("refuses %s", (_label, provider, input, status) => {
			expect(
				thrown(() => service().updateProvider("b1", provider, input, "owner"))
					.status,
			).toBe(status);
		});
	});

	it("answers 404 for an unknown budget", () => {
		expect(() => service().get("missing", "owner")).toThrow(
			expect.objectContaining({ status: 404 }),
		);
	});
});
