/**
 * A brokerage account: a market-priced ETF, a foreign-currency stock and a
 * custom asset with no price. In Holdings mode a Bank Connection syncs the two
 * market Holdings.
 */
import type { BankSyncOverview } from "@/lib/contracts/bank-sync";
import type {
	HoldingDto,
	InvestmentAccountDetail,
} from "@/lib/contracts/investments";
import { makeAccount } from "../../src/__tests__/account-fixture";
import { bankSyncOverview } from "../../src/__tests__/components/bank-sync-fixtures";

function holding(
	overrides: Pick<
		HoldingDto,
		"id" | "name" | "assetClass" | "quantity" | "averageCostBasis"
	> &
		Partial<HoldingDto>,
): HoldingDto {
	return {
		accountId: "brokerage",
		symbol: null,
		quoteCurrency: "USD",
		pricingSource: "market",
		manualPrice: null,
		externalHoldingId: null,
		effectivePrice: null,
		priceUnavailable: false,
		fxRate: "1",
		fxUnavailable: false,
		fxRateDate: null,
		fxRateStale: false,
		marketValue: null,
		totalCostBasis: null,
		unrealizedGainLoss: null,
		unrealizedGainLossPercent: null,
		createdAt: "2026-03-01T00:00:00.000Z",
		updatedAt: "2026-03-01T00:00:00.000Z",
		...overrides,
	};
}

const holdings: HoldingDto[] = [
	holding({
		id: "vti",
		externalHoldingId: "ext-vti",
		symbol: "VTI",
		name: "Vanguard Total Stock Market ETF",
		assetClass: "us_equity",
		quantity: "42.5",
		averageCostBasis: 22_000,
		effectivePrice: 27_140,
		marketValue: 1_153_450,
		totalCostBasis: 935_000,
		unrealizedGainLoss: 218_450,
		unrealizedGainLossPercent: "23.36",
	}),
	holding({
		id: "sap",
		externalHoldingId: "ext-sap",
		symbol: "SAP",
		name: "SAP SE",
		assetClass: "intl_equity",
		quantity: "12",
		averageCostBasis: 21_000,
		quoteCurrency: "EUR",
		effectivePrice: 19_800,
		fxRate: "1.1",
		fxRateDate: "2026-03-13",
		marketValue: 261_360,
		totalCostBasis: 277_200,
		unrealizedGainLoss: -15_840,
		unrealizedGainLossPercent: "-5.71",
	}),
	holding({
		id: "stable-value",
		name: "Stable Value Fund",
		assetClass: "fixed_income",
		quantity: "150.125",
		averageCostBasis: 1_000,
		pricingSource: "manual",
		priceUnavailable: true,
		totalCostBasis: 150_125,
	}),
];

const CASH = 84_210;
const HOLDINGS_VALUE = 1_414_810;
const LEDGER_BALANCE = 1_380_000;

export function investmentAccountDetail(
	valuationMode: InvestmentAccountDetail["valuationMode"],
): InvestmentAccountDetail {
	const workingBalance =
		valuationMode === "holdings" ? HOLDINGS_VALUE + CASH : LEDGER_BALANCE;
	return {
		account: makeAccount({
			id: "brokerage",
			budgetId: "budget",
			name: "Family Brokerage",
			type: "inv_brokerage",
			onBudget: false,
			notes: "Joint taxable account",
			valuationMode,
			cashSettlementBalance: CASH,
			workingBalance,
			clearedBalance: workingBalance,
		}),
		budgetCurrency: "USD",
		valuationMode,
		cashSettlementBalance: CASH,
		ledgerBalance: LEDGER_BALANCE,
		holdingsMarketValue: HOLDINGS_VALUE,
		holdingsValuationTotal: HOLDINGS_VALUE + CASH,
		totalCostBasis: 1_362_325,
		unrealizedGainLoss: 202_610,
		unrealizedGainLossPercent: "16.71",
		unpricedHoldingsCount: 1,
		fxUnavailableCount: 0,
		holdings,
		allocation: [
			{
				assetClass: "us_equity",
				label: "US Equity",
				marketValue: 1_153_450,
				percentage: "81.53",
			},
			{
				assetClass: "intl_equity",
				label: "International Equity",
				marketValue: 261_360,
				percentage: "18.47",
			},
		],
	};
}

/** Bank Sync for the account: linked only in Holdings mode. */
export function investmentBankSync(
	valuationMode: InvestmentAccountDetail["valuationMode"],
): BankSyncOverview {
	if (valuationMode !== "holdings") return bankSyncOverview();
	return bankSyncOverview("owner", {
		connections: [
			{
				id: "plaid",
				provider: "plaid",
				displayName: "Harbor Brokerage",
				status: "active",
				lastError: null,
				externalAccounts: [],
				providerErrors: [],
				syncIntervalMinutes: 1_440,
				lastSyncedAt: "2026-03-14T06:30:00.000Z",
				nextSyncAt: "2026-03-16T06:30:00.000Z",
				syncing: false,
				createdAt: "2026-03-01T00:00:00.000Z",
				updatedAt: "2026-03-14T06:30:00.000Z",
			},
		],
		links: [
			{
				id: "link",
				bankConnectionId: "plaid",
				accountId: "brokerage",
				accountName: "Family Brokerage",
				accountType: "inv_brokerage",
				externalAccountId: "ext-brokerage",
				syncMode: "balance_only",
				syncStartDate: "2026-03-01",
				lastSyncedBalance: HOLDINGS_VALUE + CASH,
				lastSyncedBalanceAt: "2026-03-14T06:30:00.000Z",
				warnings: [],
			},
		],
	});
}
