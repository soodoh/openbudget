import { z } from "zod";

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
