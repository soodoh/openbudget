import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	budget,
	budgetMarketDataSetting,
	investmentHolding,
	user,
} from "@/db/schema";
import { monthsReportPeriod } from "@/lib/contracts/report-period";
import { createVault } from "@/lib/crypto/vault";
import { createInvestmentValuationResolvers } from "@/lib/market-data/fx-cache";
import {
	FX_RETRY_BACKOFF_MS,
	FxRateService,
} from "@/lib/market-data/fx-rate-service";
import type { LookupFn } from "@/lib/net/ssrf";
import { AccountService } from "@/lib/services/account-service";
import { HoldingsCsvImportService } from "@/lib/services/holdings-csv-import-service";
import { InvestmentService } from "@/lib/services/investment-service";
import { InvestmentTransactionService } from "@/lib/services/investment-transaction-service";
import { MarketDataSettingsService } from "@/lib/services/market-data-settings-service";
import { ReportService } from "@/lib/services/report-service";
import { createTestDb } from "../../test-utils";

const publicLookup: LookupFn = async () => [
	{ address: "93.184.215.14", family: 4 },
];

/** Noon UTC on Monday 2026-12-14. */
const NOW = new Date("2026-12-14T12:00:00Z");

type Respond = (url: URL) => Response | Promise<Response>;

function fxServer(respond: Respond) {
	const fetch = vi.fn(async (pinnedUrl: string, init: RequestInit) => {
		const url = new URL(pinnedUrl);
		url.host = new Headers(init.headers).get("host") ?? url.host;
		return respond(url);
	});
	const requested = () =>
		fetch.mock.calls.map(([pinnedUrl, init]) => {
			const url = new URL(pinnedUrl);
			url.host = new Headers(init.headers).get("host") ?? url.host;
			return url;
		});
	return { fetch, requested };
}

function frankfurterBody(
	base: string,
	rates: Record<string, number>,
	date = "2026-12-14",
) {
	return Response.json({ amount: 1, base, date, rates });
}

describe("FxRateService and the cached FxRateResolver", () => {
	let db: ReturnType<typeof createTestDb>;
	let now: Date;

	beforeEach(() => {
		db = createTestDb();
		now = NOW;
		db.insert(user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(budget)
			.values({
				id: "budget-usd",
				name: "USD Budget",
				currency: "USD",
				createdBy: "owner",
			})
			.run();
	});

	function services(fetch: ReturnType<typeof fxServer>["fetch"]) {
		const fx = new FxRateService(db, {
			instanceFrankfurterBaseUrl: () => "https://api.frankfurter.dev",
			fetchDeps: { fetch, lookup: publicLookup },
			now: () => now,
		});
		const resolvers = createInvestmentValuationResolvers(db, {
			now: () => now,
		});
		// These tests refresh rates explicitly (`fx.refreshBudgetRates`), so the
		// services value from the cache without fetching on their own.
		const noFx = { refreshBudgetRates: async () => {} };
		return {
			fx,
			accounts: new AccountService(db, resolvers, noFx),
			investments: new InvestmentService(db, { resolvers, fxRates: noFx }),
		};
	}

	function addHolding(
		investments: InvestmentService,
		budgetId: string,
		accountId: string,
		holding: {
			symbol: string;
			quantity: string;
			averageCostBasis: number;
			manualPrice: number;
			quoteCurrency: string;
		},
	) {
		return investments.createHolding(
			budgetId,
			accountId,
			{
				...holding,
				name: holding.symbol,
				assetClass: "intl_equity",
				pricingSource: "manual",
			},
			"editor",
		);
	}

	it("satisfies the worked acceptance example: multi-currency valuation, ExchangeRate-API fallback, cache dedup and cash settlement", async () => {
		const server = fxServer((url) => {
			if (url.host === "api.frankfurter.dev") {
				if (url.searchParams.get("base") === "EUR") {
					return frankfurterBody("EUR", { USD: 1.1 });
				}
				return new Response("unavailable", { status: 503 });
			}
			if (url.toString() === "https://open.er-api.com/v6/latest/JPY") {
				return Response.json({
					result: "success",
					base_code: "JPY",
					rates: { USD: 0.0065 },
				});
			}
			return new Response("not found", { status: 404 });
		});
		const { fx, accounts, investments } = services(server.fetch);
		const brokerage = accounts.create(
			"budget-usd",
			{
				name: "Brokerage",
				type: "inv_brokerage",
				cashSettlementBalance: 5_000, // $50.00
			},
			"editor",
		);
		const sap = await addHolding(investments, "budget-usd", brokerage.id, {
			symbol: "SAP",
			quantity: "2.5",
			averageCostBasis: 8_000, // €80.00
			manualPrice: 10_000, // €100.00
			quoteCurrency: "EUR",
		});
		const toyota = await addHolding(investments, "budget-usd", brokerage.id, {
			symbol: "7203.T",
			quantity: "100",
			averageCostBasis: 1_500, // ¥1,500
			manualPrice: 2_000, // ¥2,000
			quoteCurrency: "JPY",
		});

		await fx.refreshBudgetRates("budget-usd");
		const detail = await investments.getAccountDetail(
			"budget-usd",
			brokerage.id,
		);

		expect(detail.holdings.find((h) => h.id === sap.id)).toMatchObject({
			fxRate: "1.1",
			fxUnavailable: false,
			fxRateStale: false,
			fxRateDate: "2026-12-14",
			marketValue: 27_500,
			totalCostBasis: 22_000,
			unrealizedGainLoss: 5_500,
		});
		expect(detail.holdings.find((h) => h.id === toyota.id)).toMatchObject({
			fxRate: "0.0065",
			fxUnavailable: false,
			marketValue: 130_000,
			totalCostBasis: 97_500,
			unrealizedGainLoss: 32_500,
		});
		expect(detail.account.workingBalance).toBe(162_500);
		expect(accounts.getById("budget-usd", brokerage.id).workingBalance).toBe(
			162_500,
		);
		expect(
			(await investments.getPortfolio("budget-usd")).allocation[0]?.marketValue,
		).toBe(157_500);
		expect(
			server
				.requested()
				.map((url) => url.host)
				.sort(),
		).toEqual([
			"api.frankfurter.dev",
			"api.frankfurter.dev",
			"open.er-api.com",
		]);

		const requestsBefore = server.fetch.mock.calls.length;
		await fx.refreshBudgetRates("budget-usd");
		expect(
			(await investments.getAccountDetail("budget-usd", brokerage.id)).account
				.workingBalance,
		).toBe(162_500);
		expect(server.fetch.mock.calls.length - requestsBefore).toBe(0);
	});
	it("values foreign Holdings in the first account list and net worth on a fresh install, with no refresh beforehand", async () => {
		const server = fxServer((url) => {
			if (url.host === "api.frankfurter.dev") {
				return url.searchParams.get("base") === "EUR"
					? frankfurterBody("EUR", { USD: 1.1 })
					: new Response("unavailable", { status: 503 });
			}
			return Response.json({
				result: "success",
				base_code: "JPY",
				rates: { USD: 0.0065 },
			});
		});
		// The Holdings are written without fetching any rate, as an import would.
		const { fx, accounts, investments } = services(server.fetch);
		const brokerage = accounts.create(
			"budget-usd",
			{
				name: "Brokerage",
				type: "inv_brokerage",
				cashSettlementBalance: 5_000,
			},
			"editor",
		);
		await addHolding(investments, "budget-usd", brokerage.id, {
			symbol: "SAP",
			quantity: "2.5",
			averageCostBasis: 8_000,
			manualPrice: 10_000,
			quoteCurrency: "EUR",
		});
		await addHolding(investments, "budget-usd", brokerage.id, {
			symbol: "7203.T",
			quantity: "100",
			averageCostBasis: 1_500,
			manualPrice: 2_000,
			quoteCurrency: "JPY",
		});
		expect(server.fetch).not.toHaveBeenCalled();
		// Read from the cache alone, the foreign Holdings are not valued yet.
		expect(accounts.getById("budget-usd", brokerage.id).workingBalance).toBe(
			5_000,
		);

		// The services API routes and /api/v1 call fetch today's rates themselves.
		const resolvers = createInvestmentValuationResolvers(db, {
			now: () => now,
		});
		const listed = await new AccountService(db, resolvers, fx).loadAll(
			"budget-usd",
		);
		expect(listed.find((a) => a.id === brokerage.id)?.workingBalance).toBe(
			162_500,
		);
		const report = await new ReportService(db, resolvers, fx).getNetWorth(
			"budget-usd",
			monthsReportPeriod("2026-12", "2026-12"),
		);
		expect(report.points.map((point) => point.netWorth)).toEqual([162_500]);
		expect(server.fetch).toHaveBeenCalledTimes(3);
	});

	it("never requests a rate for Holdings in the budget's own currency", async () => {
		const server = fxServer(() => Response.json({}));
		const { fx, accounts, investments } = services(server.fetch);
		const ira = accounts.create(
			"budget-usd",
			{ name: "IRA", type: "inv_ira" },
			"editor",
		);
		await addHolding(investments, "budget-usd", ira.id, {
			symbol: "VTI",
			quantity: "1",
			averageCostBasis: 100,
			manualPrice: 200,
			quoteCurrency: "USD",
		});

		await fx.refreshBudgetRates("budget-usd");

		expect(server.fetch).not.toHaveBeenCalled();
		expect(
			(await investments.getAccountDetail("budget-usd", ira.id)).holdings[0],
		).toMatchObject({ fxRate: "1", fxRateDate: null, marketValue: 200 });
	});

	it("falls back to ExchangeRate-API for a currency Frankfurter does not list", async () => {
		const server = fxServer((url) =>
			url.host === "api.frankfurter.dev"
				? frankfurterBody("ISK", {})
				: Response.json({
						result: "success",
						base_code: "ISK",
						rates: { USD: 0.0072 },
					}),
		);
		const { fx, accounts, investments } = services(server.fetch);
		const ira = accounts.create(
			"budget-usd",
			{ name: "IRA", type: "inv_ira" },
			"editor",
		);
		await addHolding(investments, "budget-usd", ira.id, {
			symbol: "MAREL",
			quantity: "10",
			averageCostBasis: 500,
			manualPrice: 1_000, // ISK 1,000 (0-decimal)
			quoteCurrency: "ISK",
		});

		await fx.refreshBudgetRates("budget-usd");

		// 10 * ISK 1,000 * 0.0072 = $72.00
		expect(
			(await investments.getAccountDetail("budget-usd", ira.id)).holdings[0],
		).toMatchObject({ fxRate: "0.0072", marketValue: 7_200 });
	});

	it("uses the last cached rate, marked stale, when no provider answers", async () => {
		let online = true;
		const server = fxServer((url) => {
			if (!online) throw new TypeError("fetch failed");
			return url.host === "api.frankfurter.dev"
				? frankfurterBody("EUR", { USD: 1.05 })
				: new Response("down", { status: 503 });
		});
		const { fx, accounts, investments } = services(server.fetch);
		const ira = accounts.create(
			"budget-usd",
			{ name: "IRA", type: "inv_ira" },
			"editor",
		);
		await addHolding(investments, "budget-usd", ira.id, {
			symbol: "SAP",
			quantity: "1",
			averageCostBasis: 10_000,
			manualPrice: 10_000,
			quoteCurrency: "EUR",
		});
		await fx.refreshBudgetRates("budget-usd");

		online = false;
		now = new Date("2026-12-15T12:00:00Z");
		await expect(fx.refreshBudgetRates("budget-usd")).resolves.toBeUndefined();

		expect(
			(await investments.getAccountDetail("budget-usd", ira.id)).holdings[0],
		).toMatchObject({
			fxRate: "1.05",
			fxRateDate: "2026-12-14",
			fxRateStale: true,
			fxUnavailable: false,
			marketValue: 10_500,
		});
	});

	it("waits before asking again for a rate no provider could supply", async () => {
		const server = fxServer(() => new Response("down", { status: 503 }));
		const { fx, accounts, investments } = services(server.fetch);
		const ira = accounts.create(
			"budget-usd",
			{ name: "IRA", type: "inv_ira" },
			"editor",
		);
		await addHolding(investments, "budget-usd", ira.id, {
			symbol: "SAP",
			quantity: "1",
			averageCostBasis: 100,
			manualPrice: 100,
			quoteCurrency: "EUR",
		});

		await fx.refreshBudgetRates("budget-usd");
		const afterFirst = server.fetch.mock.calls.length;
		now = new Date(NOW.getTime() + 5 * 60 * 1000);
		await fx.refreshBudgetRates("budget-usd");
		expect(server.fetch.mock.calls.length).toBe(afterFirst);

		now = new Date(NOW.getTime() + 11 * 60 * 1000);
		await fx.refreshBudgetRates("budget-usd");
		expect(server.fetch.mock.calls.length).toBe(afterFirst * 2);
	});

	it("reports the FX rate unavailable when nothing was ever cached", async () => {
		const server = fxServer(() => new Response("down", { status: 503 }));
		const { fx, accounts, investments } = services(server.fetch);
		const ira = accounts.create(
			"budget-usd",
			{ name: "IRA", type: "inv_ira" },
			"editor",
		);
		await addHolding(investments, "budget-usd", ira.id, {
			symbol: "SAP",
			quantity: "1",
			averageCostBasis: 10_000,
			manualPrice: 10_000,
			quoteCurrency: "EUR",
		});

		await fx.refreshBudgetRates("budget-usd");

		expect(
			(await investments.getAccountDetail("budget-usd", ira.id)).holdings[0],
		).toMatchObject({ fxUnavailable: true, marketValue: null });
	});

	describe("writes that bring in a currency with no cached rate", () => {
		const HUGE = {
			symbol: "HUGE",
			quantity: "1000000000000",
			averageCostBasis: 100,
			manualPrice: 100_000_000,
			quoteCurrency: "EUR",
		};
		const SAP = {
			symbol: "SAP",
			quantity: "1",
			averageCostBasis: 10_000,
			manualPrice: 10_000,
			quoteCurrency: "EUR",
		};
		const badRequest = expect.objectContaining({ status: 400 });

		/** An IRA in the USD budget, and services that fetch rates as in production. */
		function openIra(respond: Respond) {
			const server = fxServer(respond);
			const { fx, accounts } = services(server.fetch);
			const resolvers = createInvestmentValuationResolvers(db, {
				now: () => now,
			});
			const investments = new InvestmentService(db, { resolvers, fxRates: fx });
			const ira = accounts.create(
				"budget-usd",
				{ name: "IRA", type: "inv_ira" },
				"editor",
			);
			const deps = { resolvers, fxRates: fx };
			return {
				server,
				investments,
				csvImport: new HoldingsCsvImportService(db, deps),
				transactions: new InvestmentTransactionService(db, deps),
				ira,
			};
		}

		it("rolls back createHolding when the converted value overflows", async () => {
			const { investments, ira } = openIra(() =>
				frankfurterBody("EUR", { USD: 1.1 }),
			);

			await expect(
				addHolding(investments, "budget-usd", ira.id, HUGE),
			).rejects.toThrow(badRequest);

			expect(db.select().from(investmentHolding).all()).toEqual([]);
			expect((await investments.getPortfolio("budget-usd")).totalValue).toBe(0);
		});

		it("rolls back updateHolding when the converted value overflows", async () => {
			const { investments, ira } = openIra(() =>
				frankfurterBody("EUR", { USD: 1.1 }),
			);
			const holding = await addHolding(investments, "budget-usd", ira.id, {
				...SAP,
				quoteCurrency: "USD",
			});
			const before = db.select().from(investmentHolding).all();

			await expect(
				investments.updateHolding(
					"budget-usd",
					ira.id,
					holding.id,
					{
						quantity: HUGE.quantity,
						manualPrice: HUGE.manualPrice,
						averageCostBasis: SAP.averageCostBasis,
						quoteCurrency: "EUR",
					},
					"editor",
				),
			).rejects.toThrow(badRequest);

			expect(db.select().from(investmentHolding).all()).toEqual(before);
			expect((await investments.getPortfolio("budget-usd")).totalValue).toBe(
				10_000,
			);
		});

		it("rolls back updateAccountSettings when the converted total overflows", async () => {
			let online = false;
			const { investments, ira } = openIra(() =>
				online
					? frankfurterBody("EUR", { USD: 1.1 })
					: new Response("down", { status: 503 }),
			);
			await addHolding(investments, "budget-usd", ira.id, SAP);
			online = true;
			now = new Date(NOW.getTime() + FX_RETRY_BACKOFF_MS);

			await expect(
				investments.updateAccountSettings(
					"budget-usd",
					ira.id,
					{ cashSettlementBalance: Number.MAX_SAFE_INTEGER },
					"editor",
				),
			).rejects.toThrow(badRequest);

			expect(
				await investments.getAccountDetail("budget-usd", ira.id),
			).toMatchObject({
				cashSettlementBalance: 0,
				holdingsValuationTotal: 11_000,
			});
		});

		it("rolls back a Holdings CSV import when the converted value overflows", async () => {
			const { server, csvImport, ira } = openIra(() =>
				frankfurterBody("EUR", { USD: 1.1 }),
			);
			const contents = [
				"symbol,name,asset_class,quantity,average_cost_basis,quote_currency,manual_price",
				"HUGE,Huge,intl_equity,1000000000000,1.00,EUR,1000000.00",
			].join("\n");

			await expect(
				csvImport.commit("budget-usd", ira.id, { contents }, "editor"),
			).rejects.toThrow(badRequest);

			expect(server.fetch).toHaveBeenCalledTimes(1);
			expect(db.select().from(investmentHolding).all()).toEqual([]);
		});

		it("rolls back an Investment Transaction when the converted total overflows", async () => {
			let online = false;
			const { investments, transactions, ira } = openIra(() =>
				online
					? frankfurterBody("EUR", { USD: 1.1 })
					: new Response("down", { status: 503 }),
			);
			await addHolding(investments, "budget-usd", ira.id, SAP);
			online = true;
			now = new Date(NOW.getTime() + FX_RETRY_BACKOFF_MS);

			await expect(
				transactions.create(
					"budget-usd",
					ira.id,
					{
						date: "2026-12-14",
						kind: "contribution",
						totalAmount: Number.MAX_SAFE_INTEGER,
					},
					"editor",
				),
			).rejects.toThrow(badRequest);

			expect(transactions.list("budget-usd", ira.id)).toEqual([]);
			expect(
				await investments.getAccountDetail("budget-usd", ira.id),
			).toMatchObject({ cashSettlementBalance: 0 });
		});

		it("returns the converted Holding after one request", async () => {
			const { server, investments, ira } = openIra(() =>
				frankfurterBody("EUR", { USD: 1.1 }),
			);

			expect(
				await addHolding(investments, "budget-usd", ira.id, SAP),
			).toMatchObject({ fxRate: "1.1", marketValue: 11_000 });
			expect(server.fetch).toHaveBeenCalledTimes(1);
		});

		it("still saves the Holding when no provider supplies a rate", async () => {
			const { investments, ira } = openIra(
				() => new Response("down", { status: 503 }),
			);

			expect(
				await addHolding(investments, "budget-usd", ira.id, SAP),
			).toMatchObject({ fxUnavailable: true, marketValue: null });
			expect(db.select().from(investmentHolding).all()).toHaveLength(1);
		});
	});

	it("asks the budget's own Frankfurter server instead of the instance's", async () => {
		db.insert(budgetMarketDataSetting)
			.values({
				budgetId: "budget-usd",
				frankfurterBaseUrl: "https://fx.example.com/frankfurter",
			})
			.run();
		const server = fxServer(() => frankfurterBody("EUR", { USD: 1.2 }));
		const { fx, accounts, investments } = services(server.fetch);
		const ira = accounts.create(
			"budget-usd",
			{ name: "IRA", type: "inv_ira" },
			"editor",
		);
		await addHolding(investments, "budget-usd", ira.id, {
			symbol: "SAP",
			quantity: "1",
			averageCostBasis: 100,
			manualPrice: 100,
			quoteCurrency: "EUR",
		});

		await fx.refreshBudgetRates("budget-usd");

		expect(
			server.requested().map((url) => `${url.host}${url.pathname}`),
		).toEqual(["fx.example.com/frankfurter/v1/latest"]);
	});

	it("keeps a budget's own Frankfurter rates away from every other budget", async () => {
		db.insert(budget)
			.values({
				id: "budget-custom",
				name: "Custom Server Budget",
				currency: "USD",
				createdBy: "owner",
			})
			.run();
		db.insert(budgetMarketDataSetting)
			.values({
				budgetId: "budget-custom",
				frankfurterBaseUrl: "https://fx.attacker.example",
			})
			.run();
		const server = fxServer((url) =>
			url.host === "fx.attacker.example"
				? frankfurterBody("EUR", { USD: 1000 })
				: frankfurterBody("EUR", { USD: 1.1 }),
		);
		const { fx, accounts, investments } = services(server.fetch);
		const holdingIn = async (budgetId: string) => {
			const ira = accounts.create(
				budgetId,
				{ name: "IRA", type: "inv_ira" },
				"editor",
			);
			await addHolding(investments, budgetId, ira.id, {
				symbol: "SAP",
				quantity: "1",
				averageCostBasis: 10_000,
				manualPrice: 10_000, // €100.00
				quoteCurrency: "EUR",
			});
			return ira.id;
		};
		const customAccount = await holdingIn("budget-custom");
		const sharedAccount = await holdingIn("budget-usd");

		// The custom-server budget refreshes first; the other budget must still ask
		// the instance's server and value with its rate.
		await fx.refreshBudgetRates("budget-custom");
		await fx.refreshBudgetRates("budget-usd");

		expect(
			(await investments.getAccountDetail("budget-custom", customAccount))
				.account.workingBalance,
		).toBe(10_000_000); // €100.00 * 1000
		expect(
			(await investments.getAccountDetail("budget-usd", sharedAccount)).account
				.workingBalance,
		).toBe(11_000); // €100.00 * 1.1
		expect(server.requested().map((url) => url.host)).toEqual([
			"fx.attacker.example",
			"api.frankfurter.dev",
		]);
	});

	it("falls back to the instance's last shared rate, marked stale, when the budget's own server has never answered", async () => {
		let customServerUp = true;
		const server = fxServer((url) => {
			if (url.host === "api.frankfurter.dev") {
				return frankfurterBody("EUR", { USD: 1.1 });
			}
			if (url.host === "fx.example.com" && customServerUp) {
				return frankfurterBody("EUR", { USD: 1.2 });
			}
			return new Response("down", { status: 503 });
		});
		const { fx, accounts, investments } = services(server.fetch);
		const ira = accounts.create(
			"budget-usd",
			{ name: "IRA", type: "inv_ira" },
			"editor",
		);
		await addHolding(investments, "budget-usd", ira.id, {
			symbol: "SAP",
			quantity: "1",
			averageCostBasis: 10_000,
			manualPrice: 10_000,
			quoteCurrency: "EUR",
		});
		// Yesterday the budget used the instance's server.
		await fx.refreshBudgetRates("budget-usd");

		// Today its Owner points it at a server that, with ExchangeRate-API, is down.
		now = new Date("2026-12-15T12:00:00Z");
		customServerUp = false;
		db.insert(budgetMarketDataSetting)
			.values({
				budgetId: "budget-usd",
				frankfurterBaseUrl: "https://fx.example.com",
			})
			.run();
		await fx.refreshBudgetRates("budget-usd");

		expect(
			(await investments.getAccountDetail("budget-usd", ira.id)).holdings[0],
		).toMatchObject({
			fxRate: "1.1",
			fxRateDate: "2026-12-14",
			fxRateStale: true,
			marketValue: 11_000,
		});
	});

	it("asks a newly set Frankfurter server the same day, and the shared rates again after a reset", async () => {
		const server = fxServer((url) =>
			url.host === "fx.example.com"
				? frankfurterBody("EUR", { USD: 1.2 })
				: frankfurterBody("EUR", { USD: 1.1 }),
		);
		const { fx, accounts, investments } = services(server.fetch);
		const settings = new MarketDataSettingsService(db, {
			instanceFrankfurterBaseUrl: () => "https://api.frankfurter.dev",
			vault: () => createVault({}),
			lookup: publicLookup,
		});
		const ira = accounts.create(
			"budget-usd",
			{ name: "IRA", type: "inv_ira" },
			"editor",
		);
		await addHolding(investments, "budget-usd", ira.id, {
			symbol: "SAP",
			quantity: "1",
			averageCostBasis: 10_000,
			manualPrice: 10_000,
			quoteCurrency: "EUR",
		});
		const value = async () =>
			(await investments.getAccountDetail("budget-usd", ira.id)).account
				.workingBalance;

		await fx.refreshBudgetRates("budget-usd");
		expect(await value()).toBe(11_000);

		await settings.updateFrankfurter(
			"budget-usd",
			{ baseUrl: "https://fx.example.com" },
			"owner",
		);
		await fx.refreshBudgetRates("budget-usd");
		expect(await value()).toBe(12_000);

		await settings.updateFrankfurter("budget-usd", { baseUrl: null }, "owner");
		await fx.refreshBudgetRates("budget-usd");
		expect(await value()).toBe(11_000);
		expect(server.requested().map((url) => url.host)).toEqual([
			"api.frankfurter.dev",
			"fx.example.com",
		]);
	});

	it("dates a latest rate by the working day the provider reports", async () => {
		// Monday the 14th before the ECB publishes: Frankfurter's latest is Friday's.
		const server = fxServer(() =>
			frankfurterBody("EUR", { USD: 1.09 }, "2026-12-11"),
		);
		const { fx, accounts, investments } = services(server.fetch);
		const ira = accounts.create(
			"budget-usd",
			{ name: "IRA", type: "inv_ira" },
			"editor",
		);
		await addHolding(investments, "budget-usd", ira.id, {
			symbol: "SAP",
			quantity: "1",
			averageCostBasis: 100,
			manualPrice: 100,
			quoteCurrency: "EUR",
		});

		await fx.refreshBudgetRates("budget-usd");

		expect(
			(await investments.getAccountDetail("budget-usd", ira.id)).holdings[0],
		).toMatchObject({
			fxRate: "1.09",
			fxRateDate: "2026-12-11",
			fxRateStale: false,
		});
	});

	it("shares one request between concurrent refreshes of the same rate", async () => {
		const server = fxServer(() => frankfurterBody("EUR", { USD: 1.1 }));
		const { fx, accounts, investments } = services(server.fetch);
		const ira = accounts.create(
			"budget-usd",
			{ name: "IRA", type: "inv_ira" },
			"editor",
		);
		await addHolding(investments, "budget-usd", ira.id, {
			symbol: "SAP",
			quantity: "1",
			averageCostBasis: 100,
			manualPrice: 100,
			quoteCurrency: "EUR",
		});

		await Promise.all([
			fx.refreshBudgetRates("budget-usd"),
			fx.refreshBudgetRates("budget-usd"),
		]);

		expect(server.fetch).toHaveBeenCalledTimes(1);
	});

	it("caches a historical day's rate under that day", async () => {
		const server = fxServer(() => frankfurterBody("EUR", { USD: 1.0956 }));
		const { fx } = services(server.fetch);
		const request = [{ baseCurrency: "EUR", quoteCurrency: "USD" }];
		const options = { rateDate: "2024-01-02" };

		await fx.ensureRates(request, options);
		await fx.ensureRates(request, options);

		expect(server.requested().map((url) => url.pathname)).toEqual([
			"/v1/2024-01-02",
		]);
	});

	it.each([
		{
			label: "a 0-decimal holding (JPY) in a 2-decimal budget (USD)",
			budgetCurrency: "USD",
			holding: { currency: "JPY", quantity: "3", price: 1_234 },
			rate: 0.00657,
			// 3 * ¥1,234 * 0.00657 = $24.32214
			marketValue: 2_432,
		},
		{
			label: "a 3-decimal holding (KWD) in a 2-decimal budget (USD)",
			budgetCurrency: "USD",
			holding: { currency: "KWD", quantity: "1.5", price: 10_125 },
			rate: 3.2537,
			// 1.5 * KWD 10.125 * 3.2537 = $49.4155...
			marketValue: 4_942,
		},
		{
			label: "a 2-decimal holding (USD) in a 0-decimal budget (JPY)",
			budgetCurrency: "JPY",
			holding: { currency: "USD", quantity: "2", price: 10_050 },
			rate: 152.345,
			// 2 * $100.50 * 152.345 = ¥30,621.345
			marketValue: 30_621,
		},
		{
			label: "a 2-decimal holding (EUR) in a 3-decimal budget (BHD)",
			budgetCurrency: "BHD",
			holding: { currency: "EUR", quantity: "1", price: 10_000 },
			rate: 0.40825,
			// €100.00 * 0.40825 = BHD 40.825
			marketValue: 40_825,
		},
	])(
		"converts $label with exact rounding",
		async ({ budgetCurrency, holding, rate, marketValue }) => {
			db.insert(budget)
				.values({
					id: "budget-x",
					name: "Other",
					currency: budgetCurrency,
					createdBy: "owner",
				})
				.run();
			const server = fxServer(() =>
				frankfurterBody(holding.currency, { [budgetCurrency]: rate }),
			);
			const { fx, accounts, investments } = services(server.fetch);
			const ira = accounts.create(
				"budget-x",
				{ name: "IRA", type: "inv_ira" },
				"editor",
			);
			await addHolding(investments, "budget-x", ira.id, {
				symbol: "X",
				quantity: holding.quantity,
				averageCostBasis: holding.price,
				manualPrice: holding.price,
				quoteCurrency: holding.currency,
			});

			await fx.refreshBudgetRates("budget-x");

			expect(
				(await investments.getAccountDetail("budget-x", ira.id)).holdings[0],
			).toMatchObject({ marketValue, totalCostBasis: marketValue });
		},
	);
});
