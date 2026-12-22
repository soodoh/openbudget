import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { BankAccountLinkService } from "@/lib/bank-sync/account-link-service";
import { listBankConnections } from "@/lib/bank-sync/bank-connection-service";
import { syncConnection } from "@/lib/bank-sync/sync-scheduler";
import type { ProviderHolding } from "@/lib/bank-sync/types";
import { BankSyncProviderError } from "@/lib/bank-sync/types";
import type { HoldingDto } from "@/lib/contracts/investments";
import { createVault, type Vault } from "@/lib/crypto/vault";
import { AccountBalanceSnapshotService } from "@/lib/services/account-balance-snapshot-service";
import { AccountService } from "@/lib/services/account-service";
import { InvestmentService } from "@/lib/services/investment-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { testConfig } from "../../test-config";
import { createTestDb } from "../../test-utils";
import {
	fakeProvider,
	providerAccount,
	providerHolding,
	providerTransaction,
} from "./fake-provider";

vi.mock("@/server/config", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/server/config")>()),
	getConfig: () => testConfig(),
}));

const KEY = "q6iY8wF0r5bJ1m4v2Zs7Tn9cXeL3dKpQhRjUoGaWbEY=";
const DEC_7 = new Date("2025-12-07T15:00:00Z");

describe("Holdings sync", () => {
	let db: ReturnType<typeof createTestDb>;
	let vault: Vault;
	let bank: ReturnType<typeof fakeProvider>;
	let now: Date;
	let links: BankAccountLinkService;
	let accounts: AccountService;
	let investments: InvestmentService;
	let ledger: TransactionService;
	let snapshots: AccountBalanceSnapshotService;
	const refreshedCurrencies: string[][] = [];

	/** Records the currencies a sync asks for and caches EUR at 1.10. */
	const fxRates = {
		async refreshBudgetRates(
			_budgetId: string,
			currencies: readonly string[] = [],
		) {
			refreshedCurrencies.push([...currencies]);
			if (!currencies.includes("EUR")) return;
			db.insert(schema.fxRateCache)
				.values({
					id: "eur",
					customFrankfurterBaseUrl: "",
					baseCurrency: "EUR",
					quoteCurrency: "USD",
					rateDate: "2025-12-07",
					rate: "1.1",
					source: "frankfurter",
				})
				.onConflictDoNothing()
				.run();
		},
	};
	const deps = () => ({
		vault: () => vault,
		resolveProvider: () => bank.provider,
		fxRates,
	});

	beforeEach(() => {
		refreshedCurrencies.length = 0;
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(schema.budget)
			.values({ id: "budget", name: "Household", createdBy: "owner" })
			.run();
		vault = createVault({ key: KEY });
		const external = ["BROKERAGE", "CHK"].map((externalAccountId) =>
			providerAccount({ externalAccountId, name: externalAccountId }),
		);
		db.insert(schema.bankConnection)
			.values({
				id: "connection",
				budgetId: "budget",
				provider: "plaid",
				displayName: "Plaid (Vanguard)",
				encryptedCredentials: vault.seal("plaid-credentials"),
				externalAccounts: external.map(
					({ availableBalance: _, ...account }) => account,
				),
			})
			.run();
		bank = fakeProvider({
			accounts: external,
			holdings: { accounts: [], holdings: [] },
		});
		now = DEC_7;
		links = new BankAccountLinkService(db, { ...deps(), now: () => now });
		accounts = new AccountService(db);
		investments = new InvestmentService(db, { fxRates, now: () => now });
		ledger = new TransactionService(db);
		snapshots = new AccountBalanceSnapshotService(db);
	});

	function reportBalance(externalAccountId: string, balance: number) {
		bank.state.accounts = bank.state.accounts.map((account) =>
			account.externalAccountId === externalAccountId
				? { ...account, balance }
				: account,
		);
	}

	function reportHoldings(
		holdings: Partial<ProviderHolding>[],
		cashSettlementBalance = 0,
	) {
		bank.state.holdings = {
			accounts: [
				{
					externalAccountId: "BROKERAGE",
					currency: "USD",
					cashSettlementBalance,
				},
			],
			holdings: holdings.map(providerHolding),
		};
	}

	const createBrokerage = () =>
		accounts.create(
			"budget",
			{ name: "Brokerage", type: "inv_brokerage" },
			"owner",
		).id;

	async function linkBrokerage(
		accountId: string,
		syncMode?: "transactions_and_balance",
	) {
		const { links: created } = await links.link(
			"budget",
			"connection",
			"owner",
			{
				links: [
					{
						externalAccountId: "BROKERAGE",
						target: { kind: "existing", accountId },
						syncMode,
					},
				],
			},
		);
		return created[0];
	}

	const sync = () =>
		syncConnection(db, "connection", { clock: () => now, deps: deps() });
	const syncOk = async () => {
		expect((await sync()).status).toBe("synced");
	};
	const detail = (accountId: string) =>
		investments.getAccountDetail("budget", accountId);
	const holdingOf = async (accountId: string, name: string) => {
		const found = (await detail(accountId)).holdings.find(
			(holding) => holding.symbol === name || holding.name === name,
		);
		if (!found) throw new Error(`Expected a Holding ${name}`);
		return found;
	};
	const ledgerRows = (accountId: string) =>
		ledger.list("budget", { accountId }).transactions;
	const connection = () => listBankConnections(db, "budget")[0];
	/** What identifies and values a Holding, without row timestamps. */
	const stored = (holdings: HoldingDto[]) =>
		holdings.map(({ createdAt: _c, updatedAt: _u, ...holding }) => holding);

	it("worked example: reconciles synced Holdings, keeps the manual Holding and the manual price override, and Balance Only leaves every Holding alone", async () => {
		const accountId = createBrokerage();
		reportHoldings([
			{ externalHoldingId: "sec-vti", symbol: "VTI", quantity: "10" },
			{ externalHoldingId: "sec-bnd", symbol: "BND", quantity: "5" },
		]);
		await linkBrokerage(accountId);
		const vti = await holdingOf(accountId, "VTI");
		await investments.updateHolding(
			"budget",
			accountId,
			vti.id,
			{ pricingSource: "manual", manualPrice: 25_000 },
			"owner",
		);
		const privateEquity = await investments.createHolding(
			"budget",
			accountId,
			{
				symbol: "PRIVATE_EQUITY",
				name: "Private Equity",
				quantity: "1",
				pricingSource: "manual",
				manualPrice: 500_000,
			},
			"owner",
		);

		reportHoldings(
			[
				{
					externalHoldingId: "sec-vti",
					symbol: "VTI",
					quantity: "12.5",
					averageCostBasis: 22_000,
				},
				{
					externalHoldingId: "sec-vxus",
					symbol: "VXUS",
					name: "Vanguard Total International Stock ETF",
					assetClass: "intl_equity",
					quantity: "20",
					institutionPrice: "60",
				},
			],
			15_000,
		);
		await syncOk();

		const synced = await detail(accountId);
		expect(synced.holdings).toEqual([
			expect.objectContaining({
				...privateEquity,
				externalHoldingId: null,
				quantity: "1",
				manualPrice: 500_000,
			}),
			expect.objectContaining({
				id: vti.id,
				externalHoldingId: "sec-vti",
				quantity: "12.5",
				averageCostBasis: 22_000,
				pricingSource: "manual",
				manualPrice: 25_000,
			}),
			expect.objectContaining({
				externalHoldingId: "sec-vxus",
				symbol: "VXUS",
				quantity: "20",
				pricingSource: "market",
				manualPrice: null,
				effectivePrice: 6_000,
				marketValue: 120_000,
			}),
		]);
		expect(synced.cashSettlementBalance).toBe(15_000);
		// $5,000.00 + 12.5 × $250.00 + 20 × $60.00 + $150.00 cash.
		expect(synced.account.workingBalance).toBe(947_500);
		expect(snapshots.list("budget", accountId)).toEqual([
			expect.objectContaining({
				date: "2025-12-07",
				balance: 947_500,
				source: "sync",
			}),
		]);
		expect(ledgerRows(accountId)).toEqual([]);

		await investments.updateAccountSettings(
			"budget",
			accountId,
			{ valuationMode: "balance_only" },
			"owner",
		);
		now = new Date("2025-12-08T15:00:00Z");
		reportBalance("BROKERAGE", 1_200_000);
		reportHoldings([], 0);
		await syncOk();

		const balanceOnly = await detail(accountId);
		expect(stored(balanceOnly.holdings)).toEqual(stored(synced.holdings));
		expect(balanceOnly.cashSettlementBalance).toBe(15_000);
		expect(balanceOnly.account.workingBalance).toBe(1_200_000);
		expect(ledgerRows(accountId)).toEqual([
			expect.objectContaining({
				payeeName: "Balance Sync Adjustment",
				amount: 1_200_000,
			}),
		]);
		expect(snapshots.list("budget", accountId)).toEqual([
			expect.objectContaining({
				date: "2025-12-08",
				balance: 1_200_000,
				source: "sync",
			}),
			expect.objectContaining({ date: "2025-12-07", balance: 947_500 }),
		]);
	});

	it("repeating a sync changes nothing, and a later one follows quantities and cost basis", async () => {
		const accountId = createBrokerage();
		reportHoldings(
			[
				{ quantity: "0.123456789012345678", averageCostBasis: 20_000 },
				{
					externalHoldingId: "sec-btc",
					symbol: "BTC",
					name: "Bitcoin",
					assetClass: "crypto",
					quantity: "0.00000001",
					averageCostBasis: 6_000_000,
				},
			],
			2_500,
		);
		await linkBrokerage(accountId);
		const first = await detail(accountId);
		expect(
			first.holdings.map(({ symbol, quantity }) => ({ symbol, quantity })),
		).toEqual([
			{ symbol: "BTC", quantity: "0.00000001" },
			{ symbol: "VTI", quantity: "0.123456789012345678" },
		]);

		await syncOk();
		expect(stored((await detail(accountId)).holdings)).toEqual(
			stored(first.holdings),
		);
		expect(snapshots.list("budget", accountId)).toHaveLength(1);

		reportHoldings([{ quantity: "2", averageCostBasis: 21_000 }]);
		await syncOk();
		const later = await detail(accountId);
		expect(later.holdings).toEqual([
			expect.objectContaining({
				id: first.holdings[1].id,
				quantity: "2",
				averageCostBasis: 21_000,
			}),
		]);
		expect(later.cashSettlementBalance).toBe(0);
	});

	it("removes every synced Holding once the bank reports none, and keeps an average cost the bank does not report", async () => {
		const accountId = createBrokerage();
		reportHoldings([{}]);
		await linkBrokerage(accountId);
		const vti = await holdingOf(accountId, "VTI");
		await investments.updateHolding(
			"budget",
			accountId,
			vti.id,
			{ averageCostBasis: 19_000 },
			"owner",
		);
		await syncOk();
		expect((await holdingOf(accountId, "VTI")).averageCostBasis).toBe(19_000);

		reportHoldings([], 300_000);
		await syncOk();
		const sold = await detail(accountId);
		expect(sold.holdings).toEqual([]);
		expect(sold.account.workingBalance).toBe(300_000);
	});

	describe("institution prices", () => {
		const priced = {
			institutionPrice: "60",
			institutionPriceAsOf: "2025-12-05",
		};
		const cacheMarketPrice = (priceDate: string, closePrice: string) =>
			db
				.insert(schema.marketPriceCache)
				.values({
					id: priceDate,
					symbol: "VTI",
					assetKind: "equity",
					provider: "tiingo",
					priceDate,
					closePrice,
					currency: "USD",
				})
				.run();

		it("value a Holding at full precision, even one without a symbol, and follow later syncs", async () => {
			const accountId = createBrokerage();
			const trust = {
				symbol: null,
				name: "Target 2050 Trust",
				quantity: "1000",
				institutionPrice: "14.5678",
			};
			reportHoldings([trust]);
			await linkBrokerage(accountId);
			expect(
				(await holdingOf(accountId, "Target 2050 Trust")).marketValue,
			).toBe(1_456_780);

			reportHoldings([{ ...trust, institutionPrice: "15" }]);
			await syncOk();
			expect(
				(await holdingOf(accountId, "Target 2050 Trust")).marketValue,
			).toBe(1_500_000);
		});

		it("give way to a Market Data Provider's price at least as recent", async () => {
			const accountId = createBrokerage();
			cacheMarketPrice("2025-12-05", "61");
			reportHoldings([priced]);
			await linkBrokerage(accountId);
			expect((await holdingOf(accountId, "VTI")).effectivePrice).toBe(6_100);

			reportHoldings([{ ...priced, institutionPriceAsOf: "2025-12-06" }]);
			await syncOk();
			expect((await holdingOf(accountId, "VTI")).effectivePrice).toBe(6_000);

			cacheMarketPrice("2025-12-06", "62");
			expect((await holdingOf(accountId, "VTI")).effectivePrice).toBe(6_200);
		});

		it("never price another Holding of the same symbol", async () => {
			const accountId = createBrokerage();
			reportHoldings([priced]);
			await linkBrokerage(accountId);
			const manual = await investments.createHolding(
				"budget",
				accountId,
				{ symbol: "VTI", name: "My own VTI", quantity: "1" },
				"owner",
			);

			expect(manual.priceUnavailable).toBe(true);
			expect(
				(await holdingOf(accountId, "Vanguard Total Stock Market ETF"))
					.effectivePrice,
			).toBe(6_000);
		});
	});

	it("fetches FX rates for foreign Holdings before valuing the day's snapshot", async () => {
		const accountId = createBrokerage();
		reportHoldings([
			{
				symbol: "SAP",
				quantity: "2",
				quoteCurrency: "EUR",
				institutionPrice: "100",
			},
		]);
		await linkBrokerage(accountId);

		expect(refreshedCurrencies[0]).toEqual(["EUR"]);
		expect(snapshots.list("budget", accountId)).toEqual([
			expect.objectContaining({ balance: 22_000, source: "sync" }),
		]);
	});

	it("drops a manual price in the old currency when the bank changes a Holding's currency", async () => {
		const accountId = createBrokerage();
		reportHoldings([{ averageCostBasis: 9_000 }]);
		await linkBrokerage(accountId);
		const vti = await holdingOf(accountId, "VTI");
		await investments.updateHolding(
			"budget",
			accountId,
			vti.id,
			{ pricingSource: "manual", manualPrice: 25_000 },
			"owner",
		);

		reportHoldings([{ quoteCurrency: "EUR", institutionPrice: "100" }]);
		await syncOk();
		expect(await holdingOf(accountId, "VTI")).toMatchObject({
			id: vti.id,
			quoteCurrency: "EUR",
			pricingSource: "market",
			manualPrice: null,
			averageCostBasis: 0,
		});
	});

	it("reports positions it cannot track on the Bank Connection and syncs the rest", async () => {
		const accountId = createBrokerage();
		reportHoldings([
			{},
			{ externalHoldingId: "short", name: "Short TSLA", quantity: "-5" },
			{ externalHoldingId: "coin", name: "Tether", quoteCurrency: "USDT" },
		]);
		await linkBrokerage(accountId);

		expect(
			(await detail(accountId)).holdings.map(({ symbol }) => symbol),
		).toEqual(["VTI"]);
		expect(connection()).toMatchObject({
			status: "active",
			providerErrors: [
				{
					externalAccountId: "BROKERAGE",
					message:
						"Short TSLA was not synced: OpenBudget can't track a short position.",
				},
				{
					externalAccountId: "BROKERAGE",
					message: "Tether was not synced: USDT is not a supported currency.",
				},
			],
		});
	});

	it("imports no transactions into a Holdings-mode account, whatever its Sync Mode, while its siblings import theirs", async () => {
		const accountId = createBrokerage();
		reportHoldings([{ institutionPrice: "60" }]);
		bank.state.transactions.push(
			providerTransaction({
				externalTransactionId: "TRADE",
				externalAccountId: "BROKERAGE",
				date: "2025-12-06",
			}),
			providerTransaction({
				externalTransactionId: "CHK-1",
				externalAccountId: "CHK",
				date: "2025-12-06",
			}),
		);
		await linkBrokerage(accountId, "transactions_and_balance");
		const { links: created } = await links.link(
			"budget",
			"connection",
			"owner",
			{
				links: [
					{
						externalAccountId: "CHK",
						target: { kind: "new", name: "Checking", type: "checking" },
						syncStartDate: "2025-12-01",
					},
				],
			},
		);
		await syncOk();

		expect(ledgerRows(accountId)).toEqual([]);
		expect(
			ledgerRows(created[0].accountId).some(
				(row) => row.externalTransactionId === "CHK-1",
			),
		).toBe(true);
		// Its cursor must not advance past rows nothing imported.
		expect(bank.requests.at(-1)?.transactionAccountIds).toEqual(["CHK"]);
		expect(bank.holdingsRequests.at(-1)?.externalAccountIds).toEqual([
			"BROKERAGE",
		]);
	});

	describe("when the Holdings request fails", () => {
		let accountId: string;
		let before: Awaited<ReturnType<typeof detail>>;

		beforeEach(async () => {
			accountId = createBrokerage();
			reportHoldings([{ institutionPrice: "60" }], 1_000);
			await linkBrokerage(accountId);
			before = await detail(accountId);
			now = new Date("2025-12-08T15:00:00Z");
			reportBalance("BROKERAGE", 999_999);
		});

		it.each([
			["auth", "reconnect_required"],
			["transient", "error"],
		] as const)(
			"with a(n) %s error, marks the connection %s and writes nothing",
			async (kind, status) => {
				bank.state.failHoldingsWith = new BankSyncProviderError(kind, "Broken");
				expect((await sync()).status).toBe("failed");

				expect(connection()).toMatchObject({ status, lastError: "Broken" });
				expect(await detail(accountId)).toEqual(before);
				expect(snapshots.list("budget", accountId)).toHaveLength(1);

				bank.state.failHoldingsWith = null;
				await syncOk();
				expect(connection()).toMatchObject({ status: "active" });
			},
		);

		it("because the bank refuses Holdings, keeps the stored ones, says so, and syncs the rest", async () => {
			bank.state.failHoldingsWith = new BankSyncProviderError(
				"provider",
				"Plaid refused the request (PRODUCTS_NOT_SUPPORTED).",
			);
			await syncOk();

			expect(await detail(accountId)).toEqual(before);
			expect(ledgerRows(accountId)).toEqual([]);
			expect(snapshots.list("budget", accountId)).toHaveLength(1);
			expect(connection()).toMatchObject({
				status: "active",
				providerErrors: [
					{
						message:
							"Holdings were not synced. Plaid refused the request (PRODUCTS_NOT_SUPPORTED).",
					},
				],
			});
		});

		it("because the bank stopped reporting the account, keeps its Holdings", async () => {
			bank.state.accounts = bank.state.accounts.filter(
				({ externalAccountId }) => externalAccountId !== "BROKERAGE",
			);
			bank.holdingsRequests.length = 0;
			await syncOk();

			expect(bank.holdingsRequests).toEqual([]);
			expect(await detail(accountId)).toEqual(before);
		});
	});

	describe("Create New", () => {
		const createLinked = async (syncMode?: "transactions_and_balance") => {
			const { links: created } = await links.link(
				"budget",
				"connection",
				"owner",
				{
					links: [
						{
							externalAccountId: "BROKERAGE",
							target: { kind: "new", name: "IRA", type: "inv_ira" },
							syncMode,
						},
					],
				},
			);
			return detail(created[0].accountId);
		};

		it("values the account from the Holdings the bank reports", async () => {
			reportBalance("BROKERAGE", 61_000);
			reportHoldings([{ institutionPrice: "60" }], 1_000);
			const created = await createLinked();

			expect(created.valuationMode).toBe("holdings");
			expect(created.account.workingBalance).toBe(61_000);
		});

		it("values it from the ledger when the bank refuses Holdings or the Owner imports transactions", async () => {
			reportBalance("BROKERAGE", 61_000);
			bank.state.failHoldingsWith = new BankSyncProviderError(
				"provider",
				"Not supported",
			);
			const refused = await createLinked();
			expect(refused.valuationMode).toBe("balance_only");
			expect(refused.account.workingBalance).toBe(61_000);

			db.delete(schema.bankAccountLink).run();
			bank.state.failHoldingsWith = null;
			reportHoldings([{ institutionPrice: "60" }], 1_000);
			const importing = await createLinked("transactions_and_balance");
			expect(importing.valuationMode).toBe("balance_only");
			expect(importing.account.workingBalance).toBe(61_000);
		});
	});

	it("lets an Editor sync the account and refuses a Viewer with 403", async () => {
		const accountId = createBrokerage();
		reportHoldings([{}]);
		const link = await linkBrokerage(accountId);
		reportHoldings([{ quantity: "11" }]);

		await expect(
			links.syncNow("budget", "connection", "viewer", { linkId: link.id }),
		).rejects.toMatchObject({ status: 403 });
		expect((await holdingOf(accountId, "VTI")).quantity).toBe("10");

		const { completion } = await links.syncNow(
			"budget",
			"connection",
			"editor",
			{ linkId: link.id },
		);
		await completion;
		expect((await holdingOf(accountId, "VTI")).quantity).toBe("11");
	});
});
