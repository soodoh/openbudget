const ZERO_DECIMAL_CURRENCIES = new Set([
	"BIF",
	"CLP",
	"DJF",
	"GNF",
	"ISK",
	"JPY",
	"KMF",
	"KRW",
	"PYG",
	"RWF",
	"UGX",
	"VND",
	"VUV",
	"XAF",
	"XOF",
	"XPF",
]);

const THREE_DECIMAL_CURRENCIES = new Set([
	"BHD",
	"IQD",
	"JOD",
	"KWD",
	"LYD",
	"OMR",
	"TND",
]);

export function getMinorUnitExponent(currencyCode: string): number {
	if (ZERO_DECIMAL_CURRENCIES.has(currencyCode)) return 0;
	if (THREE_DECIMAL_CURRENCIES.has(currencyCode)) return 3;
	return 2;
}

export function toMinorUnits(amount: number, currencyCode: string): number {
	const exponent = getMinorUnitExponent(currencyCode);
	if (exponent === 0 || !Number.isFinite(amount)) return Math.round(amount);
	// Shift the decimal before rounding so a value like 1.005 isn't scaled to 100.4999…
	const [coefficient, shift = "0"] = String(amount).split("e");
	return Math.round(Number(`${coefficient}e${Number(shift) + exponent}`));
}

export function fromMinorUnits(
	minorUnits: number,
	currencyCode: string,
): number {
	const exponent = getMinorUnitExponent(currencyCode);
	return minorUnits / 10 ** exponent;
}

/** Negates a minor-unit integer while normalizing `-0` to `0`. */
export function negateMinor(minorUnits: number): number {
	return minorUnits === 0 ? 0 : -minorUnits;
}

export const CURATED_CURRENCIES = [
	"USD",
	"EUR",
	"GBP",
	"CAD",
	"AUD",
	"JPY",
	"CHF",
	"NZD",
	"SEK",
	"NOK",
	"DKK",
	"MXN",
	"BRL",
	"INR",
	"SGD",
	"HKD",
	"KRW",
	"KWD",
	"BHD",
	"AED",
	"ARS",
	"CLP",
	"CNY",
	"COP",
	"CZK",
	"HUF",
	"IDR",
	"ILS",
	"ISK",
	"JOD",
	"MYR",
	"OMR",
	"PHP",
	"PLN",
	"RON",
	"SAR",
	"THB",
	"TRY",
	"TWD",
	"UAH",
	"VND",
	"ZAR",
] as const;

const supportedCurrencies = new Set<string>(CURATED_CURRENCIES);

export function isSupportedCurrency(
	code: unknown,
): code is (typeof CURATED_CURRENCIES)[number] {
	return typeof code === "string" && supportedCurrencies.has(code);
}

export function formatCurrency(
	minorUnits: number,
	currency: string,
	locale = "en-US",
): string {
	const decimals = getMinorUnitExponent(currency);
	return new Intl.NumberFormat(locale, {
		style: "currency",
		currency,
		minimumFractionDigits: decimals,
		maximumFractionDigits: decimals,
	}).format(fromMinorUnits(minorUnits, currency));
}

/**
 * Formats a minor-unit amount with `Intl.NumberFormat` when `currency` is a
 * supported ISO currency, falling back to `<decimal> <code>` so malformed or
 * unsupported source currencies never throw `RangeError`.
 */
export function formatSafeCurrency(
	minorUnits: number,
	currency: string,
	locale = "en-US",
): string {
	if (isSupportedCurrency(currency)) {
		return formatCurrency(minorUnits, currency, locale);
	}
	return `${formatMinorForInput(minorUnits, currency)} ${currency}`;
}

export function formatMinorForInput(
	minorUnits: number,
	currency: string,
): string {
	const decimals = getMinorUnitExponent(currency);
	if (decimals === 0 || !Number.isSafeInteger(minorUnits)) {
		return fromMinorUnits(minorUnits, currency).toFixed(decimals);
	}
	const digits = String(Math.abs(minorUnits)).padStart(decimals + 1, "0");
	return `${minorUnits < 0 ? "-" : ""}${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}
