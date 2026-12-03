import { describe, expect, it } from "vitest";
import {
	evaluateMinorExpression,
	parseMathExpression,
} from "@/lib/math-expression";

describe("parseMathExpression", () => {
	it.each([
		["2 + 3 * 4", 14],
		["(2 + 3) * 4", 20],
		["20 / 5 / 2", 2],
		["9 - 5 - 2", 2],
		["-(2 + 3) * -+2 + .5", 10.5],
		["$1,250.25 - (€200 + ¥50.)", 1000.25],
	])("evaluates %s", (input, value) => {
		expect(parseMathExpression(input)).toBe(value);
	});

	it.each([
		"",
		"$ ",
		"1/0",
		"1/(1/0)",
		"1+",
		"(1+2",
		"1+2)",
		"1.2.3",
		"1e3",
		"2(3)",
		"alert(1)",
		"2 ** 3",
		"1;2",
	])("rejects invalid input %s", (input) => {
		expect(parseMathExpression(input)).toBeNull();
	});

	it("rejects unbounded nesting without a stack error", () => {
		expect(
			parseMathExpression(`${"(".repeat(10_000)}1${")".repeat(10_000)}`),
		).toBeNull();
	});
});

describe("evaluateMinorExpression", () => {
	it("rounds currency minor units only after evaluating the entire expression", () => {
		expect(evaluateMinorExpression("$1 / 3 * 2", "USD")).toBe(67);
		expect(evaluateMinorExpression("1.005", "USD")).toBe(101);
		expect(evaluateMinorExpression("¥100 / 3", "JPY")).toBe(33);
		expect(evaluateMinorExpression("1.234 + 0.0006", "KWD")).toBe(1235);
		expect(evaluateMinorExpression("-0.001", "USD")).toBe(0);
		expect(evaluateMinorExpression("1 / 0", "EUR")).toBeNull();
		expect(evaluateMinorExpression("9999999999999999", "EUR")).toBeNull();
	});
});
