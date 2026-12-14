import { z } from "zod";
import {
	DEFAULT_INVESTMENT_VALUATION_MODE,
	HOLDING_PRICING_SOURCES,
	type HoldingPricingSource,
	INVESTMENT_ASSET_CLASSES,
	INVESTMENT_VALUATION_MODES,
	type InvestmentAccountType,
	type InvestmentAssetClass,
	type InvestmentValuationMode,
	isInvestmentAccountType,
	isValidMinor,
	type Minor,
} from "./common";
import type { AccountSummary } from "./ledger";

/**
 * Whether an account's balance is its live holdings valuation (market value
 * plus cash settlement) rather than its ledger sum. A missing mode on an
 * Investment Account means the default, `holdings`. Non-investment accounts
 * never reach this predicate.
 */
export function usesHoldingsValuation(
	valuationMode: InvestmentValuationMode | null | undefined,
): boolean {
	return (
		(valuationMode ?? DEFAULT_INVESTMENT_VALUATION_MODE) ===
		DEFAULT_INVESTMENT_VALUATION_MODE
	);
}

/**
 * Whether an account's balance is its live Holdings valuation: an Investment
 * Account in `holdings` mode. The one check behind balances, Reconcile and
 * net worth.
 */
export function isHoldingsValuedAccount(account: {
	type: string;
	valuationMode?: InvestmentValuationMode | null;
}): boolean {
	return (
		isInvestmentAccountType(account.type) &&
		usesHoldingsValuation(account.valuationMode)
	);
}

/**
 * The single rule for a manual-priced holding: it needs a manual price.
 * Returns the refusal message, or `null` when the pricing is consistent.
 */
export const MANUAL_PRICE_REQUIRED_MESSAGE =
	"Manual price is required when pricing source is manual";

export function manualPriceRefusal(
	pricingSource: HoldingPricingSource,
	manualPrice: Minor | null,
): string | null {
	return pricingSource === "manual" && manualPrice === null
		? MANUAL_PRICE_REQUIRED_MESSAGE
		: null;
}

const QUANTITY_REGEX = /^\d+(?:\.\d{1,18})?$/;
const CURRENCY_CODE_REGEX = /^[A-Z]{3}$/;

export function isValidHoldingQuantity(value: unknown): value is string {
	if (typeof value !== "string") return false;
	const trimmed = value.trim();
	if (!QUANTITY_REGEX.test(trimmed)) return false;
	const [integerPart] = trimmed.split(".");
	return integerPart.length <= 18;
}

const minorNonNegativeSchema = z
	.number()
	.refine(
		(value) => isValidMinor(value) && value >= 0,
		"Expected a non-negative integer minor amount",
	);

const minorSignedSchema = z
	.number()
	.refine(isValidMinor, "Expected an integer minor amount");

const symbolSchema = z
	.string()
	.trim()
	.max(32, "Symbol must be 32 characters or fewer")
	.nullable()
	.optional()
	.transform((value) => {
		if (value === undefined) return undefined;
		if (value === null || value === "") return null;
		return value.toUpperCase();
	});

const quoteCurrencySchema = z
	.string()
	.trim()
	.transform((value) => value.toUpperCase())
	.refine(
		(value) => CURRENCY_CODE_REGEX.test(value),
		"Expected a 3-letter ISO 4217 currency code",
	);

const holdingBaseFields = {
	symbol: symbolSchema,
	name: z.string().trim().min(1, "Holding name is required").max(120),
	assetClass: z.enum(INVESTMENT_ASSET_CLASSES),
	quantity: z
		.string()
		.trim()
		.refine(
			isValidHoldingQuantity,
			"Quantity must be a non-negative decimal with up to 18 decimal places",
		),
	averageCostBasis: minorNonNegativeSchema,
	quoteCurrency: quoteCurrencySchema,
	pricingSource: z.enum(HOLDING_PRICING_SOURCES),
	manualPrice: minorNonNegativeSchema.nullable(),
	externalHoldingId: z.string().trim().min(1).max(200).nullable(),
};

export const createHoldingInputSchema = z.object({
	symbol: holdingBaseFields.symbol,
	name: holdingBaseFields.name,
	assetClass: holdingBaseFields.assetClass.default("other"),
	quantity: holdingBaseFields.quantity,
	averageCostBasis: holdingBaseFields.averageCostBasis.default(0),
	quoteCurrency: holdingBaseFields.quoteCurrency.optional(),
	pricingSource: holdingBaseFields.pricingSource.optional(),
	manualPrice: holdingBaseFields.manualPrice.optional(),
	externalHoldingId: holdingBaseFields.externalHoldingId.optional(),
});

export type CreateHoldingInput = z.input<typeof createHoldingInputSchema>;

export const updateHoldingInputSchema = z.object({
	symbol: holdingBaseFields.symbol,
	name: holdingBaseFields.name.optional(),
	assetClass: holdingBaseFields.assetClass.optional(),
	quantity: holdingBaseFields.quantity.optional(),
	averageCostBasis: holdingBaseFields.averageCostBasis.optional(),
	quoteCurrency: holdingBaseFields.quoteCurrency.optional(),
	pricingSource: holdingBaseFields.pricingSource.optional(),
	manualPrice: holdingBaseFields.manualPrice.optional(),
	externalHoldingId: holdingBaseFields.externalHoldingId.optional(),
});

export type UpdateHoldingInput = z.input<typeof updateHoldingInputSchema>;

export const updateInvestmentAccountSettingsInputSchema = z
	.object({
		valuationMode: z.enum(INVESTMENT_VALUATION_MODES).optional(),
		cashSettlementBalance: minorSignedSchema.optional(),
	})
	.refine(
		(value) =>
			value.valuationMode !== undefined ||
			value.cashSettlementBalance !== undefined,
		"Provide valuationMode or cashSettlementBalance",
	);

export type UpdateInvestmentAccountSettingsInput = z.input<
	typeof updateInvestmentAccountSettingsInputSchema
>;

/**
 * Whether a Holding is quoted in a currency other than the Budget's, so it is
 * valued through an **FX Rate**.
 */
export function isForeignCurrencyHolding(
	holding: { quoteCurrency: string },
	budgetCurrency: string,
): boolean {
	return holding.quoteCurrency.toUpperCase() !== budgetCurrency.toUpperCase();
}

export interface HoldingDto {
	id: string;
	accountId: string;
	symbol: string | null;
	name: string;
	assetClass: InvestmentAssetClass;
	quantity: string;
	/** Per-unit average cost basis in `quoteCurrency` minor units. */
	averageCostBasis: Minor;
	quoteCurrency: string;
	pricingSource: HoldingPricingSource;
	/** Per-unit manual override price in `quoteCurrency` minor units. */
	manualPrice: Minor | null;
	externalHoldingId: string | null;
	/** Resolved per-unit price in `quoteCurrency` minor units, or `null` if unavailable. */
	effectivePrice: Minor | null;
	priceUnavailable: boolean;
	/** Exact decimal FX rate from `quoteCurrency` to `budget.currency`, or `null` if unavailable. */
	fxRate: string | null;
	fxUnavailable: boolean;
	/** The `YYYY-MM-DD` day `fxRate` is for, or `null` for same-currency or unavailable rates. */
	fxRateDate: string | null;
	/** True when `fxRate` is an older cached rate, used because today's could not be fetched. */
	fxRateStale: boolean;
	/** Total market value in `budget.currency` minor units, or `null` if price or FX unavailable. */
	marketValue: Minor | null;
	/** Total cost basis in `budget.currency` minor units, or `null` if FX unavailable. */
	totalCostBasis: Minor | null;
	/** Unrealized gain/loss in `budget.currency` minor units, or `null` if unavailable. */
	unrealizedGainLoss: Minor | null;
	/** Exact decimal percentage string rounded to 2 decimals (e.g. `"33.33"`), or `null`. */
	unrealizedGainLossPercent: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface AssetAllocationSlice {
	assetClass: InvestmentAssetClass;
	label: string;
	marketValue: Minor;
	/** Exact decimal percentage string rounded to 2 decimals (e.g. `"65.42"`). */
	percentage: string;
}

export interface InvestmentAccountDetail {
	account: AccountSummary & {
		type: InvestmentAccountType;
		valuationMode: InvestmentValuationMode;
		cashSettlementBalance: Minor;
	};
	budgetCurrency: string;
	valuationMode: InvestmentValuationMode;
	cashSettlementBalance: Minor;
	/** Sum of ledger transactions for this account (used when in `balance_only` mode). */
	ledgerBalance: Minor;
	/** Sum of priced holdings market values in `budget.currency`. */
	holdingsMarketValue: Minor;
	/** `holdingsMarketValue + cashSettlementBalance` (used as `workingBalance` in `holdings` mode). */
	holdingsValuationTotal: Minor;
	/** Total cost basis across holdings whose cost basis is convertible to `budget.currency`. */
	totalCostBasis: Minor;
	/** Unrealized gain/loss across holdings with both market value and cost basis available. */
	unrealizedGainLoss: Minor;
	/** Exact decimal unrealized gain/loss percentage string rounded to 2 decimals, or `null`. */
	unrealizedGainLossPercent: string | null;
	unpricedHoldingsCount: number;
	fxUnavailableCount: number;
	holdings: HoldingDto[];
	allocation: AssetAllocationSlice[];
}

export interface InvestmentPortfolioAccountItem {
	id: string;
	name: string;
	type: InvestmentAccountType;
	closed: boolean;
	notes: string | null;
	valuationMode: InvestmentValuationMode;
	cashSettlementBalance: Minor;
	ledgerBalance: Minor;
	workingBalance: Minor;
	holdingsMarketValue: Minor;
	totalCostBasis: Minor;
	unrealizedGainLoss: Minor;
	unrealizedGainLossPercent: string | null;
	holdingsCount: number;
	pricedHoldingsCount: number;
	unpricedHoldingsCount: number;
	fxUnavailableCount: number;
}

export interface InvestmentPortfolioSummary {
	budgetCurrency: string;
	/** Sum of effective `workingBalance` across open Investment Accounts. */
	totalValue: Minor;
	/** Sum of `holdingsMarketValue` across open `holdings`-mode Investment Accounts. */
	totalHoldingsValue: Minor;
	/** Sum of `cashSettlementBalance` across open `holdings`-mode Investment Accounts. */
	totalCashSettlement: Minor;
	totalCostBasis: Minor;
	totalUnrealizedGainLoss: Minor;
	totalUnrealizedGainLossPercent: string | null;
	unpricedHoldingsCount: number;
	fxUnavailableCount: number;
	accounts: InvestmentPortfolioAccountItem[];
	allocation: AssetAllocationSlice[];
}
