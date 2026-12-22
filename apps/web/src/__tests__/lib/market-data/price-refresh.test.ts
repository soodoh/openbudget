import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type {
	BudgetRole,
	InvestmentAssetClass,
	MarketDataProviderId,
} from "@/lib/contracts/common";
import { REFRESH_PRICES_COOLDOWN_SECONDS } from "@/lib/contracts/market-data";
import { monthsReportPeriod } from "@/lib/contracts/report-period";
import { createVault, type Vault } from "@/lib/crypto/vault";
import { createInvestmentValuationResolvers } from "@/lib/market-data/fx-cache";
import { FxRateService } from "@/lib/market-data/fx-rate-service";
import { cacheInstitutionPrice } from "@/lib/market-data/price-cache";
import {
	PriceRefreshService,
	startPriceRefreshSchedulerIfEnabled,
} from "@/lib/market-data/price-refresh";
import { AccountBalanceSnapshotService } from "@/lib/services/account-balance-snapshot-service";
import { AccountService } from "@/lib/services/account-service";
import { InvestmentService } from "@/lib/services/investment-service";
import { MarketDataSettingsService } from "@/lib/services/market-data-settings-service";
import { ServiceError } from "@/lib/services/payee-service";
import { ReportService } from "@/lib/services/report-service";
import { createTestDb, rowCounts } from "../../test-utils";
import {
	coinGeckoCoin,
	type FakeRequest,
	fakeInternet,
	tiingoBar,
	tiingoNotFound,
	twelveDataEod,
} from "./market-data-server";

const KEY_A = Buffer.alloc(32, 1).toString("base64");
const KEY_B = Buffer.alloc(32, 2).toString("base64");
const TIINGO_KEY = "tiingo-secret-key";
const minutes = (n: number) => n * 60_000;

const PRICES: Record<string, number> = { AAPL: 200, SAP: 220, MSFT: 400 };

/** Answers every provider: Tiingo from `PRICES`, BTC at $65,000, EUR at $1.10. */
function answerAll({ url }: FakeRequest): Response {
	switch (url.host) {
		case "api.tiingo.com": {
			const price = PRICES[url.pathname.split("/")[3]];
			return price === undefined ? tiingoNotFound() : tiingoBar(price);
		}
		case "api.coingecko.com":
			return Response.json([coinGeckoCoin("btc", 65_000)]);
		case "api.frankfurter.dev":
			return Response.json({
				base: url.searchParams.get("base"),
				date: "2026-06-15",
				rates: { USD: 1.1, EUR: 0.9 },
			});
		default:
			return new Response("not found", { status: 404 });
	}
}

describe("PriceRefreshService", () => {
	let db: ReturnType<typeof createTestDb>;
	let now: Date;
	let vault: Vault;
	let respond: (request: FakeRequest) => Response | Promise<Response>;
	let internet: ReturnType<typeof fakeInternet>;

	beforeEach(() => {
		db = createTestDb();
		now = new Date("2026-06-15T12:00:00Z");
		vault = createVault({ key: KEY_A });
		respond = answerAll;
		internet = fakeInternet((request) => respond(request));
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		addBudget("b1");
	});

	function addBudget(id: string, currency = "USD") {
		db.insert(schema.budget)
			.values({ id, name: id, currency, createdBy: "owner" })
			.run();
	}

	const clock = () => now;
	const resolvers = () =>
		createInvestmentValuationResolvers(db, { now: clock });
	const fx = () =>
		new FxRateService(db, {
			instanceFrankfurterBaseUrl: () => "https://api.frankfurter.dev",
			fetchDeps: internet.deps,
			now: clock,
		});
	const refresher = () =>
		new PriceRefreshService(db, {
			vault: () => vault,
			fxRates: fx(),
			fetchDeps: internet.deps,
			now: clock,
		});
	const settings = () =>
		new MarketDataSettingsService(db, {
			instanceFrankfurterBaseUrl: () => "https://api.frankfurter.dev",
			vault: () => vault,
			now: clock,
		});
	const accounts = () => new AccountService(db, resolvers(), fx(), clock);
	const investments = () =>
		new InvestmentService(db, {
			resolvers: resolvers(),
			fxRates: fx(),
			now: clock,
		});
	const netWorth = async (start: string, end = start, budgetId = "b1") =>
		(
			await new ReportService(db, resolvers(), fx()).getNetWorth(
				budgetId,
				monthsReportPeriod(start, end),
			)
		).points.map((point) => point.netWorth);
	const snapshots = (accountId: string, budgetId = "b1") =>
		new AccountBalanceSnapshotService(db)
			.list(budgetId, accountId)
			.map(({ date, balance, source }) => ({ date, balance, source }));

	function configure(
		provider: MarketDataProviderId,
		apiKey: string = TIINGO_KEY,
		budgetId = "b1",
	) {
		settings().updateProvider(budgetId, provider, { apiKey }, "owner");
	}

	function addAccount(
		name: string,
		{
			budgetId = "b1",
			...input
		}: {
			budgetId?: string;
			valuationMode?: "holdings" | "balance_only";
			openingBalance?: number;
			cashSettlementBalance?: number;
		} = {},
	) {
		return accounts().create(
			budgetId,
			{ name, type: "inv_brokerage", openingDate: "2026-01-01", ...input },
			"editor",
		).id;
	}

	/** Written directly, as an import would, so adding it requests nothing. */
	function addHolding(
		accountId: string,
		symbol: string,
		{
			quantity = "1",
			assetClass = "us_equity",
			quoteCurrency = "USD",
			manualPrice,
		}: {
			quantity?: string;
			assetClass?: InvestmentAssetClass;
			quoteCurrency?: string;
			manualPrice?: number;
		} = {},
	) {
		const id = `${accountId}:${symbol}`;
		db.insert(schema.investmentHolding)
			.values({
				id,
				accountId,
				symbol,
				name: symbol,
				assetClass,
				quantity,
				quoteCurrency,
				pricingSource: manualPrice === undefined ? "market" : "manual",
				manualPrice: manualPrice ?? null,
			})
			.run();
		return id;
	}

	const requestsTo = (host: string) =>
		internet.requests.filter(({ url }) => url.host === host);
	const requestedTickers = () =>
		requestsTo("api.tiingo.com").map(({ url }) => url.pathname.split("/")[3]);

	async function refusal(promise: Promise<unknown>): Promise<ServiceError> {
		const error = await promise.then(
			() => null,
			(caught: unknown) => caught,
		);
		expect(error).toBeInstanceOf(ServiceError);
		return error as ServiceError;
	}

	it("satisfies the worked acceptance example: dedup, manual override, Balance Only exclusion, FX and Net Worth snapshots", async () => {
		configure("tiingo");
		configure("coingecko_demo", "cg-key");
		const a = addAccount("A");
		addHolding(a, "AAPL", { quantity: "10" });
		const sap = addHolding(a, "SAP", { quantity: "2", quoteCurrency: "EUR" });
		const fund = addHolding(a, "PRIVATE_FUND", {
			quantity: "4",
			manualPrice: 5_000,
		});
		const b = addAccount("B");
		addHolding(b, "AAPL", { quantity: "1.5" });
		addHolding(b, "BTC", { quantity: "0.1", assetClass: "crypto" });
		const c = addAccount("C", {
			valuationMode: "balance_only",
			openingBalance: 200_000,
		});
		addHolding(c, "MSFT", { quantity: "3" });
		const before = rowCounts(db);

		const result = await refresher().refreshNow("b1", "editor");

		expect(result).toEqual({
			started: true,
			fetchedCount: 3,
			unpricedSymbols: [],
			providerErrors: [],
		});
		// AAPL once for A and B; never the manual fund or C's MSFT.
		expect(requestedTickers().sort()).toEqual(["AAPL", "SAP"]);
		expect(
			requestsTo("api.coingecko.com").map(({ url }) =>
				url.searchParams.get("symbols"),
			),
		).toEqual(["btc"]);
		expect(
			requestsTo("api.frankfurter.dev").map(({ url }) =>
				url.searchParams.get("base"),
			),
		).toEqual(["EUR"]);

		const detail = await investments().getAccountDetail("b1", a);
		// Tiingo quotes SAP's US listing at $220; the holding is kept in EUR, so
		// at EUR→USD 1.10 its price is €200.00, and 2 shares are worth $440.00.
		expect(detail.holdings.find((h) => h.id === sap)).toMatchObject({
			effectivePrice: 20_000,
			fxRate: "1.1",
			marketValue: 44_000,
		});
		expect(detail.holdings.find((h) => h.id === fund)).toMatchObject({
			pricingSource: "manual",
			manualPrice: 5_000,
			effectivePrice: 5_000,
			marketValue: 20_000,
		});

		// A: 10 × $200 + $440 + 4 × $50. B: 1.5 × $200 + 0.1 × $65,000.
		const day = { date: "2026-06-15", source: "valuation" };
		expect(snapshots(a)).toEqual([{ ...day, balance: 264_000 }]);
		expect(snapshots(b)).toEqual([{ ...day, balance: 680_000 }]);
		expect(snapshots(c)).toEqual([]);
		expect(await netWorth("2026-06")).toEqual([264_000 + 680_000 + 200_000]);

		const after = rowCounts(db);
		expect(after.transaction).toBe(before.transaction);
		expect(after.market_price_cache).toBe(3);
	});

	it("fetches nothing again for symbols already cached that day", async () => {
		configure("tiingo");
		const a = addAccount("A");
		addHolding(a, "AAPL");
		await refresher().refreshNow("b1", "owner");
		expect(requestedTickers()).toEqual(["AAPL"]);

		now = new Date(now.getTime() + minutes(10));
		addHolding(a, "MSFT");
		const second = await refresher().refreshNow("b1", "owner");

		expect(second.fetchedCount).toBe(1);
		expect(requestedTickers()).toEqual(["AAPL", "MSFT"]);
		// The day's snapshot follows the new valuation instead of adding a row.
		expect(snapshots(a)).toEqual([
			{ date: "2026-06-15", balance: 60_000, source: "valuation" },
		]);

		now = new Date("2026-06-16T12:00:00Z");
		await refresher().refreshNow("b1", "owner");
		expect(requestedTickers().slice(2).sort()).toEqual(["AAPL", "MSFT"]);
		expect(snapshots(a)).toHaveLength(2);
	});

	it("values a holding from a price in its own currency through the budget's FX rate", async () => {
		configure("twelve_data", "td-key");
		respond = (request) =>
			request.url.host === "api.twelvedata.com"
				? Response.json(twelveDataEod("SAP:XETR", "100", "EUR"))
				: answerAll(request);
		const a = addAccount("A");
		addHolding(a, "SAP:XETR", { quantity: "2.5", quoteCurrency: "EUR" });

		await refresher().refreshNow("b1", "owner");

		// 2.5 × €100.00 × 1.10
		expect(snapshots(a)[0].balance).toBe(27_500);
	});

	it("caches the FX rate of the currency a provider quotes in, not only the holding's", async () => {
		addBudget("b-eur", "EUR");
		configure("tiingo", TIINGO_KEY, "b-eur");
		const a = addAccount("Euro Depot", { budgetId: "b-eur" });
		addHolding(a, "AAPL", { quantity: "2", quoteCurrency: "EUR" });

		await refresher().refreshNow("b-eur", "owner");

		// 2 × $200.00 × 0.9
		expect(snapshots(a, "b-eur")[0].balance).toBe(36_000);
	});

	it("falls back on a synced Holding's institution price, without reporting its symbol as unpriced", async () => {
		configure("tiingo");
		const a = addAccount("A");
		const synced = addHolding(a, "FUNDX", { quantity: "2" });
		db.update(schema.investmentHolding)
			.set({ externalHoldingId: "sec-fundx" })
			.where(eq(schema.investmentHolding.id, synced))
			.run();
		cacheInstitutionPrice(db, {
			provider: "plaid",
			externalHoldingId: "sec-fundx",
			symbol: "FUNDX",
			assetClass: "us_equity",
			price: "30",
			currency: "USD",
			asOf: "2026-06-12",
			today: "2026-06-15",
			fetchedAt: now,
		});

		const result = await refresher().refreshNow("b1", "owner");
		expect(requestedTickers()).toEqual(["FUNDX"]);
		expect(result.unpricedSymbols).toEqual([]);
		expect(snapshots(a)[0].balance).toBe(6_000);

		now = new Date(now.getTime() + minutes(10));
		addHolding(addAccount("B"), "FUNDX");
		const mixed = await refresher().refreshNow("b1", "owner");
		expect(mixed.unpricedSymbols).toEqual(["FUNDX"]);
	});

	it("keeps full precision for a coin worth less than a cent", async () => {
		configure("coingecko_demo", "cg-key");
		respond = ({ url }) =>
			url.host === "api.coingecko.com"
				? Response.json([coinGeckoCoin("pepe", 1.234e-5)])
				: new Response("not found", { status: 404 });
		const a = addAccount("A");
		addHolding(a, "PEPE", { quantity: "10000000", assetClass: "crypto" });

		await refresher().refreshNow("b1", "owner");

		expect(snapshots(a)[0].balance).toBe(12_340);
	});

	it("asks the next equity provider for what the first one does not list", async () => {
		configure("tiingo");
		configure("twelve_data", "td-key");
		respond = (request) =>
			request.url.host === "api.twelvedata.com"
				? Response.json({
						"TRP:TSX": twelveDataEod("TRP", "90"),
						NOPE: { code: 404, message: "not found", status: "error" },
					})
				: answerAll(request);
		const a = addAccount("A");
		addHolding(a, "AAPL");
		addHolding(a, "TRP:TSX");
		addHolding(a, "NOPE");

		const result = await refresher().refreshNow("b1", "owner");

		expect(result.fetchedCount).toBe(2);
		expect(
			requestsTo("api.twelvedata.com").map(({ url }) =>
				url.searchParams.get("symbol"),
			),
		).toEqual(["NOPE,TRP:TSX"]);
		expect(result.unpricedSymbols).toEqual(["NOPE"]);
	});

	it("asks the global provider first for a symbol held only in another currency", async () => {
		configure("tiingo");
		configure("twelve_data", "td-key");
		respond = (request) =>
			request.url.host === "api.twelvedata.com"
				? Response.json(twelveDataEod("SAP", "200", "EUR"))
				: answerAll(request);
		const a = addAccount("A");
		addHolding(a, "SAP", { quoteCurrency: "EUR" });
		addHolding(a, "AAPL");

		await refresher().refreshNow("b1", "owner");

		expect(requestedTickers()).toEqual(["AAPL"]);
		// €200.00 × 1.10 + $200.00
		expect(snapshots(a)[0].balance).toBe(42_000);
	});

	it("skips disabled providers and closed accounts, and still snapshots manual prices", async () => {
		configure("tiingo");
		settings().updateProvider("b1", "tiingo", { enabled: false }, "owner");
		const a = addAccount("A");
		addHolding(a, "AAPL");
		addHolding(a, "FUND", { manualPrice: 5_000 });
		const closed = addAccount("Closed");
		addHolding(closed, "FUND", { manualPrice: 100 });
		db.update(schema.financialAccount)
			.set({ closed: true })
			.where(eq(schema.financialAccount.id, closed))
			.run();

		const result = await refresher().refreshNow("b1", "owner");

		expect(internet.requests).toEqual([]);
		expect(result.unpricedSymbols).toEqual(["AAPL"]);
		expect(snapshots(a)[0].balance).toBe(5_000);
		expect(snapshots(closed)).toEqual([]);
	});

	it("records each provider's refresh time and error, never the key", async () => {
		configure("tiingo");
		configure("coingecko_demo", "cg-key");
		respond = (request) =>
			request.url.host === "api.tiingo.com"
				? Response.json({ detail: TIINGO_KEY }, { status: 401 })
				: answerAll(request);
		const a = addAccount("A");
		addHolding(a, "AAPL");
		addHolding(a, "BTC", { assetClass: "crypto" });

		const result = await refresher().refreshNow("b1", "owner");

		const view = settings().get("b1", "viewer");
		const [tiingo, , coingecko] = view.providers;
		expect(tiingo).toMatchObject({
			lastRefreshAt: null,
			lastError: expect.stringContaining("rejected the API key"),
		});
		expect(coingecko).toMatchObject({
			lastRefreshAt: now.toISOString(),
			lastError: null,
		});
		expect(result.providerErrors.map((e) => e.provider)).toEqual(["tiingo"]);
		expect(JSON.stringify([result, view])).not.toContain(TIINGO_KEY);
	});

	it("keeps valuing from the last cached price when a provider is down", async () => {
		configure("tiingo");
		const a = addAccount("A");
		addHolding(a, "AAPL");
		await refresher().refreshNow("b1", "owner");

		now = new Date("2026-06-16T12:00:00Z");
		respond = () => new Response("down", { status: 503 });
		await refresher().refreshNow("b1", "owner");

		expect(snapshots(a).map((s) => s.balance)).toEqual([20_000, 20_000]);
		// Nothing new arrived, so prices were last updated the day before.
		expect(settings().get("b1", "owner").refresh.lastRefreshedAt).toBe(
			"2026-06-15T12:00:00.000Z",
		);
	});

	describe("the credential vault", () => {
		it("opens a key sealed under a retired encryption key", async () => {
			configure("tiingo");
			addHolding(addAccount("A"), "AAPL");
			vault = createVault({ key: KEY_B, previousKeys: [KEY_A] });

			await refresher().refreshNow("b1", "owner");

			expect(requestsTo("api.tiingo.com")[0].headers.get("authorization")).toBe(
				`Token ${TIINGO_KEY}`,
			);
		});

		it.each([
			[
				"the encryption key was replaced",
				() => createVault({ key: KEY_B }),
				"Enter the API key again",
			],
			[
				"the encryption key is missing",
				() => createVault({}),
				"encryption key is not set up",
			],
		])("says what to fix when %s", async (_label, next, message) => {
			configure("tiingo");
			addHolding(addAccount("A"), "AAPL");
			vault = next();

			const result = await refresher().refreshNow("b1", "owner");

			expect(internet.requests).toEqual([]);
			expect(result.providerErrors).toEqual([
				{
					provider: "tiingo",
					message: expect.stringContaining(message),
				},
			]);
		});
	});

	describe("Refresh Prices", () => {
		it("refuses a second refresh within the cooldown with 429 and Retry-After", async () => {
			configure("tiingo");
			addHolding(addAccount("A"), "AAPL");
			await refresher().refreshNow("b1", "owner");

			now = new Date(now.getTime() + minutes(1));
			const error = await refusal(refresher().refreshNow("b1", "editor"));

			const left = REFRESH_PRICES_COOLDOWN_SECONDS - 60;
			expect(error.status).toBe(429);
			expect(error.headers).toEqual({ "Retry-After": String(left) });
			expect(error.details).toEqual({ retryAfterSeconds: left });
			expect(settings().get("b1", "viewer").refresh).toEqual({
				lastRefreshedAt: "2026-06-15T12:00:00.000Z",
				retryAfterSeconds: left,
			});

			now = new Date(now.getTime() + left * 1000);
			await expect(
				refresher().refreshNow("b1", "editor"),
			).resolves.toMatchObject({ started: true });
		});

		it("cools down each budget on its own", async () => {
			addBudget("b2");
			await refresher().refreshNow("b1", "owner");
			await expect(
				refresher().refreshNow("b2", "owner"),
			).resolves.toMatchObject({ started: true });
		});

		it.each<[BudgetRole, boolean]>([
			["owner", true],
			["editor", true],
			["viewer", false],
		])("%s may refresh: %s", async (role, allowed) => {
			configure("tiingo");
			addHolding(addAccount("A"), "AAPL");
			if (allowed) {
				await refresher().refreshNow("b1", role);
				expect(requestedTickers()).toEqual(["AAPL"]);
			} else {
				const error = await refusal(refresher().refreshNow("b1", role));
				expect(error.status).toBe(403);
				expect(internet.requests).toEqual([]);
			}
		});
	});

	describe("the daily schedule", () => {
		it("refreshes each budget once a day, on its own calendar", async () => {
			configure("tiingo");
			addHolding(addAccount("A"), "AAPL");

			expect(await refresher().refreshDue()).toEqual(["b1"]);
			now = new Date("2026-06-15T23:59:00Z");
			expect(await refresher().refreshDue()).toEqual([]);
			now = new Date("2026-06-16T00:01:00Z");
			expect(await refresher().refreshDue()).toEqual(["b1"]);

			expect(requestedTickers()).toEqual(["AAPL", "AAPL"]);
		});

		it("ignores budgets with no open Holdings-mode account", async () => {
			addAccount("C", { valuationMode: "balance_only" });
			expect(await refresher().refreshDue()).toEqual([]);
		});

		it("fetches a symbol two budgets hold only once", async () => {
			addBudget("b2");
			configure("tiingo");
			configure("tiingo", "another-key", "b2");
			addHolding(addAccount("A"), "AAPL");
			addHolding(addAccount("B", { budgetId: "b2" }), "AAPL");

			expect((await refresher().refreshDue()).sort()).toEqual(["b1", "b2"]);

			expect(requestedTickers()).toEqual(["AAPL"]);
		});

		it("does not fetch twice when two processes tick at the same moment", async () => {
			configure("tiingo");
			addHolding(addAccount("A"), "AAPL");

			const runs = await Promise.all([
				refresher().refreshDue(),
				refresher().refreshDue(),
			]);

			expect(runs.flat()).toEqual(["b1"]);
			expect(requestedTickers()).toEqual(["AAPL"]);
		});

		it("answers a manual refresh that finds one running without using the cooldown", async () => {
			configure("tiingo");
			addHolding(addAccount("A"), "AAPL");

			const [scheduled, manual] = await Promise.all([
				refresher().refreshDue(),
				refresher().refreshNow("b1", "owner"),
			]);

			expect(scheduled).toEqual(["b1"]);
			expect(manual.started).toBe(false);
			await expect(
				refresher().refreshNow("b1", "owner"),
			).resolves.toMatchObject({ started: true });
		});

		it("retries after a failure with a growing delay, fetching only what is missing", async () => {
			configure("tiingo");
			addHolding(addAccount("A"), "AAPL");
			respond = () => new Response("down", { status: 503 });
			await refresher().refreshDue();

			now = new Date(now.getTime() + minutes(14));
			expect(await refresher().refreshDue()).toEqual([]);
			now = new Date(now.getTime() + minutes(1));
			expect(await refresher().refreshDue()).toEqual(["b1"]);
			now = new Date(now.getTime() + minutes(15));
			expect(await refresher().refreshDue()).toEqual([]);

			respond = answerAll;
			now = new Date(now.getTime() + minutes(15));
			expect(await refresher().refreshDue()).toEqual(["b1"]);
			expect(settings().get("b1", "owner").providers[0].lastError).toBeNull();
			now = new Date(now.getTime() + minutes(60));
			expect(await refresher().refreshDue()).toEqual([]);
		});

		it("keeps refreshing other budgets when one fails unexpectedly", async () => {
			const error = vi.spyOn(console, "error").mockImplementation(() => {});
			addBudget("b2");
			// Overflows the safe integer range when valued.
			addHolding(addAccount("A"), "HUGE", {
				quantity: "999999999999999999",
				manualPrice: 1_000_000,
			});
			const b = addAccount("B", { budgetId: "b2" });
			addHolding(b, "FUND", { manualPrice: 5_000 });

			await refresher().refreshDue();

			expect(snapshots(b, "b2")).toHaveLength(1);
			expect(error).toHaveBeenCalledWith(
				expect.stringContaining("b1"),
				expect.any(String),
			);
		});

		it("runs in process only when the instance's sync scheduler is enabled", async () => {
			vi.useFakeTimers();
			try {
				addHolding(addAccount("A"), "FUND", { manualPrice: 5_000 });
				const service = refresher();
				const refreshDue = vi.spyOn(service, "refreshDue");

				expect(startPriceRefreshSchedulerIfEnabled(service, false)).toBeNull();
				await vi.advanceTimersByTimeAsync(minutes(5));
				expect(refreshDue).not.toHaveBeenCalled();

				const stop = startPriceRefreshSchedulerIfEnabled(service, true);
				await vi.advanceTimersByTimeAsync(minutes(1));
				expect(refreshDue).toHaveBeenCalledTimes(1);
				stop?.();
				await vi.advanceTimersByTimeAsync(minutes(5));
				expect(refreshDue).toHaveBeenCalledTimes(1);
			} finally {
				vi.useRealTimers();
			}
		});
	});

	describe("Net Worth", () => {
		it("takes each month's balance from the latest snapshot on or before its end", async () => {
			const a = addAccount("A", { openingBalance: 77_700 });
			addHolding(a, "FUND", { manualPrice: 50_000 });
			const write = (date: string, balance: number) =>
				new AccountBalanceSnapshotService(db).upsert(
					"b1",
					a,
					{ date, balance, source: "valuation" },
					"editor",
				);
			write("2026-02-10", 10_000);
			write("2026-02-28", 20_000);
			write("2026-04-30", 30_000);
			write("2026-05-01", 40_000);

			// January has no snapshot yet, so it falls back to the live valuation;
			// March carries February's forward. The ledger's $777.00 never counts.
			expect(await netWorth("2026-01", "2026-05")).toEqual([
				50_000, 20_000, 20_000, 30_000, 40_000,
			]);
			// A snapshot from before the range still counts.
			expect(await netWorth("2026-03")).toEqual([20_000]);
		});

		it("counts an emptied and closed account as nothing from the month it closed", async () => {
			const a = addAccount("A");
			const fund = addHolding(a, "FUND", { manualPrice: 1_000_000 });
			now = new Date("2026-05-20T12:00:00Z");
			await refresher().refreshDue();
			now = new Date("2026-06-15T12:00:00Z");
			await refresher().refreshDue();
			expect(await netWorth("2026-05", "2026-06")).toEqual([
				1_000_000, 1_000_000,
			]);

			investments().deleteHolding("b1", a, fund, "editor");
			accounts().update("b1", a, { closed: true }, "editor");
			now = new Date("2026-06-16T12:00:00Z");
			await refresher().refreshDue();

			expect(snapshots(a)[0]).toEqual({
				date: "2026-06-15",
				balance: 0,
				source: "valuation",
			});
			expect(await netWorth("2026-05", "2026-08")).toEqual([
				1_000_000, 0, 0, 0,
			]);
		});

		it("records the final value of an account closed with Holdings, once", async () => {
			const a = addAccount("A", { cashSettlementBalance: 2_500 });
			addHolding(a, "FUND", { manualPrice: 5_000 });

			accounts().update("b1", a, { closed: true }, "editor");
			now = new Date("2026-06-20T12:00:00Z");
			accounts().update("b1", a, { closed: true, name: "Old" }, "editor");

			expect(snapshots(a)).toEqual([
				{ date: "2026-06-15", balance: 7_500, source: "valuation" },
			]);
		});

		it("records no valuation when a Balance Only account closes, but does when it then switches to Holdings", async () => {
			const a = addAccount("A", { openingBalance: 200_000 });
			const fund = addHolding(a, "FUND", { manualPrice: 1_000_000 });
			await refresher().refreshNow("b1", "owner");
			investments().deleteHolding("b1", a, fund, "editor");
			now = new Date("2026-06-16T12:00:00Z");
			const setMode = (valuationMode: "holdings" | "balance_only") =>
				investments().updateAccountSettings(
					"b1",
					a,
					{ valuationMode },
					"editor",
				);
			await setMode("balance_only");
			const setClosed = (closed: boolean) =>
				accounts().update("b1", a, { closed }, "editor");
			setClosed(true);
			expect(snapshots(a)).toHaveLength(1);
			// It closed before June ended, so June leaves it out until it reopens,
			// and then carries the value recorded while it was valued from Holdings.
			expect(await netWorth("2026-06")).toEqual([0]);
			setClosed(false);
			expect(await netWorth("2026-06")).toEqual([1_000_000]);

			setClosed(true);
			await setMode("holdings");
			setClosed(false);
			expect(await netWorth("2026-06")).toEqual([0]);
		});

		it("reads the snapshots of Balance Only accounts too", async () => {
			const c = addAccount("C", {
				valuationMode: "balance_only",
				openingBalance: 200_000,
			});
			new AccountBalanceSnapshotService(db).upsert(
				"b1",
				c,
				{ date: "2026-06-01", balance: 1, source: "valuation" },
				"editor",
			);
			expect(await netWorth("2026-05", "2026-06")).toEqual([200_000, 1]);
		});
	});
});
