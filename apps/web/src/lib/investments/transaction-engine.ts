import {
	INVESTMENT_TRANSACTION_KIND_TRAITS,
	type InvestmentHoldingEffect,
	type InvestmentTransactionKind,
	investmentTransactionMovesCash,
	isIsoCurrencyCode,
	type Minor,
} from "@/lib/contracts/common";
import {
	createInvestmentTransactionInputSchema,
	isValidHoldingQuantity,
} from "@/lib/contracts/investments";
import {
	addDecimalStrings,
	alignScales,
	compareDecimalStrings,
	computeConvertedMinorValue,
	divideAndRoundHalfAwayFromZero,
	multiplyDecimalStrings,
	parseDecimal,
	pow10BigInt,
	subtractDecimalStrings,
} from "./decimal";

/** A Holding's state: exact decimal quantity and per-unit average cost. */
export interface HoldingState {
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
	/** The Holding's state after the transaction, or `null` if untouched. */
	holding: HoldingState | null;
	/** Signed change to the account's cash settlement balance. */
	cashDelta: Minor;
}

/** A transaction the Holding can't absorb (for example an oversell). */
export class InvestmentTransactionRefusal extends Error {
	constructor(message: string) {
		super(message);
		this.name = "InvestmentTransactionRefusal";
	}
}

/** Gross amount `quantity * unitPrice`, rounded half away from zero. */
export function investmentTransactionTotal(
	quantity: string,
	unitPrice: Minor,
): Minor {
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
			throw new InvestmentTransactionRefusal("Total amount exceeds safe range");
		}
		throw error;
	}
}

/**
 * The `totalAmount` an Investment Transaction is stored with: quantity times
 * unit price for a kind with a unit price, else the entered amount, 0 when the
 * kind carries none.
 */
export function recordedTotalAmount({
	kind,
	quantity,
	unitPrice,
	totalAmount,
}: Pick<InvestmentTransactionAmounts, "kind" | "quantity" | "unitPrice"> & {
	totalAmount: Minor | undefined;
}): Minor {
	const traits = INVESTMENT_TRANSACTION_KIND_TRAITS[kind];
	if (traits.unitPrice) return investmentTransactionTotal(quantity, unitPrice);
	return traits.amount ? (totalAmount ?? 0) : 0;
}

/** A stored **Investment Transaction**'s fields that carry a rule. */
export interface InvestmentTransactionRecord
	extends Omit<InvestmentTransactionAmounts, "adjustCashSettlement"> {
	date: string;
	holdingId: string | null;
	currency: string;
	memo: string | null;
}

/**
 * Why `record` isn't one the app could have stored, or `null` when it is: the
 * rules for recording one, except that its Holding may have been deleted since.
 */
export function investmentTransactionRecordRefusal(
	record: InvestmentTransactionRecord,
): string | null {
	const traits = INVESTMENT_TRANSACTION_KIND_TRAITS[record.kind];
	const parsed = createInvestmentTransactionInputSchema.safeParse({
		...record,
		holdingId:
			record.holdingId ??
			(traits.holding === "required" ? "deleted-holding" : null),
		// Kinds without an entered amount store a derived one, checked below.
		totalAmount: traits.amount ? record.totalAmount : undefined,
	});
	if (!parsed.success)
		return parsed.error.issues[0]?.message ?? "Invalid Investment Transaction";
	if (!isIsoCurrencyCode(record.currency))
		return `Invalid currency ${record.currency}`;
	try {
		if (record.totalAmount === recordedTotalAmount(record)) return null;
	} catch (error) {
		if (error instanceof InvestmentTransactionRefusal) return error.message;
		throw error;
	}
	return traits.unitPrice
		? "The total isn't its quantity times its unit price"
		: `A ${record.kind} carries no amount`;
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

function requireHoldingState(
	state: HoldingState | null,
	kind: InvestmentTransactionKind,
): HoldingState {
	if (!state) {
		throw new InvestmentTransactionRefusal(`A ${kind} needs a holding`);
	}
	return state;
}

/**
 * Weighted average after a buy:
 * `((oldQty * oldAvg) + totalAmount + fees) / (oldQty + buyQty)`.
 */
function buy(
	state: HoldingState,
	amounts: InvestmentTransactionAmounts,
): HoldingState {
	const {
		a: oldUnits,
		b: boughtUnits,
		scale,
	} = alignScales(parseDecimal(state.quantity), parseDecimal(amounts.quantity));
	const cost = BigInt(amounts.totalAmount) + BigInt(amounts.fees);
	const averageCostBasis = divideAndRoundHalfAwayFromZero(
		oldUnits * BigInt(state.averageCostBasis) + cost * pow10BigInt(scale),
		oldUnits + boughtUnits,
	);
	return {
		quantity: requireStorableQuantity(
			addDecimalStrings(state.quantity, amounts.quantity),
		),
		averageCostBasis: toSafeMinor(averageCostBasis, "Average cost basis"),
	};
}

function sell(
	state: HoldingState,
	amounts: InvestmentTransactionAmounts,
): HoldingState {
	if (compareDecimalStrings(amounts.quantity, state.quantity) > 0) {
		throw new InvestmentTransactionRefusal(
			`Cannot sell ${amounts.quantity} units; only ${state.quantity} held`,
		);
	}
	const quantity = subtractDecimalStrings(state.quantity, amounts.quantity);
	return {
		quantity,
		averageCostBasis: quantity === "0" ? 0 : state.averageCostBasis,
	};
}

/** Quantity times the factor; average cost divided by it, so total cost holds. */
function split(state: HoldingState, factor: string): HoldingState {
	const parsed = parseDecimal(factor);
	const averageCostBasis = divideAndRoundHalfAwayFromZero(
		BigInt(state.averageCostBasis) * pow10BigInt(parsed.scale),
		parsed.unscaled,
	);
	return {
		quantity: requireStorableQuantity(
			multiplyDecimalStrings(state.quantity, factor),
		),
		averageCostBasis: toSafeMinor(averageCostBasis, "Average cost basis"),
	};
}

const HOLDING_EFFECTS: Record<
	InvestmentHoldingEffect,
	(state: HoldingState, amounts: InvestmentTransactionAmounts) => HoldingState
> = {
	buy,
	sell,
	split: (state, amounts) => split(state, amounts.quantity),
};

/**
 * The effect of one Investment Transaction on its Holding and the account's
 * cash settlement balance, following the kind's traits. Fees always reduce
 * cash: an outflow pays `totalAmount + fees`; an inflow brings in
 * `totalAmount - fees`.
 */
export function applyInvestmentTransaction(
	state: HoldingState | null,
	amounts: InvestmentTransactionAmounts,
): InvestmentTransactionEffect {
	const traits = INVESTMENT_TRANSACTION_KIND_TRAITS[amounts.kind];
	const nextHolding = traits.holdingEffect
		? HOLDING_EFFECTS[traits.holdingEffect](
				requireHoldingState(state, amounts.kind),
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
	return { holding: nextHolding, cashDelta };
}
