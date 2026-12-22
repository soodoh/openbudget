import { inArray } from "drizzle-orm";
import { investmentHolding } from "@/db/schema";
import {
	DEFAULT_CASH_SETTLEMENT_BALANCE,
	INVESTMENT_ASSET_CLASS_LABELS,
	type InvestmentAssetClass,
	type InvestmentValuationMode,
	type Minor,
} from "@/lib/contracts/common";
import {
	type AssetAllocationSlice,
	type HoldingDto,
	isForeignCurrencyHolding,
	usesHoldingsValuation,
} from "@/lib/contracts/investments";
import { getMinorUnitExponent } from "@/lib/currency";
import type { DbExecutor } from "@/lib/services/payee-service";
import { ServiceError } from "@/lib/services/payee-service";
import {
	computeAllocationPercentages,
	computeConvertedMinorValue,
	computeMinorProduct,
	computePercentageString,
} from "./decimal";
import {
	defaultInvestmentValuationResolvers,
	fxPairKey,
	type InvestmentValuationResolvers,
} from "./resolvers";

export type HoldingRow = typeof investmentHolding.$inferSelect;

export interface HoldingTotals {
	holdingsMarketValue: Minor;
	totalCostBasis: Minor;
	pricedCostBasis: Minor;
	unrealizedGainLoss: Minor;
	unrealizedGainLossPercent: string | null;
	pricedHoldingsCount: number;
	unpricedHoldingsCount: number;
	fxUnavailableCount: number;
}

export interface ValuatedHoldingsSummary extends HoldingTotals {
	holdings: HoldingDto[];
	allocation: AssetAllocationSlice[];
}

export function safeAddMinor(a: Minor, b: Minor): Minor {
	const sum = a + b;
	if (!Number.isSafeInteger(sum)) {
		throw new ServiceError(
			400,
			"Investment valuation exceeds safe integer range",
		);
	}
	return sum;
}

export interface InvestmentBalances {
	working: Minor;
	cleared: Minor;
	uncleared: Minor;
}

/**
 * The one rule for an Investment Account's balances: in `holdings` mode they
 * are holdings market value plus cash settlement (all of it cleared); in
 * `balance_only` mode they are the ledger's.
 */
export function resolveInvestmentBalances(input: {
	valuationMode: InvestmentValuationMode | null | undefined;
	holdingsMarketValue: Minor;
	cashSettlementBalance: Minor | null | undefined;
	ledger: InvestmentBalances;
}): InvestmentBalances {
	if (!usesHoldingsValuation(input.valuationMode)) return input.ledger;
	const total = safeAddMinor(
		input.holdingsMarketValue,
		input.cashSettlementBalance ?? DEFAULT_CASH_SETTLEMENT_BALANCE,
	);
	return { working: total, cleared: total, uncleared: 0 };
}

export function summarizeValuatedHoldings(
	holdings: readonly HoldingDto[],
): HoldingTotals {
	let holdingsMarketValue = 0;
	let totalCostBasis = 0;
	let pricedCostBasis = 0;
	let unrealizedGainLoss = 0;
	let pricedHoldingsCount = 0;
	let unpricedHoldingsCount = 0;
	let fxUnavailableCount = 0;

	for (const h of holdings) {
		if (h.priceUnavailable) unpricedHoldingsCount += 1;
		if (h.fxUnavailable) fxUnavailableCount += 1;
		if (h.totalCostBasis !== null) {
			totalCostBasis = safeAddMinor(totalCostBasis, h.totalCostBasis);
		}
		if (h.marketValue !== null) {
			holdingsMarketValue = safeAddMinor(holdingsMarketValue, h.marketValue);
			pricedHoldingsCount += 1;
		}
		if (h.unrealizedGainLoss !== null && h.totalCostBasis !== null) {
			pricedCostBasis = safeAddMinor(pricedCostBasis, h.totalCostBasis);
			unrealizedGainLoss = safeAddMinor(
				unrealizedGainLoss,
				h.unrealizedGainLoss,
			);
		}
	}

	return {
		holdingsMarketValue,
		totalCostBasis,
		pricedCostBasis,
		unrealizedGainLoss,
		unrealizedGainLossPercent:
			pricedCostBasis > 0
				? computePercentageString(
						BigInt(unrealizedGainLoss),
						BigInt(pricedCostBasis),
					)
				: null,
		pricedHoldingsCount,
		unpricedHoldingsCount,
		fxUnavailableCount,
	};
}

export function buildAssetAllocation(
	holdings: readonly HoldingDto[],
): AssetAllocationSlice[] {
	const byAssetClass = new Map<InvestmentAssetClass, Minor>();
	for (const holding of holdings) {
		if (holding.marketValue === null || holding.marketValue <= 0) continue;
		const current = byAssetClass.get(holding.assetClass) ?? 0;
		byAssetClass.set(
			holding.assetClass,
			safeAddMinor(current, holding.marketValue),
		);
	}
	const sorted = [...byAssetClass.entries()]
		.map(([key, value]) => ({ key, value }))
		.sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
	return computeAllocationPercentages(sorted).map(
		({ key, value, percentage }) => ({
			assetClass: key,
			label: INVESTMENT_ASSET_CLASS_LABELS[key],
			marketValue: value,
			percentage,
		}),
	);
}

export function valuateHoldings({
	budgetId,
	budgetCurrency,
	rows,
	resolvers = defaultInvestmentValuationResolvers,
}: {
	budgetId: string;
	budgetCurrency: string;
	rows: readonly HoldingRow[];
	resolvers?: InvestmentValuationResolvers;
}): ValuatedHoldingsSummary {
	if (rows.length === 0) {
		return {
			holdings: [],
			...summarizeValuatedHoldings([]),
			allocation: [],
		};
	}

	const budgetExp = getMinorUnitExponent(budgetCurrency);
	const prices = resolvers.priceResolver.resolvePrices(budgetId, rows);
	const uniqueCurrencies = [
		...new Set([
			...rows.map((row) => row.quoteCurrency.toUpperCase()),
			...[...prices.values()].flatMap(({ quote }) =>
				quote ? [quote.currency.toUpperCase()] : [],
			),
		]),
	];
	const rates = resolvers.fxRateResolver.resolveRates(
		budgetId,
		uniqueCurrencies.map((baseCurrency) => ({
			baseCurrency,
			quoteCurrency: budgetCurrency.toUpperCase(),
		})),
	);

	const holdings: HoldingDto[] = rows.map((row) => {
		const quoteCurrency = row.quoteCurrency.toUpperCase();
		const quoteExp = getMinorUnitExponent(quoteCurrency);
		const resolvedPrice = prices.get(row.id);
		const quote = resolvedPrice?.quote;
		let effectivePrice = resolvedPrice?.unitPrice ?? null;
		const resolvedFx = rates.get(fxPairKey(quoteCurrency, budgetCurrency));
		const fxRate = resolvedFx?.rate ?? null;
		// A provider can quote a security in another currency than the holding
		// (a US listing of a holding kept in EUR), so its price has its own rate.
		const priceFxRate = quote
			? (rates.get(fxPairKey(quote.currency, budgetCurrency))?.rate ?? null)
			: fxRate;
		const fxUnavailable = fxRate === null || priceFxRate === null;
		const isForeign = isForeignCurrencyHolding(row, budgetCurrency);

		let holdingCostBasis: Minor | null = null;
		let holdingMarketValue: Minor | null = null;
		let holdingGainLoss: Minor | null = null;
		let holdingGainLossPercent: string | null = null;

		try {
			if (quote) {
				if (quote.currency.toUpperCase() === quoteCurrency) {
					effectivePrice = computeMinorProduct({
						factors: [quote.price],
						currencyExponent: quoteExp,
					});
				} else if (fxRate !== null && priceFxRate !== null) {
					effectivePrice = computeMinorProduct({
						factors: [quote.price, priceFxRate],
						divisor: fxRate,
						currencyExponent: quoteExp,
					});
				}
			}
			if (fxRate !== null) {
				holdingCostBasis = computeConvertedMinorValue({
					quantity: row.quantity,
					unitMinor: row.averageCostBasis,
					quoteCurrencyExponent: quoteExp,
					budgetCurrencyExponent: budgetExp,
					fxRate,
				});

				if (effectivePrice !== null) {
					holdingMarketValue =
						quote && priceFxRate !== null
							? computeMinorProduct({
									factors: [row.quantity, quote.price, priceFxRate],
									currencyExponent: budgetExp,
								})
							: computeConvertedMinorValue({
									quantity: row.quantity,
									unitMinor: effectivePrice,
									quoteCurrencyExponent: quoteExp,
									budgetCurrencyExponent: budgetExp,
									fxRate,
								});
					holdingGainLoss = holdingMarketValue - holdingCostBasis;
					if (!Number.isSafeInteger(holdingGainLoss)) {
						throw new ServiceError(
							400,
							"Investment gain/loss exceeds safe integer range",
						);
					}
					holdingGainLossPercent =
						holdingCostBasis > 0
							? computePercentageString(
									BigInt(holdingGainLoss),
									BigInt(holdingCostBasis),
								)
							: null;
				}
			}
		} catch (error) {
			if (error instanceof ServiceError) throw error;
			throw new ServiceError(
				400,
				error instanceof Error
					? error.message
					: "Invalid holding valuation calculation",
			);
		}

		return {
			id: row.id,
			accountId: row.accountId,
			symbol: row.symbol,
			name: row.name,
			assetClass: row.assetClass,
			quantity: row.quantity,
			averageCostBasis: row.averageCostBasis,
			quoteCurrency,
			pricingSource: row.pricingSource,
			manualPrice: row.manualPrice,
			externalHoldingId: row.externalHoldingId,
			effectivePrice,
			priceUnavailable: effectivePrice === null,
			fxRate,
			fxUnavailable,
			fxRateDate:
				isForeign && fxRate !== null ? (resolvedFx?.asOf ?? null) : null,
			fxRateStale: isForeign && fxRate !== null && resolvedFx?.stale === true,
			marketValue: holdingMarketValue,
			totalCostBasis: holdingCostBasis,
			unrealizedGainLoss: holdingGainLoss,
			unrealizedGainLossPercent: holdingGainLossPercent,
			createdAt: row.createdAt.toISOString(),
			updatedAt: row.updatedAt.toISOString(),
		};
	});

	return {
		holdings,
		...summarizeValuatedHoldings(holdings),
		allocation: buildAssetAllocation(holdings),
	};
}

/**
 * Batch-computes total holdings market value (in `budgetCurrency` minor units)
 * for a set of Investment Accounts. Used by `AccountService` so live
 * `workingBalance` stays in sync across sidebar, accounts API, and detail views.
 */
export function computeHoldingsMarketValueByAccount(
	db: DbExecutor,
	budgetId: string,
	budgetCurrency: string,
	accountIds: readonly string[],
	resolvers: InvestmentValuationResolvers = defaultInvestmentValuationResolvers,
): Map<string, Minor> {
	const totals = new Map<string, Minor>();
	if (accountIds.length === 0) return totals;

	const rows = db
		.select()
		.from(investmentHolding)
		.where(inArray(investmentHolding.accountId, [...accountIds]))
		.all();
	if (rows.length === 0) return totals;

	const summary = valuateHoldings({
		budgetId,
		budgetCurrency,
		rows,
		resolvers,
	});
	for (const holding of summary.holdings) {
		if (holding.marketValue === null) continue;
		const current = totals.get(holding.accountId) ?? 0;
		totals.set(holding.accountId, safeAddMinor(current, holding.marketValue));
	}
	return totals;
}
