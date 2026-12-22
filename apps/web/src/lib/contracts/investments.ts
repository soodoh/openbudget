import { z } from "zod";
import {
	type Day,
	DEFAULT_INVESTMENT_VALUATION_MODE,
	HOLDING_PRICING_SOURCES,
	type HoldingPricingSource,
	INVESTMENT_ASSET_CLASSES,
	INVESTMENT_TRANSACTION_KIND_LABELS,
	INVESTMENT_TRANSACTION_KIND_TRAITS,
	INVESTMENT_TRANSACTION_KINDS,
	INVESTMENT_VALUATION_MODES,
	type InvestmentAccountType,
	type InvestmentAssetClass,
	type InvestmentTransactionKind,
	type InvestmentValuationMode,
	isInvestmentAccountType,
	isIsoCurrencyCode,
	isValidDay,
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

export const MANUAL_PRICE_REQUIRED_MESSAGE =
	"Manual price is required when pricing source is manual";

/**
 * The single rule for a manual-priced holding: it needs a manual price.
 * Returns the refusal message, or `null` when the pricing is consistent.
 */
export function manualPriceRefusal(
	pricingSource: HoldingPricingSource,
	manualPrice: Minor | null,
): string | null {
	return pricingSource === "manual" && manualPrice === null
		? MANUAL_PRICE_REQUIRED_MESSAGE
		: null;
}

const QUANTITY_REGEX = /^\d+(?:\.\d{1,18})?$/;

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
	.refine(isIsoCurrencyCode, "Expected a 3-letter ISO 4217 currency code");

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

/**
 * One open **Investment Account** as a **Fresh Start** carries it over: its
 * Holdings and cash settlement balance in `holdings` mode, or its balance as an
 * Opening Balance in `balance_only` mode (where the cash settlement balance is
 * kept but not part of its value).
 */
export interface FreshStartInvestmentAccount {
	accountId: string;
	name: string;
	valuationMode: InvestmentValuationMode;
	holdingsCount: number;
	cashSettlementBalance: Minor;
	openingBalance: Minor;
}

/** A valid Holding quantity that is greater than zero. */
export function isPositiveHoldingQuantity(value: unknown): value is string {
	return isValidHoldingQuantity(value) && /[1-9]/.test(value);
}

/**
 * Cash settlement is kept in the budget currency, so amounts in another
 * currency can't move it. Returns the refusal, or `null` when they can.
 */
export function cashSettlementCurrencyRefusal(
	currency: string,
	budgetCurrency: string,
): string | null {
	return currency === budgetCurrency
		? null
		: `Cash settlement is in ${budgetCurrency}; record ${currency} amounts without cash settlement adjustment`;
}

export const createInvestmentTransactionInputSchema = z
	.object({
		date: z.string().refine(isValidDay, "Expected a valid YYYY-MM-DD date"),
		kind: z.enum(INVESTMENT_TRANSACTION_KINDS),
		holdingId: z.string().trim().min(1).nullable().optional(),
		quantity: holdingBaseFields.quantity.optional(),
		unitPrice: minorNonNegativeSchema.optional(),
		totalAmount: minorNonNegativeSchema.optional(),
		fees: minorNonNegativeSchema.default(0),
		memo: z
			.string()
			.trim()
			.max(500, "Memo must be 500 characters or fewer")
			.nullable()
			.optional()
			.transform((value) => (value ? value : null)),
		/** Where settlement is optional (see the kind's traits), whether to move cash. */
		adjustCashSettlement: z.boolean().default(true),
	})
	.superRefine((value, ctx) => {
		const issue = (path: string, message: string) =>
			ctx.addIssue({ code: "custom", path: [path], message });
		const traits = INVESTMENT_TRANSACTION_KIND_TRAITS[value.kind];
		const kind = INVESTMENT_TRANSACTION_KIND_LABELS[value.kind].toLowerCase();
		const quantity = value.quantity;

		if (traits.holding === "required" && !value.holdingId)
			issue("holdingId", "Select a holding");
		if (traits.holding === "none" && value.holdingId)
			issue("holdingId", `A ${kind} has no holding`);

		if (traits.quantity === null) {
			if (quantity !== undefined && isPositiveHoldingQuantity(quantity))
				issue("quantity", `A ${kind} carries no quantity`);
		} else if (!isPositiveHoldingQuantity(quantity)) {
			issue(
				"quantity",
				traits.quantity === "split_factor"
					? "Split factor must be greater than zero"
					: "Quantity must be greater than zero",
			);
		}

		if (traits.unitPrice) {
			if (value.unitPrice === undefined)
				issue("unitPrice", "Unit price is required");
		} else if ((value.unitPrice ?? 0) !== 0) {
			issue("unitPrice", `A ${kind} carries no unit price`);
		}

		if (traits.amount) {
			if (value.totalAmount === undefined)
				issue("totalAmount", "Amount is required");
		} else if (value.totalAmount !== undefined) {
			issue(
				"totalAmount",
				traits.unitPrice
					? `A ${kind} total is quantity × unit price; omit totalAmount`
					: `A ${kind} carries no amount`,
			);
		}

		if (!traits.fees && value.fees !== 0)
			issue("fees", `A ${kind} carries no fees`);
		if (!traits.cashSettlementOptional && !value.adjustCashSettlement)
			issue("adjustCashSettlement", `A ${kind} can't skip cash settlement`);
	});

export type CreateInvestmentTransactionInput = z.input<
	typeof createInvestmentTransactionInputSchema
>;
export type CreateInvestmentTransactionParsed = z.output<
	typeof createInvestmentTransactionInputSchema
>;

export interface InvestmentTransactionDto {
	id: string;
	accountId: string;
	/** `null` for cash-only entries, or after the Holding was deleted. */
	holdingId: string | null;
	holdingSymbol: string | null;
	holdingName: string | null;
	date: Day;
	kind: InvestmentTransactionKind;
	/** Exact decimal string; the split factor for a `split`, `"0"` for cash-only kinds. */
	quantity: string;
	/** Per-unit price in `currency` minor units. */
	unitPrice: Minor;
	/** Gross amount in `currency` minor units, before fees. */
	totalAmount: Minor;
	fees: Minor;
	/** The Holding's quote currency, or the budget currency for cash-only entries. */
	currency: string;
	memo: string | null;
	createdAt: string;
	updatedAt: string;
}

export const holdingsCsvInputSchema = z.object({
	contents: z.string().min(1, "CSV contents are required"),
});

export type HoldingsCsvInput = z.input<typeof holdingsCsvInputSchema>;

export const HOLDINGS_CSV_REQUIRED_COLUMNS = [
	"symbol",
	"name",
	"asset_class",
	"quantity",
	"average_cost_basis",
	"quote_currency",
] as const;
export const HOLDINGS_CSV_OPTIONAL_COLUMNS = ["manual_price"] as const;

export interface HoldingsCsvPreviewRow {
	/** 1-based row in the file, counting the header as row 1 and skipping blank lines. */
	rowNumber: number;
	/** `null` when the row has errors. */
	action: "create" | "update" | null;
	/** The Holding an `update` row overwrites. */
	holdingId: string | null;
	symbol: string | null;
	name: string;
	assetClass: InvestmentAssetClass | null;
	quantity: string | null;
	/** Per-unit average cost in `quoteCurrency` minor units. */
	averageCostBasis: Minor | null;
	quoteCurrency: string | null;
	/** Per-unit manual price in `quoteCurrency` minor units. */
	manualPrice: Minor | null;
	errors: string[];
}

export interface HoldingsCsvPreview {
	rows: HoldingsCsvPreviewRow[];
	createCount: number;
	updateCount: number;
	errorCount: number;
}

export interface HoldingsCsvImportResult {
	importedCount: number;
	createdCount: number;
	updatedCount: number;
}
