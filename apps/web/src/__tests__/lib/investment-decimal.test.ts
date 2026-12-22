import { describe, expect, it } from "vitest";
import {
	computeAllocationPercentages,
	computeConvertedMinorValue,
	computePercentageString,
	normalizeDecimalString,
	parseDecimal,
} from "@/lib/investments/decimal";
import {
	defaultPriceResolver,
	fxPairKey,
	identityFxRateResolver,
} from "@/lib/investments/resolvers";

describe("investment exact decimal math", () => {
	it("parses and normalizes fractional equity and 8-decimal crypto quantities", () => {
		expect(parseDecimal("12.345678")).toEqual({
			unscaled: 12_345_678n,
			scale: 6,
		});
		expect(parseDecimal("0.00000001")).toEqual({ unscaled: 1n, scale: 8 });
		expect(normalizeDecimalString("0012.3400")).toBe("12.34");
		expect(normalizeDecimalString("0.00000000")).toBe("0");
		expect(normalizeDecimalString("0.00000001")).toBe("0.00000001");
		expect(normalizeDecimalString("100.00")).toBe("100");
		expect(() => parseDecimal("1e-8")).toThrow();
		expect(() => parseDecimal("")).toThrow();
		expect(() => parseDecimal("-5")).toThrow();
	});

	it("computes exact worked-example market value, cost basis, and gain % without float drift", () => {
		const marketValue = computeConvertedMinorValue({
			quantity: "0.12345678",
			unitMinor: 8_000_000, // $80,000.00
			quoteCurrencyExponent: 2,
			budgetCurrencyExponent: 2,
			fxRate: "1",
		});
		const totalCostBasis = computeConvertedMinorValue({
			quantity: "0.12345678",
			unitMinor: 6_000_000, // $60,000.00
			quoteCurrencyExponent: 2,
			budgetCurrencyExponent: 2,
			fxRate: "1",
		});
		const unrealizedGain = marketValue - totalCostBasis;
		const gainPct = computePercentageString(
			BigInt(unrealizedGain),
			BigInt(totalCostBasis),
		);

		expect(marketValue).toBe(987_654); // $9,876.54
		expect(totalCostBasis).toBe(740_741); // $7,407.41
		expect(unrealizedGain).toBe(246_913); // +$2,469.13
		expect(gainPct).toBe("33.33");
	});

	it("avoids IEEE-754 rounding traps for fractional shares and satoshis", () => {
		// In IEEE-754 float: 1.005 * 100 === 100.49999999999999 (rounds to 100 instead of 101).
		expect(
			computeConvertedMinorValue({
				quantity: "1.005",
				unitMinor: 100,
				quoteCurrencyExponent: 2,
				budgetCurrencyExponent: 2,
				fxRate: "1",
			}),
		).toBe(101);

		// Fractional equity 12.345678 shares @ $100.00 => 123456.78 cents => 123457 ($1,234.57)
		expect(
			computeConvertedMinorValue({
				quantity: "12.345678",
				unitMinor: 10_000,
				quoteCurrencyExponent: 2,
				budgetCurrencyExponent: 2,
				fxRate: "1",
			}),
		).toBe(123_457);

		// 1 satoshi (0.00000001 BTC) @ $80,000.00 => 0.08 cents => 0
		expect(
			computeConvertedMinorValue({
				quantity: "0.00000001",
				unitMinor: 8_000_000,
				quoteCurrencyExponent: 2,
				budgetCurrencyExponent: 2,
				fxRate: "1",
			}),
		).toBe(0);

		// 1 satoshi @ $100,000,000.00 => exactly 100 cents ($1.00)
		expect(
			computeConvertedMinorValue({
				quantity: "0.00000001",
				unitMinor: 10_000_000_000,
				quoteCurrencyExponent: 2,
				budgetCurrencyExponent: 2,
				fxRate: "1",
			}),
		).toBe(100);
	});

	it("handles cross-currency FX rates and differing minor-unit exponents", () => {
		// 10 shares @ ¥1,500 (JPY exponent 0) * 0.0065 USD/JPY -> $97.50 (9750 USD cents)
		expect(
			computeConvertedMinorValue({
				quantity: "10",
				unitMinor: 1500,
				quoteCurrencyExponent: 0,
				budgetCurrencyExponent: 2,
				fxRate: "0.0065",
			}),
		).toBe(9750);

		// 2.5 shares @ €100.00 (EUR exponent 2) * 162.5 JPY/EUR -> ¥40,625 (JPY exponent 0)
		expect(
			computeConvertedMinorValue({
				quantity: "2.5",
				unitMinor: 10_000,
				quoteCurrencyExponent: 2,
				budgetCurrencyExponent: 0,
				fxRate: "162.5",
			}),
		).toBe(40_625);

		// 1 share @ $10.00 (USD exp 2) * 0.307 KWD/USD -> 3.070 KWD (3070 fils, KWD exp 3)
		expect(
			computeConvertedMinorValue({
				quantity: "1",
				unitMinor: 1000,
				quoteCurrencyExponent: 2,
				budgetCurrencyExponent: 3,
				fxRate: "0.307",
			}),
		).toBe(3070);
	});

	it("computes signed gain/loss percentages and exact allocation percentages", () => {
		expect(computePercentageString(-500n, 2000n)).toBe("-25.00");
		expect(computePercentageString(0n, 2000n)).toBe("0.00");
		expect(computePercentageString(500n, 0n)).toBeNull();

		const slices = computeAllocationPercentages([
			{ key: "us_equity", value: 600_000 },
			{ key: "fixed_income", value: 300_000 },
			{ key: "crypto", value: 100_000 },
		]);
		expect(slices).toEqual([
			{ key: "us_equity", value: 600_000, percentage: "60.00" },
			{ key: "fixed_income", value: 300_000, percentage: "30.00" },
			{ key: "crypto", value: 100_000, percentage: "10.00" },
		]);
	});

	it("resolves manual prices and identity FX rates while gracefully marking market and foreign-currency items unavailable", () => {
		const prices = defaultPriceResolver.resolvePrices("budget-1", [
			{
				id: "h1",
				symbol: "BTC",
				assetClass: "crypto",
				quoteCurrency: "USD",
				pricingSource: "manual",
				manualPrice: 8_000_000,
			},
			{
				id: "h2",
				symbol: "VTI",
				assetClass: "us_equity",
				quoteCurrency: "USD",
				pricingSource: "market",
				manualPrice: null,
			},
		]);
		expect(prices.get("h1")).toEqual({
			unitPrice: 8_000_000,
			currency: "USD",
			source: "manual",
		});
		expect(prices.get("h2")).toEqual({
			unitPrice: null,
			currency: "USD",
			source: "market",
		});

		const rates = identityFxRateResolver.resolveRates("budget-1", [
			{ baseCurrency: "USD", quoteCurrency: "USD" },
			{ baseCurrency: "EUR", quoteCurrency: "USD" },
		]);
		expect(rates.get(fxPairKey("USD", "USD"))).toEqual({ rate: "1" });
		expect(rates.get(fxPairKey("EUR", "USD"))).toEqual({ rate: null });
	});
});
