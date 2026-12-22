import type { Minor } from "@/lib/contracts/common";

export interface ParsedDecimal {
	unscaled: bigint;
	scale: number;
}

const UNSIGNED_DECIMAL_RE = /^\d+(?:\.\d+)?$/;

/**
 * Parse a non-negative exact decimal string into a `BigInt` unscaled integer
 * and fractional scale. Rejects scientific notation, negatives, and malformed text.
 */
export function parseDecimal(input: string): ParsedDecimal {
	const trimmed = input.trim();
	if (!UNSIGNED_DECIMAL_RE.test(trimmed)) {
		throw new RangeError(`Invalid decimal value: "${input}"`);
	}
	const dotIndex = trimmed.indexOf(".");
	if (dotIndex === -1) {
		return { unscaled: BigInt(trimmed), scale: 0 };
	}
	const integerPart = trimmed.slice(0, dotIndex);
	const fractionPart = trimmed.slice(dotIndex + 1);
	return {
		unscaled: BigInt(`${integerPart}${fractionPart}`),
		scale: fractionPart.length,
	};
}

/**
 * Normalize a non-negative decimal string by stripping redundant leading and
 * trailing zeroes (e.g. `"0012.3400"` -> `"12.34"`, `"0.00000000"` -> `"0"`).
 */
export function normalizeDecimalString(input: string): string {
	const trimmed = input.trim();
	if (!UNSIGNED_DECIMAL_RE.test(trimmed)) {
		throw new RangeError(`Invalid decimal value: "${input}"`);
	}
	const [rawInteger, rawFraction = ""] = trimmed.split(".");
	const integer = rawInteger.replace(/^0+(?=\d)/, "");
	const fraction = rawFraction.replace(/0+$/, "");
	return fraction.length > 0 ? `${integer}.${fraction}` : integer;
}

/** The plain, normalized decimal string of a parsed decimal. */
export function formatDecimal({ unscaled, scale }: ParsedDecimal): string {
	const digits = unscaled.toString().padStart(scale + 1, "0");
	return normalizeDecimalString(
		scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`,
	);
}

/**
 * Exact integer division rounded half away from zero (`0.5 -> 1`, `-0.5 -> -1`).
 */
export function divideAndRoundHalfAwayFromZero(
	numerator: bigint,
	denominator: bigint,
): bigint {
	if (denominator === 0n) {
		throw new RangeError("Division by zero");
	}
	const negative = numerator < 0n !== denominator < 0n;
	const absNum = numerator < 0n ? -numerator : numerator;
	const absDen = denominator < 0n ? -denominator : denominator;
	const quotient = absNum / absDen;
	const remainder = absNum % absDen;
	const rounded = remainder * 2n >= absDen ? quotient + 1n : quotient;
	return negative ? -rounded : rounded;
}

export function pow10BigInt(exponent: number): bigint {
	if (!Number.isInteger(exponent) || exponent < 0) {
		throw new RangeError(
			`Expected a non-negative integer exponent: ${exponent}`,
		);
	}
	return 10n ** BigInt(exponent);
}

/**
 * Compute `quantity * unitMinor * fxRate` converted from `quoteCurrency` minor
 * units into `budgetCurrency` minor units using exact `BigInt` rational math.
 */
export function computeConvertedMinorValue({
	quantity,
	unitMinor,
	quoteCurrencyExponent,
	budgetCurrencyExponent,
	fxRate,
}: {
	quantity: string;
	unitMinor: Minor;
	quoteCurrencyExponent: number;
	budgetCurrencyExponent: number;
	fxRate: string;
}): Minor {
	if (!Number.isSafeInteger(unitMinor)) {
		throw new RangeError("Unit minor amount must be a safe integer");
	}
	const qty = parseDecimal(quantity);
	const fx = parseDecimal(fxRate);
	const exponentDiff = budgetCurrencyExponent - quoteCurrencyExponent;
	let numerator = qty.unscaled * BigInt(unitMinor) * fx.unscaled;
	let denominatorScale = qty.scale + fx.scale;
	if (exponentDiff > 0) {
		numerator *= pow10BigInt(exponentDiff);
	} else if (exponentDiff < 0) {
		denominatorScale += -exponentDiff;
	}
	return toSafeMinor(
		divideAndRoundHalfAwayFromZero(numerator, pow10BigInt(denominatorScale)),
	);
}

function toSafeMinor(rounded: bigint): Minor {
	const asNumber = Number(rounded);
	if (!Number.isSafeInteger(asNumber)) {
		throw new RangeError("Computed valuation exceeds safe integer range");
	}
	return asNumber;
}

/**
 * The product of exact decimals (such as `quantity * price * rate`), optionally
 * divided by another, in minor units of a currency. It rounds once, at the end,
 * so a sub-cent unit price keeps its full precision.
 */
export function computeMinorProduct({
	factors,
	divisor = "1",
	currencyExponent,
}: {
	factors: readonly string[];
	divisor?: string;
	currencyExponent: number;
}): Minor {
	const parsed = factors.map(parseDecimal);
	const by = parseDecimal(divisor);
	const numerator = parsed.reduce((product, f) => product * f.unscaled, 1n);
	const scale = parsed.reduce((sum, f) => sum + f.scale, 0);
	return toSafeMinor(
		divideAndRoundHalfAwayFromZero(
			numerator * pow10BigInt(currencyExponent + by.scale),
			by.unscaled * pow10BigInt(scale),
		),
	);
}

/**
 * Format `(numerator / denominator) * 100` as an exact decimal string rounded
 * half away from zero to `decimalPlaces` digits (e.g. `"33.33"`, `"-25.00"`).
 * Returns `null` when `denominator === 0n`.
 */
export function computePercentageString(
	numerator: bigint,
	denominator: bigint,
	decimalPlaces = 2,
): string | null {
	if (denominator === 0n) return null;
	const factor = pow10BigInt(decimalPlaces + 2); // * 100 * 10^decimalPlaces
	const scaled = divideAndRoundHalfAwayFromZero(
		numerator * factor,
		denominator,
	);
	const negative = scaled < 0n;
	const absScaled = negative ? -scaled : scaled;
	if (decimalPlaces === 0) {
		return `${negative ? "-" : ""}${absScaled.toString()}`;
	}
	const digits = absScaled.toString().padStart(decimalPlaces + 1, "0");
	const integerPart = digits.slice(0, -decimalPlaces);
	const fractionPart = digits.slice(-decimalPlaces);
	return `${negative ? "-" : ""}${integerPart}.${fractionPart}`;
}

/**
 * Compute exact asset-class allocation percentages across non-negative slices.
 */
export function computeAllocationPercentages<K>(
	slices: readonly { key: K; value: Minor }[],
): Array<{ key: K; value: Minor; percentage: string }> {
	const total = slices.reduce(
		(sum, slice) => sum + (slice.value > 0 ? BigInt(slice.value) : 0n),
		0n,
	);
	if (total === 0n) {
		return slices.map((slice) => ({ ...slice, percentage: "0.00" }));
	}
	return slices.map((slice) => ({
		...slice,
		percentage:
			computePercentageString(
				slice.value > 0 ? BigInt(slice.value) : 0n,
				total,
				2,
			) ?? "0.00",
	}));
}

/** Bring two decimals to a common scale so their unscaled values compare and add. */
export function alignScales(
	a: ParsedDecimal,
	b: ParsedDecimal,
): { a: bigint; b: bigint; scale: number } {
	const scale = Math.max(a.scale, b.scale);
	return {
		a: a.unscaled * pow10BigInt(scale - a.scale),
		b: b.unscaled * pow10BigInt(scale - b.scale),
		scale,
	};
}

/** Exact `a + b` for non-negative decimal strings. */
export function addDecimalStrings(a: string, b: string): string {
	const aligned = alignScales(parseDecimal(a), parseDecimal(b));
	return formatDecimal({
		unscaled: aligned.a + aligned.b,
		scale: aligned.scale,
	});
}

/** Exact `a - b` for non-negative decimal strings; throws when `b > a`. */
export function subtractDecimalStrings(a: string, b: string): string {
	const aligned = alignScales(parseDecimal(a), parseDecimal(b));
	if (aligned.b > aligned.a) {
		throw new RangeError("Decimal subtraction would go negative");
	}
	return formatDecimal({
		unscaled: aligned.a - aligned.b,
		scale: aligned.scale,
	});
}

/** Exact `a * b` for non-negative decimal strings. */
export function multiplyDecimalStrings(a: string, b: string): string {
	const pa = parseDecimal(a);
	const pb = parseDecimal(b);
	return formatDecimal({
		unscaled: pa.unscaled * pb.unscaled,
		scale: pa.scale + pb.scale,
	});
}

/** Compare non-negative decimal strings: `-1`, `0`, or `1`. */
export function compareDecimalStrings(a: string, b: string): -1 | 0 | 1 {
	const aligned = alignScales(parseDecimal(a), parseDecimal(b));
	if (aligned.a === aligned.b) return 0;
	return aligned.a < aligned.b ? -1 : 1;
}
