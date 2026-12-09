import { z } from "zod";

/**
 * An amount in the currency's native integer minor units (cents for USD,
 * yen for JPY, fils for KWD). Never YNAB-style milliunits.
 */
export const minorUnitAmount = z
	.int()
	.describe("Integer amount in the currency's minor units");

/** Spread into every response object that carries amounts. */
export const currencyFields = {
	currency: z.string().describe("ISO 4217 currency code"),
	minor_unit_exponent: z
		.int()
		.min(0)
		.max(3)
		.describe(
			"Decimal places of `currency`: an amount of 1234 with exponent 2 is 12.34",
		),
};
