import { z } from "zod";
import { getMinorUnitExponent } from "@/lib/currency";
import { BudgetService } from "@/lib/services/budget-service";
import type { LedgerDb } from "@/lib/services/payee-service";
import { ApiV1Error } from "./endpoint";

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

/** The Budget's `currencyFields` values. */
export function budgetCurrency(
	db: LedgerDb,
	budgetId: string,
): { currency: string; minor_unit_exponent: number } {
	const row = new BudgetService(db).getById(budgetId);
	if (!row) throw new ApiV1Error(404, "not_found", "Budget not found");
	return {
		currency: row.currency,
		minor_unit_exponent: getMinorUnitExponent(row.currency),
	};
}

/** An amount field in minor units of the Budget currency. */
export const minorAmount = (what: string) =>
	z.int().describe(`${what}, an integer in minor units of the Budget currency`);

export const calendarDay = z.iso.date().describe("A calendar day, YYYY-MM-DD");
