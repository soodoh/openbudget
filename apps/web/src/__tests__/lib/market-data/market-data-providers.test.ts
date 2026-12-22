import { describe, expect, it } from "vitest";
import type { MarketDataProviderId } from "@/lib/contracts/common";
import { createMarketDataProvider } from "@/lib/market-data/providers";
import {
	coinGeckoCoin,
	type FakeRequest,
	fakeInternet,
	tiingoBar,
	tiingoNotFound,
	twelveDataEod,
} from "./market-data-server";

const API_KEY = "sk-super-secret-key";

function provider(
	id: MarketDataProviderId,
	respond: (request: FakeRequest) => Response | Promise<Response>,
) {
	const internet = fakeInternet(respond);
	return {
		...internet,
		adapter: createMarketDataProvider(id, {
			apiKey: API_KEY,
			fetchDeps: internet.deps,
		}),
	};
}

describe("Tiingo", () => {
	it("reads the latest EOD close of each symbol in USD, with the key only in the header", async () => {
		const { adapter, requests } = provider("tiingo", ({ url }) =>
			url.pathname === "/tiingo/daily/AAPL/prices"
				? tiingoBar(200.125)
				: tiingoBar(480.5),
		);

		const result = await adapter.fetchQuotes(["AAPL", "BRK.B"]);

		expect(result.error).toBeNull();
		expect(Object.fromEntries(result.quotes)).toEqual({
			AAPL: { price: "200.125", currency: "USD", date: "2026-06-12" },
			"BRK.B": { price: "480.5", currency: "USD", date: "2026-06-12" },
		});
		expect(requests.map(({ url }) => url.toString())).toEqual([
			"https://api.tiingo.com/tiingo/daily/AAPL/prices",
			// Tiingo writes share classes with a dash.
			"https://api.tiingo.com/tiingo/daily/BRK-B/prices",
		]);
		expect(requests[0].headers.get("authorization")).toBe(`Token ${API_KEY}`);
	});

	it("skips a symbol it does not list without failing the others", async () => {
		const { adapter } = provider("tiingo", ({ url }) =>
			url.pathname.includes("AAPL") ? tiingoBar(200) : tiingoNotFound(),
		);

		const result = await adapter.fetchQuotes(["NOPE", "AAPL"]);

		expect(result.error).toBeNull();
		expect([...result.quotes.keys()]).toEqual(["AAPL"]);
	});

	it("never asks for the all-digit tickers of its Chinese listings, which are not in US dollars", async () => {
		const { adapter, requests } = provider("tiingo", () => tiingoBar(1_400));

		const result = await adapter.fetchQuotes(["600519", "000001", "00700"]);

		expect(result).toEqual({ quotes: new Map(), error: null });
		expect(requests).toEqual([]);
	});

	it("never puts a symbol that could change the path in a URL", async () => {
		const { adapter, requests } = provider("tiingo", () => tiingoBar(1));

		const result = await adapter.fetchQuotes(["..", "A/B", "A?B"]);

		expect(result).toEqual({ quotes: new Map(), error: null });
		expect(requests).toEqual([]);
	});

	it("stops at the rate limit and keeps the prices it already has", async () => {
		let answered = 0;
		const { adapter, requests } = provider("tiingo", () =>
			answered++ < 5 ? tiingoBar(10) : new Response("slow", { status: 429 }),
		);

		const symbols = Array.from({ length: 20 }, (_, i) => `SYM${i}`);
		const result = await adapter.fetchQuotes(symbols);

		expect(result.error).toMatch(/Tiingo.*rate limit/);
		expect(result.quotes.size).toBe(5);
		expect(requests).toHaveLength(10);
	});
});

describe("Twelve Data", () => {
	it("prices several symbols with one request, in the currency each is quoted in", async () => {
		const { adapter, requests } = provider("twelve_data", () =>
			Response.json({
				"TRP:TSX": twelveDataEod("TRP", "96.98000", "CAD"),
				AAPL: twelveDataEod("AAPL", "342.010010"),
				NOPE: { code: 404, message: "symbol not found", status: "error" },
			}),
		);

		const result = await adapter.fetchQuotes(["AAPL", "TRP:TSX", "NOPE"]);

		expect(result.error).toBeNull();
		expect(Object.fromEntries(result.quotes)).toEqual({
			AAPL: { price: "342.01001", currency: "USD", date: "2026-06-12" },
			"TRP:TSX": { price: "96.98", currency: "CAD", date: "2026-06-12" },
		});
		expect(requests).toHaveLength(1);
		expect(requests[0].url.pathname).toBe("/eod");
		expect(requests[0].url.searchParams.get("symbol")).toBe(
			"AAPL,TRP:TSX,NOPE",
		);
		expect(requests[0].url.toString()).not.toContain(API_KEY);
		expect(requests[0].headers.get("authorization")).toBe(`apikey ${API_KEY}`);
	});

	it("reads the flat answer to a single symbol", async () => {
		const { adapter } = provider("twelve_data", () =>
			Response.json(twelveDataEod("SAP", "171.5", "EUR")),
		);
		const { quotes } = await adapter.fetchQuotes(["SAP"]);
		expect(quotes.get("SAP")).toMatchObject({
			price: "171.5",
			currency: "EUR",
		});
	});

	it.each([
		["GBp", "8123.5", { price: "81.235", currency: "GBP" }],
		["ZAc", "25010", { price: "250.1", currency: "ZAR" }],
		["ILA", "5", { price: "0.05", currency: "ILS" }],
	])(
		"converts a price quoted in %s to its main currency",
		async (currency, close, expected) => {
			const { adapter } = provider("twelve_data", () =>
				Response.json(twelveDataEod("VOD:LSE", close, currency)),
			);
			const { quotes } = await adapter.fetchQuotes(["VOD:LSE"]);
			expect(quotes.get("VOD:LSE")).toMatchObject(expected);
		},
	);

	it("treats a single unknown symbol as unpriced, not as a failure", async () => {
		const { adapter } = provider("twelve_data", () =>
			Response.json(
				{ code: 404, message: "not found", status: "error" },
				{ status: 404 },
			),
		);
		expect(await adapter.fetchQuotes(["NOPE"])).toEqual({
			quotes: new Map(),
			error: null,
		});
	});

	it("reports a rate limit sent in a 200 body and keeps earlier batches", async () => {
		let batch = 0;
		const { adapter } = provider("twelve_data", ({ url }) => {
			if (batch++ > 0) {
				return Response.json({
					code: 429,
					message: "credits",
					status: "error",
				});
			}
			const symbols = url.searchParams.get("symbol")?.split(",") ?? [];
			return Response.json(
				Object.fromEntries(symbols.map((s) => [s, twelveDataEod(s, "5")])),
			);
		});
		const result = await adapter.fetchQuotes(
			Array.from({ length: 12 }, (_, i) => `S${i}`),
		);
		expect(result.quotes.size).toBe(8);
		expect(result.error).toMatch(/Twelve Data.*rate limit/);
	});
});

describe("CoinGecko Demo", () => {
	it("prices several coins with one request and the Demo key header, at full precision", async () => {
		const { adapter, requests } = provider("coingecko_demo", () =>
			Response.json([
				coinGeckoCoin("btc", 65000.5),
				coinGeckoCoin("pepe", 1.234e-5),
				// A second, smaller coin with the same symbol.
				coinGeckoCoin("btc", 3),
				coinGeckoCoin("dead", null),
			]),
		);

		const result = await adapter.fetchQuotes(["BTC", "PEPE", "DEAD"]);

		expect(result.error).toBeNull();
		expect(Object.fromEntries(result.quotes)).toEqual({
			BTC: { price: "65000.5", currency: "USD", date: "2026-06-15" },
			PEPE: { price: "0.00001234", currency: "USD", date: "2026-06-15" },
		});
		expect(requests).toHaveLength(1);
		const [{ url, headers }] = requests;
		expect(url.origin + url.pathname).toBe(
			"https://api.coingecko.com/api/v3/coins/markets",
		);
		expect(url.searchParams.get("symbols")).toBe("btc,pepe,dead");
		expect(url.searchParams.get("vs_currency")).toBe("usd");
		expect(headers.get("x-cg-demo-api-key")).toBe(API_KEY);
	});

	it("does not send the key to another site a redirect points at", async () => {
		const { adapter, requests } = provider("coingecko_demo", ({ url }) =>
			url.host === "api.coingecko.com"
				? new Response(null, {
						status: 302,
						headers: { location: "https://elsewhere.example/coins" },
					})
				: Response.json([]),
		);
		await adapter.fetchQuotes(["BTC"]);
		expect(requests.map(({ url }) => url.host)).toEqual([
			"api.coingecko.com",
			"elsewhere.example",
		]);
		expect(requests[1].headers.has("x-cg-demo-api-key")).toBe(false);
	});
});

describe.each<MarketDataProviderId>([
	"tiingo",
	"twelve_data",
	"coingecko_demo",
])("%s failures", (id) => {
	it.each<[string, () => Response | Promise<Response>, RegExp]>([
		[
			"a rejected key",
			() => Response.json({ code: 401, message: API_KEY }, { status: 401 }),
			/rejected the API key/,
		],
		[
			"a rate limit",
			() => new Response(API_KEY, { status: 429 }),
			/rate limit/,
		],
		["a server error", () => new Response(API_KEY, { status: 503 }), /503/],
		[
			"a network failure",
			() => {
				throw new TypeError(`fetch failed ${API_KEY}`);
			},
			/could not be reached/,
		],
		[
			"a body that is not JSON",
			() => new Response(`<html>${API_KEY}</html>`),
			/unexpected answer/,
		],
	])(
		"reports %s in our own words, without the key",
		async (_label, respond, message) => {
			const { adapter } = provider(id, respond);

			const result = await adapter.fetchQuotes(["ABC"]);

			expect(result.quotes.size).toBe(0);
			expect(result.error).toMatch(message);
			expect(result.error).not.toContain(API_KEY);
		},
	);
});
