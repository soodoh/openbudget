import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { budget, budgetMember, user } from "@/db/schema";
import { monthsReportPeriod } from "@/lib/contracts/report-period";
import {
	fxPairKey,
	type InvestmentValuationResolvers,
} from "@/lib/investments/resolvers";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { InvestmentService } from "@/lib/services/investment-service";
import { ReportService } from "@/lib/services/report-service";
import { createTestDb } from "../test-utils";

/** These tests value from cached FX rates only; fx-rate-service.test.ts covers fetching. */
const noFx = { refreshBudgetRates: async () => {} };

describe("InvestmentService", () => {
	let db: ReturnType<typeof createTestDb>;
	let accounts: AccountService;
	let investments: InvestmentService;

	beforeEach(() => {
		db = createTestDb();
		accounts = new AccountService(db);
		investments = new InvestmentService(db, { fxRates: noFx });
		db.insert(user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(budget)
			.values([
				{
					id: "budget-zb",
					name: "Zero-Based Budget",
					currency: "USD",
					mode: "zero_based",
					createdBy: "owner",
				},
				{
					id: "budget-fc",
					name: "Forecast Budget",
					currency: "USD",
					mode: "forecast",
					createdBy: "owner",
				},
			])
			.run();
	});

	it("satisfies the worked acceptance example for valuation mode switching and exact decimal precision", async () => {
		const crypto = accounts.create(
			"budget-zb",
			{
				name: "Bitcoin Cold Storage",
				type: "inv_crypto",
				openingBalance: 50_000, // $500.00 ledger opening balance
				cashSettlementBalance: 2_500, // $25.00 cash settlement balance
			},
			"editor",
		);

		const createdHolding = await investments.createHolding(
			"budget-zb",
			crypto.id,
			{
				symbol: "btc",
				name: "Bitcoin",
				assetClass: "crypto",
				quantity: "0.12345678",
				averageCostBasis: 6_000_000, // $60,000.00
				quoteCurrency: "USD",
				pricingSource: "manual",
				manualPrice: 8_000_000, // $80,000.00
			},
			"editor",
		);

		expect(createdHolding).toMatchObject({
			symbol: "BTC",
			quantity: "0.12345678",
			effectivePrice: 8_000_000,
			marketValue: 987_654, // $9,876.54
			totalCostBasis: 740_741, // $7,407.41
			unrealizedGainLoss: 246_913, // +$2,469.13
			unrealizedGainLossPercent: "33.33",
			priceUnavailable: false,
			fxUnavailable: false,
		});

		const inHoldingsMode = await investments.getAccountDetail(
			"budget-zb",
			crypto.id,
		);
		expect(inHoldingsMode).toMatchObject({
			valuationMode: "holdings",
			cashSettlementBalance: 2_500,
			ledgerBalance: 50_000,
			holdingsMarketValue: 987_654,
			holdingsValuationTotal: 990_154, // $9,901.54
			totalCostBasis: 740_741,
			unrealizedGainLoss: 246_913,
			unrealizedGainLossPercent: "33.33",
			account: expect.objectContaining({
				workingBalance: 990_154,
				clearedBalance: 990_154,
				unclearedBalance: 0,
			}),
		});
		expect(accounts.getById("budget-zb", crypto.id).workingBalance).toBe(
			990_154,
		);

		// Toggle to Balance Only: workingBalance becomes $500.00 without deleting holdings or cash settlement
		const inBalanceOnly = await investments.updateAccountSettings(
			"budget-zb",
			crypto.id,
			{ valuationMode: "balance_only" },
			"editor",
		);
		expect(inBalanceOnly).toMatchObject({
			valuationMode: "balance_only",
			cashSettlementBalance: 2_500,
			ledgerBalance: 50_000,
			holdingsMarketValue: 987_654,
			account: expect.objectContaining({
				workingBalance: 50_000,
				clearedBalance: 50_000,
				unclearedBalance: 0,
			}),
		});
		expect(inBalanceOnly.holdings).toHaveLength(1);
		expect(inBalanceOnly.holdings[0].id).toBe(createdHolding.id);
		expect(accounts.getById("budget-zb", crypto.id).workingBalance).toBe(
			50_000,
		);

		// Toggle back to Holdings: restores $9,901.54
		const restoredHoldings = await investments.updateAccountSettings(
			"budget-zb",
			crypto.id,
			{ valuationMode: "holdings" },
			"owner",
		);
		expect(restoredHoldings.account.workingBalance).toBe(990_154);
		expect(accounts.getById("budget-zb", crypto.id).workingBalance).toBe(
			990_154,
		);
	});

	it("supports full Holding CRUD for symbol-bearing and custom null-symbol assets, cash settlement updates, and both Budget Modes", async () => {
		const brokerage = accounts.create(
			"budget-fc",
			{ name: "Taxable Brokerage", type: "inv_brokerage" },
			"owner",
		);

		const etf = await investments.createHolding(
			"budget-fc",
			brokerage.id,
			{
				symbol: "VTI",
				name: "Vanguard Total Stock Market ETF",
				assetClass: "us_equity",
				quantity: "12.345678",
				averageCostBasis: 22_000, // $220.00
				pricingSource: "manual",
				manualPrice: 25_000, // $250.00
			},
			"editor",
		);
		const customFund = await investments.createHolding(
			"budget-fc",
			brokerage.id,
			{
				symbol: null,
				name: "Employer Stable Value Fund",
				assetClass: "fixed_income",
				quantity: "100",
				averageCostBasis: 1_000, // $10.00
				pricingSource: "manual",
				manualPrice: 1_050, // $10.50
			},
			"editor",
		);

		expect(etf.marketValue).toBe(308_642); // 12.345678 * 25000 = 308641.95 -> 308642
		expect(etf.totalCostBasis).toBe(271_605); // 12.345678 * 22000 = 271604.916 -> 271605
		expect(customFund.symbol).toBeNull();
		expect(customFund.marketValue).toBe(105_000);

		const updated = await investments.updateHolding(
			"budget-fc",
			brokerage.id,
			customFund.id,
			{ manualPrice: 1_100, name: "Updated Stable Value" },
			"editor",
		);
		expect(updated).toMatchObject({
			name: "Updated Stable Value",
			manualPrice: 1_100,
			marketValue: 110_000,
		});

		const cashUpdated = await investments.updateAccountSettings(
			"budget-fc",
			brokerage.id,
			{ cashSettlementBalance: 15_000 },
			"editor",
		);
		expect(cashUpdated.cashSettlementBalance).toBe(15_000);
		expect(cashUpdated.account.workingBalance).toBe(308_642 + 110_000 + 15_000);

		investments.deleteHolding(
			"budget-fc",
			brokerage.id,
			customFund.id,
			"editor",
		);
		const afterDelete = await investments.getAccountDetail(
			"budget-fc",
			brokerage.id,
		);
		expect(afterDelete.holdings).toHaveLength(1);
		expect(afterDelete.account.workingBalance).toBe(308_642 + 15_000);
	});

	it("rejects a refused create or update (400) and leaves the Holding and account balance unchanged", async () => {
		const brokerage = accounts.create(
			"budget-zb",
			{ name: "Brokerage", type: "inv_brokerage" },
			"owner",
		);
		const vti = await investments.createHolding(
			"budget-zb",
			brokerage.id,
			{
				symbol: "VTI",
				name: "Vanguard Total Stock",
				assetClass: "us_equity",
				quantity: "10",
				averageCostBasis: 12_000,
				quoteCurrency: "USD",
				pricingSource: "manual",
				manualPrice: 15_000, // $150.00
			},
			"editor",
		);
		const before = await investments.getAccountDetail(
			"budget-zb",
			brokerage.id,
		);
		expect(before.account.workingBalance).toBe(150_000);

		await expect(
			investments.createHolding(
				"budget-zb",
				brokerage.id,
				{
					symbol: "AAPL",
					name: "Apple",
					quantity: "1",
					pricingSource: "manual",
					manualPrice: null,
				},
				"editor",
			),
		).rejects.toThrow(
			expect.objectContaining({
				status: 400,
				message: "Manual price is required when pricing source is manual",
			}),
		);
		await expect(
			investments.updateHolding(
				"budget-zb",
				brokerage.id,
				vti.id,
				{ quoteCurrency: "JPY" },
				"editor",
			),
		).rejects.toThrow(
			expect.objectContaining({
				status: 400,
				message: "Manual price is required when the quote currency changes",
			}),
		);

		expect(
			await investments.getAccountDetail("budget-zb", brokerage.id),
		).toEqual(before);
	});

	it("gracefully reports unavailable market prices and foreign-currency FX rates and accepts custom PriceResolver / FxRateResolver seams", async () => {
		const ira = accounts.create(
			"budget-zb",
			{ name: "Roth IRA", type: "inv_ira" },
			"editor",
		);
		const marketHolding = await investments.createHolding(
			"budget-zb",
			ira.id,
			{
				symbol: "VXUS",
				name: "Vanguard Total Intl",
				assetClass: "intl_equity",
				quantity: "10",
				averageCostBasis: 5_500,
				quoteCurrency: "USD",
				pricingSource: "market",
			},
			"editor",
		);
		const foreignHolding = await investments.createHolding(
			"budget-zb",
			ira.id,
			{
				symbol: "VWCE",
				name: "Vanguard FTSE All-World EUR",
				assetClass: "intl_equity",
				quantity: "5",
				averageCostBasis: 10_000, // €100.00
				quoteCurrency: "EUR",
				pricingSource: "manual",
				manualPrice: 12_000, // €120.00
			},
			"editor",
		);

		const defaultDetail = await investments.getAccountDetail(
			"budget-zb",
			ira.id,
		);
		expect(defaultDetail.unpricedHoldingsCount).toBe(1);
		expect(defaultDetail.fxUnavailableCount).toBe(1);
		expect(
			defaultDetail.holdings.find((h) => h.id === marketHolding.id),
		).toMatchObject({
			priceUnavailable: true,
			fxUnavailable: false,
			marketValue: null,
			totalCostBasis: 55_000,
			unrealizedGainLoss: null,
		});
		expect(
			defaultDetail.holdings.find((h) => h.id === foreignHolding.id),
		).toMatchObject({
			priceUnavailable: false,
			fxUnavailable: true,
			marketValue: null,
			totalCostBasis: null,
			unrealizedGainLoss: null,
		});

		// Plugging in custom resolvers immediately prices & FX-converts both holdings
		const customResolvers: InvestmentValuationResolvers = {
			priceResolver: {
				resolvePrices(_budgetId, rows) {
					return new Map(
						rows.map((row) => [
							row.id,
							{
								unitPrice:
									row.pricingSource === "manual" ? row.manualPrice : 6_000,
								currency: row.quoteCurrency,
								source: row.pricingSource,
							},
						]),
					);
				},
			},
			fxRateResolver: {
				resolveRates(_budgetId, requests) {
					return new Map(
						requests.map(({ baseCurrency, quoteCurrency }) => [
							fxPairKey(baseCurrency, quoteCurrency),
							{
								rate: baseCurrency === quoteCurrency ? "1" : "1.10",
							},
						]),
					);
				},
			},
		};
		const customService = new InvestmentService(db, {
			resolvers: customResolvers,
			fxRates: noFx,
		});
		const valued = await customService.getAccountDetail("budget-zb", ira.id);
		expect(valued.unpricedHoldingsCount).toBe(0);
		expect(valued.fxUnavailableCount).toBe(0);
		// VXUS: 10 * $60 = $600 (60_000); VWCE: 5 * €120 * 1.10 = $660 (66_000)
		expect(valued.holdingsMarketValue).toBe(126_000);
		expect(valued.account.workingBalance).toBe(126_000);
	});

	it("aggregates portfolio totals and asset allocation across open Investment Accounts", async () => {
		const a1 = accounts.create(
			"budget-zb",
			{
				name: "Brokerage",
				type: "inv_brokerage",
				cashSettlementBalance: 10_000,
			},
			"editor",
		);
		await investments.createHolding(
			"budget-zb",
			a1.id,
			{
				symbol: "VTI",
				name: "US Equity",
				assetClass: "us_equity",
				quantity: "10",
				averageCostBasis: 20_000,
				pricingSource: "manual",
				manualPrice: 30_000, // $3,000
			},
			"editor",
		);

		const a2 = accounts.create(
			"budget-zb",
			{
				name: "401k",
				type: "inv_401k_403b",
				valuationMode: "balance_only",
				openingBalance: 200_000, // $2,000 ledger
			},
			"editor",
		);

		const closedInv = accounts.create(
			"budget-zb",
			{
				name: "Old HSA",
				type: "inv_hsa",
				cashSettlementBalance: 50_000,
			},
			"editor",
		);
		accounts.update("budget-zb", closedInv.id, { closed: true }, "editor");

		const portfolio = await investments.getPortfolio("budget-zb");
		expect(portfolio.accounts).toHaveLength(3);
		// Open total = a1 ($3,000 + $100 cash = $3,100) + a2 ($2,000 balance_only) = $5,100
		expect(portfolio.totalValue).toBe(510_000);
		expect(portfolio.totalHoldingsValue).toBe(300_000);
		expect(portfolio.totalCashSettlement).toBe(10_000);
		expect(portfolio.allocation).toEqual([
			{
				assetClass: "us_equity",
				label: "US Equity",
				marketValue: 300_000,
				percentage: "100.00",
			},
		]);
		expect(portfolio.accounts.find((a) => a.id === a2.id)?.workingBalance).toBe(
			200_000,
		);
	});

	it("enforces Viewer read-only (403), non-investment rejection (422), and closed account guard (409)", async () => {
		const checking = accounts.create(
			"budget-zb",
			{ name: "Checking", type: "checking" },
			"owner",
		);
		await expect(
			investments.getAccountDetail("budget-zb", checking.id),
		).rejects.toThrow(expect.objectContaining({ status: 422 }));

		const inv = accounts.create(
			"budget-zb",
			{ name: "529 Plan", type: "inv_529" },
			"owner",
		);
		await expect(
			investments.createHolding(
				"budget-zb",
				inv.id,
				{
					symbol: "VOO",
					name: "S&P 500",
					assetClass: "us_equity",
					quantity: "1",
					averageCostBasis: 40_000,
					pricingSource: "manual",
					manualPrice: 45_000,
				},
				"viewer",
			),
		).rejects.toThrow(expect.objectContaining({ status: 403 }));

		const holding = await investments.createHolding(
			"budget-zb",
			inv.id,
			{
				symbol: "VOO",
				name: "S&P 500",
				assetClass: "us_equity",
				quantity: "1",
				averageCostBasis: 40_000,
				pricingSource: "manual",
				manualPrice: 45_000,
			},
			"editor",
		);

		await expect(
			investments.updateHolding(
				"budget-zb",
				inv.id,
				holding.id,
				{ manualPrice: 46_000 },
				"viewer",
			),
		).rejects.toThrow(expect.objectContaining({ status: 403 }));

		expect(() =>
			investments.deleteHolding("budget-zb", inv.id, holding.id, "viewer"),
		).toThrow(expect.objectContaining({ status: 403 }));

		await expect(
			investments.updateAccountSettings(
				"budget-zb",
				inv.id,
				{ valuationMode: "balance_only" },
				"viewer",
			),
		).rejects.toThrow(expect.objectContaining({ status: 403 }));

		accounts.update("budget-zb", inv.id, { closed: true }, "owner");
		await expect(
			investments.createHolding(
				"budget-zb",
				inv.id,
				{
					symbol: "BND",
					name: "Bond",
					assetClass: "fixed_income",
					quantity: "1",
					averageCostBasis: 7_000,
					pricingSource: "manual",
					manualPrice: 7_200,
				},
				"owner",
			),
		).rejects.toThrow(expect.objectContaining({ status: 409 }));
		await expect(
			investments.updateHolding(
				"budget-zb",
				inv.id,
				holding.id,
				{ manualPrice: 46_000 },
				"owner",
			),
		).rejects.toThrow(expect.objectContaining({ status: 409 }));
		expect(() =>
			investments.deleteHolding("budget-zb", inv.id, holding.id, "owner"),
		).toThrow(expect.objectContaining({ status: 409 }));
		await expect(
			investments.updateAccountSettings(
				"budget-zb",
				inv.id,
				{ cashSettlementBalance: 1_000 },
				"owner",
			),
		).rejects.toThrow(expect.objectContaining({ status: 409 }));
	});

	it("rolls back createHolding and updateHolding when valuation overflows safe integer range", async () => {
		const brokerage = accounts.create(
			"budget-zb",
			{ name: "Overflow Test Brokerage", type: "inv_brokerage" },
			"editor",
		);

		// Overflowing createHolding rolls back without persisting a poison row
		await expect(
			investments.createHolding(
				"budget-zb",
				brokerage.id,
				{
					symbol: "HUGE",
					name: "Overflow Asset",
					assetClass: "other",
					quantity: "1000000000000",
					averageCostBasis: 100,
					pricingSource: "manual",
					manualPrice: 100_000_000,
				},
				"editor",
			),
		).rejects.toThrow(expect.objectContaining({ status: 400 }));

		expect(
			(await investments.getAccountDetail("budget-zb", brokerage.id)).holdings,
		).toEqual([]);
		expect(accounts.list("budget-zb")).toHaveLength(1);
		expect((await investments.getPortfolio("budget-zb")).totalValue).toBe(0);

		// Valid holding survives an overflowing updateHolding untouched
		const valid = await investments.createHolding(
			"budget-zb",
			brokerage.id,
			{
				symbol: "VTI",
				name: "Vanguard Total Stock",
				assetClass: "us_equity",
				quantity: "10",
				averageCostBasis: 20_000,
				pricingSource: "manual",
				manualPrice: 25_000,
			},
			"editor",
		);
		await expect(
			investments.updateHolding(
				"budget-zb",
				brokerage.id,
				valid.id,
				{ quantity: "1000000000000", manualPrice: 100_000_000 },
				"editor",
			),
		).rejects.toThrow(expect.objectContaining({ status: 400 }));

		const afterFailedUpdate = await investments.getAccountDetail(
			"budget-zb",
			brokerage.id,
		);
		expect(afterFailedUpdate.holdings).toHaveLength(1);
		expect(afterFailedUpdate.holdings[0]).toMatchObject({
			id: valid.id,
			quantity: "10",
			manualPrice: 25_000,
			marketValue: 250_000,
		});
		expect(accounts.list("budget-zb")[0].workingBalance).toBe(250_000);
		expect((await investments.getPortfolio("budget-zb")).totalValue).toBe(
			250_000,
		);
	});

	describe("Holdings-mode balances across features", () => {
		async function openWorkedExample() {
			const crypto = accounts.create(
				"budget-zb",
				{
					name: "Bitcoin Cold Storage",
					type: "inv_crypto",
					openingBalance: 50_000,
					openingDate: "2026-01-01",
					cashSettlementBalance: 2_500,
				},
				"editor",
			);
			const holding = await investments.createHolding(
				"budget-zb",
				crypto.id,
				{
					symbol: "btc",
					name: "Bitcoin",
					assetClass: "crypto",
					quantity: "0.12345678",
					averageCostBasis: 6_000_000,
					quoteCurrency: "USD",
					pricingSource: "manual",
					manualPrice: 8_000_000,
				},
				"editor",
			);
			return { crypto, holding };
		}

		it("refuses Reconcile on a Holdings-mode account and allows it in Balance Only mode", async () => {
			const { crypto } = await openWorkedExample();
			const refusal = expect.objectContaining({ status: 422 });
			expect(() =>
				accounts.reconcilePreview(
					"budget-zb",
					crypto.id,
					"2026-02-01",
					990_154,
				),
			).toThrow(refusal);
			expect(() =>
				accounts.reconcile("budget-zb", {
					accountId: crypto.id,
					date: "2026-02-01",
					statementBalance: 990_154,
					createAdjustment: true,
				}),
			).toThrow(refusal);
			const ledgerCountBefore = accounts
				.list("budget-zb")
				.find((a) => a.id === crypto.id);
			expect(ledgerCountBefore?.workingBalance).toBe(990_154);

			await investments.updateAccountSettings(
				"budget-zb",
				crypto.id,
				{ valuationMode: "balance_only" },
				"editor",
			);
			const preview = accounts.reconcilePreview(
				"budget-zb",
				crypto.id,
				"2026-02-01",
				50_000,
			);
			expect(preview).toMatchObject({ clearedBalance: 50_000, difference: 0 });
		});

		it("reports the Holdings valuation in net worth, as the sidebar does", async () => {
			const { crypto } = await openWorkedExample();
			const workingBalance = accounts
				.list("budget-zb")
				.find((a) => a.id === crypto.id)?.workingBalance;
			expect(workingBalance).toBe(990_154);

			const { points } = await new ReportService(db).getNetWorth(
				"budget-zb",
				monthsReportPeriod("2026-01", "2026-03"),
			);
			// The $500.00 ledger opening balance is not the account's value.
			expect(points.map((p) => p.netWorth)).toEqual([
				990_154, 990_154, 990_154,
			]);

			await investments.updateAccountSettings(
				"budget-zb",
				crypto.id,
				{ valuationMode: "balance_only" },
				"editor",
			);
			expect(
				(
					await new ReportService(db).getNetWorth(
						"budget-zb",
						monthsReportPeriod("2026-01", "2026-01"),
					)
				).points.map((p) => p.netWorth),
			).toEqual([50_000]);
		});

		it("puts the account in the next delta sync when a Holding changes its balance", async () => {
			const { crypto, holding } = await openWorkedExample();
			const revisionOf = () =>
				db
					.select({ revision: budget.revision })
					.from(budget)
					.where(eq(budget.id, "budget-zb"))
					.get()?.revision ?? -1;
			const changedSince = (revision: number) =>
				accounts.list("budget-zb", revision).map((a) => a.id);

			let since = revisionOf();
			expect(changedSince(since)).toEqual([]);

			await investments.updateHolding(
				"budget-zb",
				crypto.id,
				holding.id,
				{ manualPrice: 9_000_000 },
				"editor",
			);
			expect(changedSince(since)).toEqual([crypto.id]);

			since = revisionOf();
			const second = await investments.createHolding(
				"budget-zb",
				crypto.id,
				{ name: "Cash Note", quantity: "1", manualPrice: 100 },
				"editor",
			);
			expect(changedSince(since)).toEqual([crypto.id]);

			since = revisionOf();
			investments.deleteHolding("budget-zb", crypto.id, second.id, "editor");
			expect(changedSince(since)).toEqual([crypto.id]);
		});

		it("prices a market holding from its manual override", async () => {
			const { crypto } = await openWorkedExample();
			const overridden = await investments.createHolding(
				"budget-zb",
				crypto.id,
				{
					symbol: "ETH",
					name: "Ether",
					assetClass: "crypto",
					quantity: "2",
					pricingSource: "market",
					manualPrice: 300_000,
				},
				"editor",
			);
			expect(overridden).toMatchObject({
				pricingSource: "market",
				effectivePrice: 300_000,
				priceUnavailable: false,
				marketValue: 600_000,
			});
			const unpriced = await investments.createHolding(
				"budget-zb",
				crypto.id,
				{
					symbol: "SOL",
					name: "Solana",
					assetClass: "crypto",
					quantity: "2",
					pricingSource: "market",
				},
				"editor",
			);
			expect(unpriced).toMatchObject({
				effectivePrice: null,
				priceUnavailable: true,
			});
		});

		it("carries valuation mode, cash settlement and Holdings through Fresh Start", async () => {
			const { crypto } = await openWorkedExample();
			const balanceOnly = accounts.create(
				"budget-zb",
				{ name: "Old 401k", type: "inv_401k_403b", cashSettlementBalance: 100 },
				"editor",
			);
			await investments.updateAccountSettings(
				"budget-zb",
				balanceOnly.id,
				{ valuationMode: "balance_only" },
				"editor",
			);

			db.insert(budgetMember)
				.values({
					id: "member-owner",
					budgetId: "budget-zb",
					userId: "owner",
					role: "owner",
				})
				.run();
			const fresh = new BudgetService(db).freshStart("owner", "budget-zb", {
				name: "Next Year",
				month: "2027-01",
			});

			const carried = accounts.list(fresh.id);
			const carriedCrypto = carried.find((a) => a.name === crypto.name);
			expect(carriedCrypto).toMatchObject({
				valuationMode: "holdings",
				cashSettlementBalance: 2_500,
				workingBalance: 990_154,
			});
			expect(carried.find((a) => a.name === "Old 401k")).toMatchObject({
				valuationMode: "balance_only",
				cashSettlementBalance: 100,
			});
			const holdings = await investments.listHoldings(
				fresh.id,
				carriedCrypto?.id ?? "",
			);
			expect(holdings).toHaveLength(1);
			expect(holdings[0]).toMatchObject({
				symbol: "BTC",
				quantity: "0.12345678",
				manualPrice: 8_000_000,
				marketValue: 987_654,
			});
			expect(holdings[0].id).not.toBe(crypto.id);
			// The archived Budget keeps its own Holdings.
			expect(
				await investments.listHoldings("budget-zb", crypto.id),
			).toHaveLength(1);
		});
	});
});
