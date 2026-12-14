import { describe, expect, it, vi } from "vitest";
import {
	createExchangeRateApiFxRateProvider,
	createFrankfurterFxRateProvider,
	FxRateProviderError,
} from "@/lib/market-data/fx";
import type { LookupFn } from "@/lib/net/ssrf";

const publicLookup: LookupFn = async () => [
	{ address: "93.184.215.14", family: 4 },
];

/** The URL a request asked for: it dials the checked address, naming the host in Host. */
function requestedUrl(pinnedUrl: string, init: RequestInit): URL {
	const url = new URL(pinnedUrl);
	url.host = new Headers(init.headers).get("host") ?? url.host;
	return url;
}

function fakeFetch(
	respond: (url: URL) => Response | Promise<Response>,
): ReturnType<
	typeof vi.fn<(url: string, init: RequestInit) => Promise<Response>>
> {
	return vi.fn(async (url: string, init: RequestInit) =>
		respond(requestedUrl(url, init)),
	);
}

describe("Frankfurter FxRateProvider", () => {
	it("fetches the latest rate for a base currency and keeps it as an exact decimal string", async () => {
		const fetch = fakeFetch(() =>
			Response.json({
				amount: 1,
				base: "EUR",
				date: "2026-12-11",
				rates: { USD: 1.1, CAD: 1.5123 },
			}),
		);
		const provider = createFrankfurterFxRateProvider({
			baseUrl: "https://api.frankfurter.dev",
			deps: { fetch, lookup: publicLookup },
		});

		const quote = await provider.fetchRates({
			baseCurrency: "EUR",
			quoteCurrencies: ["USD", "CAD"],
			date: "latest",
		});

		expect(quote).toEqual({
			rates: new Map([
				["USD", "1.1"],
				["CAD", "1.5123"],
			]),
			// The working day Frankfurter says the latest rates are for
			date: "2026-12-11",
		});
		const url = requestedUrl(...fetch.mock.calls[0]);
		expect(`${url.origin}${url.pathname}`).toBe(
			"https://api.frankfurter.dev/v1/latest",
		);
		expect(url.searchParams.get("base")).toBe("EUR");
		expect(url.searchParams.get("symbols")).toBe("USD,CAD");
	});

	it("requests historical daily rates under a custom base path", async () => {
		const fetch = fakeFetch(() =>
			Response.json({
				amount: 1,
				base: "JPY",
				date: "2024-01-02",
				rates: { USD: 6.5e-7 },
			}),
		);
		const provider = createFrankfurterFxRateProvider({
			baseUrl: "https://fx.example.com/frankfurter",
			deps: { fetch, lookup: publicLookup },
		});

		const { rates } = await provider.fetchRates({
			baseCurrency: "JPY",
			quoteCurrencies: ["USD"],
			date: "2024-01-02",
		});

		expect(rates.get("USD")).toBe("0.00000065");
		expect(requestedUrl(...fetch.mock.calls[0]).pathname).toBe(
			"/frankfurter/v1/2024-01-02",
		);
	});

	it("leaves out currencies it does not list", async () => {
		const fetch = fakeFetch(() =>
			Response.json({ amount: 1, base: "EUR", date: "2026-12-11", rates: {} }),
		);
		const provider = createFrankfurterFxRateProvider({
			baseUrl: "https://api.frankfurter.dev",
			deps: { fetch, lookup: publicLookup },
		});

		const { rates } = await provider.fetchRates({
			baseCurrency: "EUR",
			quoteCurrencies: ["XAU"],
			date: "latest",
		});
		expect(rates.size).toBe(0);
	});

	it.each([
		["a 5xx response", () => new Response("down", { status: 503 })],
		["a malformed body", () => Response.json({ rates: "nope" })],
		[
			"a network error",
			() => {
				throw new TypeError("fetch failed");
			},
		],
	])("fails with a provider error on %s", async (_label, respond) => {
		const provider = createFrankfurterFxRateProvider({
			baseUrl: "https://api.frankfurter.dev",
			deps: { fetch: fakeFetch(respond), lookup: publicLookup },
		});
		await expect(
			provider.fetchRates({
				baseCurrency: "EUR",
				quoteCurrencies: ["USD"],
				date: "latest",
			}),
		).rejects.toBeInstanceOf(FxRateProviderError);
	});

	it.each([
		["a private address", "https://fx.internal.example", "10.0.0.5"],
		["a loopback address", "https://localhost", "127.0.0.1"],
	])(
		"refuses a server on %s without sending a request",
		async (_label, baseUrl, address) => {
			const fetch = fakeFetch(() => Response.json({}));
			const provider = createFrankfurterFxRateProvider({
				baseUrl,
				deps: { fetch, lookup: async () => [{ address, family: 4 }] },
			});
			await expect(
				provider.fetchRates({
					baseCurrency: "EUR",
					quoteCurrencies: ["USD"],
					date: "latest",
				}),
			).rejects.toBeInstanceOf(FxRateProviderError);
			expect(fetch).not.toHaveBeenCalled();
		},
	);
});

describe("ExchangeRate-API Open Access FxRateProvider", () => {
	it("fetches the latest rates for a base currency", async () => {
		const fetch = fakeFetch(() =>
			Response.json({
				result: "success",
				base_code: "JPY",
				// 2026-12-14T00:02:31Z
				time_last_update_unix: 1797206551,
				rates: { USD: 0.0065, EUR: 0.0061 },
			}),
		);
		const provider = createExchangeRateApiFxRateProvider({
			deps: { fetch, lookup: publicLookup },
		});

		const quote = await provider.fetchRates({
			baseCurrency: "JPY",
			quoteCurrencies: ["USD"],
			date: "latest",
		});

		expect(quote).toEqual({
			rates: new Map([["USD", "0.0065"]]),
			date: "2026-12-14",
		});
		expect(requestedUrl(...fetch.mock.calls[0]).toString()).toBe(
			"https://open.er-api.com/v6/latest/JPY",
		);
	});

	it("has no historical rates", async () => {
		const fetch = fakeFetch(() => Response.json({}));
		const provider = createExchangeRateApiFxRateProvider({
			deps: { fetch, lookup: publicLookup },
		});
		await expect(
			provider.fetchRates({
				baseCurrency: "JPY",
				quoteCurrencies: ["USD"],
				date: "2024-01-02",
			}),
		).rejects.toBeInstanceOf(FxRateProviderError);
		expect(fetch).not.toHaveBeenCalled();
	});

	it("fails with a provider error when the API reports an error", async () => {
		const provider = createExchangeRateApiFxRateProvider({
			deps: {
				fetch: fakeFetch(() =>
					Response.json({ result: "error", "error-type": "unsupported-code" }),
				),
				lookup: publicLookup,
			},
		});
		await expect(
			provider.fetchRates({
				baseCurrency: "XXX",
				quoteCurrencies: ["USD"],
				date: "latest",
			}),
		).rejects.toBeInstanceOf(FxRateProviderError);
	});
});
