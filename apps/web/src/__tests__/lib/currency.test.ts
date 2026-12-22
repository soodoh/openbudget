import { describe, expect, it } from "vitest";
import {
	CURATED_CURRENCIES,
	formatCurrency,
	formatMinorForInput,
	formatSafeCurrency,
	fromMinorUnits,
	getMinorUnitExponent,
	isSupportedCurrency,
	toMinorUnits,
} from "@/lib/currency";

describe("currency", () => {
	it("supports the curated ISO currency codes and rejects unknown codes", () => {
		expect(CURATED_CURRENCIES).toContain("JPY");
		expect(CURATED_CURRENCIES).toContain("KWD");
		expect(CURATED_CURRENCIES.every(isSupportedCurrency)).toBe(true);
		expect(isSupportedCurrency("XYZ")).toBe(false);
		expect(isSupportedCurrency("usd")).toBe(false);
	});

	it("formats currency with the selected locale and currency exponent", () => {
		expect(formatCurrency(123456, "USD")).toBe("$1,234.56");
		expect(formatCurrency(123456, "EUR", "de-DE")).toBe("1.234,56\u00a0€");
		expect(formatCurrency(1500, "JPY")).toBe("¥1,500");
		expect(formatCurrency(1234, "KWD")).toBe("KWD\u00a01.234");
	});

	it("falls back safely instead of throwing RangeError on unsupported currencies", () => {
		expect(formatSafeCurrency(123456, "USD")).toBe("$1,234.56");
		expect(formatSafeCurrency(-15000, "NOT_ISO")).toBe("-150.00 NOT_ISO");
	});

	it("formats unlocalized inputs with exactly the currency exponent", () => {
		expect(formatMinorForInput(-123456, "USD")).toBe("-1234.56");
		expect(formatMinorForInput(1234, "JPY")).toBe("1234");
		expect(formatMinorForInput(1200, "BHD")).toBe("1.200");
		expect(formatMinorForInput(Number.MAX_SAFE_INTEGER - 1, "USD")).toBe(
			"90071992547409.90",
		);
	});

	describe("getMinorUnitExponent", () => {
		it("returns 2 for USD", () => {
			expect(getMinorUnitExponent("USD")).toBe(2);
		});

		it("returns 2 for EUR", () => {
			expect(getMinorUnitExponent("EUR")).toBe(2);
		});

		it("returns 0 for JPY", () => {
			expect(getMinorUnitExponent("JPY")).toBe(0);
		});

		it("returns 3 for BHD", () => {
			expect(getMinorUnitExponent("BHD")).toBe(3);
		});

		it("defaults to 2 for unknown currencies", () => {
			expect(getMinorUnitExponent("XYZ")).toBe(2);
		});
	});

	describe("toMinorUnits", () => {
		it("converts 45.67 USD to 4567", () => {
			expect(toMinorUnits(45.67, "USD")).toBe(4567);
		});

		it("converts 1000 JPY to 1000", () => {
			expect(toMinorUnits(1000, "JPY")).toBe(1000);
		});

		it("converts 1.234 BHD to 1234", () => {
			expect(toMinorUnits(1.234, "BHD")).toBe(1234);
		});
	});

	describe("fromMinorUnits", () => {
		it("converts 4567 USD cents to 45.67", () => {
			expect(fromMinorUnits(4567, "USD")).toBe(45.67);
		});

		it("converts 1000 JPY to 1000", () => {
			expect(fromMinorUnits(1000, "JPY")).toBe(1000);
		});

		it("converts 1234 BHD fils to 1.234", () => {
			expect(fromMinorUnits(1234, "BHD")).toBe(1.234);
		});
	});
});
