import type {
	HoldingPricingSource,
	InvestmentAssetClass,
	Minor,
} from "@/lib/contracts/common";
import { manualPriceRefusal } from "@/lib/contracts/investments";
import { normalizeDecimalString } from "./decimal";

/** The stored fields a writer can set on a **Holding**. */
export interface HoldingValues {
	symbol: string | null;
	name: string;
	assetClass: InvestmentAssetClass;
	quantity: string;
	/** Per-unit average cost basis in `quoteCurrency` minor units. */
	averageCostBasis: Minor;
	quoteCurrency: string;
	pricingSource: HoldingPricingSource;
	/** Per-unit manual price in `quoteCurrency` minor units. */
	manualPrice: Minor | null;
	externalHoldingId: string | null;
}

/**
 * What a writer states about a Holding. An omitted or `undefined` field is
 * not stated; `null` clears.
 */
export type HoldingChange = Partial<HoldingValues>;

export type NewHolding = HoldingChange &
	Pick<
		HoldingValues,
		"name" | "assetClass" | "quantity" | "averageCostBasis" | "quoteCurrency"
	>;

export type HoldingDecision =
	{ ok: true; holding: HoldingValues } | { ok: false; refusal: string };

/**
 * The pricing source a new Holding gets when none is stated: manual when it
 * has a manual price or no symbol to look up, otherwise market.
 */
function defaultHoldingPricingSource(
	symbol: string | null,
	manualPrice: Minor | null,
): HoldingPricingSource {
	return manualPrice !== null || symbol === null ? "manual" : "market";
}

function decide(
	holding: HoldingValues,
	refusal: string | null,
): HoldingDecision {
	return refusal === null ? { ok: true, holding } : { ok: false, refusal };
}

/**
 * Per-unit amounts are minor units of the quote currency, so a currency change
 * must restate them: a kept amount would silently be read in the new currency.
 * A zero cost basis means the same in every currency.
 */
function currencyChangeRefusal(
	existing: HoldingValues,
	change: HoldingChange,
	nextCurrency: string,
): string | null {
	if (nextCurrency.toUpperCase() === existing.quoteCurrency.toUpperCase()) {
		return null;
	}
	if (existing.manualPrice !== null && change.manualPrice === undefined) {
		return "Manual price is required when the quote currency changes";
	}
	if (
		existing.averageCostBasis !== 0 &&
		change.averageCostBasis === undefined
	) {
		return "Average cost basis is required when the quote currency changes";
	}
	return null;
}

/** Decides the values a new Holding is stored with. */
export function newHolding(input: NewHolding): HoldingDecision {
	const symbol = input.symbol ?? null;
	const manualPrice = input.manualPrice ?? null;
	const holding: HoldingValues = {
		symbol,
		name: input.name,
		assetClass: input.assetClass,
		quantity: normalizeDecimalString(input.quantity),
		averageCostBasis: input.averageCostBasis,
		quoteCurrency: input.quoteCurrency,
		pricingSource:
			input.pricingSource ?? defaultHoldingPricingSource(symbol, manualPrice),
		manualPrice,
		externalHoldingId: input.externalHoldingId ?? null,
	};
	return decide(
		holding,
		manualPriceRefusal(holding.pricingSource, holding.manualPrice),
	);
}

/**
 * Decides the values an existing Holding is stored with after a change. The
 * result has only `HoldingValues` keys, so `existing` may be a whole row.
 */
export function changeHolding(
	existing: HoldingValues,
	change: HoldingChange,
): HoldingDecision {
	const holding: HoldingValues = {
		symbol: change.symbol === undefined ? existing.symbol : change.symbol,
		name: change.name ?? existing.name,
		assetClass: change.assetClass ?? existing.assetClass,
		quantity:
			change.quantity === undefined
				? existing.quantity
				: normalizeDecimalString(change.quantity),
		averageCostBasis: change.averageCostBasis ?? existing.averageCostBasis,
		quoteCurrency: change.quoteCurrency ?? existing.quoteCurrency,
		pricingSource: change.pricingSource ?? existing.pricingSource,
		manualPrice:
			change.manualPrice === undefined
				? existing.manualPrice
				: change.manualPrice,
		externalHoldingId:
			change.externalHoldingId === undefined
				? existing.externalHoldingId
				: change.externalHoldingId,
	};
	return decide(
		holding,
		manualPriceRefusal(holding.pricingSource, holding.manualPrice) ??
			currencyChangeRefusal(existing, change, holding.quoteCurrency),
	);
}
