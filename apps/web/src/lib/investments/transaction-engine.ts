import {
	INVESTMENT_TRANSACTION_KIND_TRAITS,
	type InvestmentPositionEffect,
	type InvestmentTransactionKind,
	investmentTransactionMovesCash,
	type Minor,
} from "@/lib/contracts/common";
import { isValidHoldingQuantity } from "@/lib/contracts/investments";
import {
	addDecimalStrings,
	compareDecimalStrings,
	computeConvertedMinorValue,
	divideAndRoundHalfAwayFromZero,
	multiplyDecimalStrings,
	parseDecimal,
	pow10BigInt,
	subtractDecimalStrings,
} from "./decimal";

/** A Holding's position: exact decimal quantity and per-unit average cost. */
export interface HoldingPosition {
	quantity: string;
	/** Per-unit average cost in the Holding's quote-currency minor units. */
	averageCostBasis: Minor;
}

export interface InvestmentTransactionAmounts {
	kind: InvestmentTransactionKind;
	/** Shares for buy/sell, the split factor for split, `"0"` otherwise. */
	quantity: string;
	unitPrice: Minor;
	totalAmount: Minor;
	fees: Minor;
	/** Where the kind's settlement is optional, whether cash settlement moves. */
	adjustCashSettlement: boolean;
}

export interface InvestmentTransactionEffect {
	/** The Holding's position after the transaction, or `null` if untouched. */
	position: HoldingPosition | null;
	/** Signed change to the account's cash settlement balance. */
	cashDelta: Minor;
}

/** A transaction the current position can't absorb (for example an oversell). */
export class InvestmentTransactionRefusal extends Error {
	constructor(message: string) {
		super(message);
		this.name = "InvestmentTransactionRefusal";
	}
}

/** Gross trade amount `quantity * unitPrice`, rounded half away from zero. */
export function tradeTotal(quantity: string, unitPrice: Minor): Minor {
	try {
		return computeConvertedMinorValue({
			quantity,
			unitMinor: unitPrice,
			quoteCurrencyExponent: 0,
			budgetCurrencyExponent: 0,
			fxRate: "1",
		});
	} catch (error) {
		if (error instanceof RangeError) {
			throw new InvestmentTransactionRefusal("Trade total exceeds safe range");
		}
		throw error;
	}
}

function toSafeMinor(value: bigint, what: string): Minor {
	const asNumber = Number(value);
	if (!Number.isSafeInteger(asNumber)) {
		throw new InvestmentTransactionRefusal(`${what} exceeds safe range`);
	}
	return asNumber;
}

function requireStorableQuantity(quantity: string): string {
	if (!isValidHoldingQuantity(quantity)) {
		throw new InvestmentTransactionRefusal(
			"Resulting quantity needs more than 18 integer or decimal digits",
		);
	}
	return quantity;
}

function requirePosition(
	position: HoldingPosition | null,
	kind: InvestmentTransactionKind,
): HoldingPosition {
	if (!position) {
		throw new InvestmentTransactionRefusal(`A ${kind} needs a holding`);
	}
	return position;
}

/**
 * Weighted average after a buy:
 * `((oldQty * oldAvg) + totalAmount + fees) / (oldQty + buyQty)`.
 */
function buy(
	position: HoldingPosition,
	amounts: InvestmentTransactionAmounts,
): HoldingPosition {
	const old = parseDecimal(position.quantity);
	const bought = parseDecimal(amounts.quantity);
	const scale = Math.max(old.scale, bought.scale);
	const oldUnits = old.unscaled * pow10BigInt(scale - old.scale);
	const boughtUnits = bought.unscaled * pow10BigInt(scale - bought.scale);
	const cost = BigInt(amounts.totalAmount) + BigInt(amounts.fees);
	const averageCostBasis = divideAndRoundHalfAwayFromZero(
		oldUnits * BigInt(position.averageCostBasis) + cost * pow10BigInt(scale),
		oldUnits + boughtUnits,
	);
	return {
		quantity: requireStorableQuantity(
			addDecimalStrings(position.quantity, amounts.quantity),
		),
		averageCostBasis: toSafeMinor(averageCostBasis, "Average cost basis"),
	};
}

function sell(
	position: HoldingPosition,
	amounts: InvestmentTransactionAmounts,
): HoldingPosition {
	if (compareDecimalStrings(amounts.quantity, position.quantity) > 0) {
		throw new InvestmentTransactionRefusal(
			`Cannot sell ${amounts.quantity} units; only ${position.quantity} held`,
		);
	}
	const quantity = subtractDecimalStrings(position.quantity, amounts.quantity);
	return {
		quantity,
		averageCostBasis: quantity === "0" ? 0 : position.averageCostBasis,
	};
}

/** Quantity times the factor; average cost divided by it, so total cost holds. */
function split(position: HoldingPosition, factor: string): HoldingPosition {
	const parsed = parseDecimal(factor);
	const averageCostBasis = divideAndRoundHalfAwayFromZero(
		BigInt(position.averageCostBasis) * pow10BigInt(parsed.scale),
		parsed.unscaled,
	);
	return {
		quantity: requireStorableQuantity(
			multiplyDecimalStrings(position.quantity, factor),
		),
		averageCostBasis: toSafeMinor(averageCostBasis, "Average cost basis"),
	};
}

const POSITION_EFFECTS: Record<
	InvestmentPositionEffect,
	(
		position: HoldingPosition,
		amounts: InvestmentTransactionAmounts,
	) => HoldingPosition
> = {
	buy,
	sell,
	split: (position, amounts) => split(position, amounts.quantity),
};

/**
 * The effect of one Investment Transaction on its Holding and the account's
 * cash settlement balance, following the kind's traits. Fees always reduce
 * cash: an outflow pays `totalAmount + fees`; an inflow brings in
 * `totalAmount - fees`.
 */
export function applyInvestmentTransaction(
	position: HoldingPosition | null,
	amounts: InvestmentTransactionAmounts,
): InvestmentTransactionEffect {
	const traits = INVESTMENT_TRANSACTION_KIND_TRAITS[amounts.kind];
	const nextPosition = traits.position
		? POSITION_EFFECTS[traits.position](
				requirePosition(position, amounts.kind),
				amounts,
			)
		: null;
	let cashDelta = 0;
	if (
		investmentTransactionMovesCash(amounts.kind, amounts.adjustCashSettlement)
	) {
		cashDelta =
			traits.cash === "outflow"
				? -(amounts.totalAmount + amounts.fees)
				: amounts.totalAmount - amounts.fees;
		if (!Number.isSafeInteger(cashDelta)) {
			throw new InvestmentTransactionRefusal("Cash amount exceeds safe range");
		}
	}
	return { position: nextPosition, cashDelta };
}
