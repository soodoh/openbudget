import { describe, expect, it } from "vitest";
import { distributeSplitRemainder } from "@/lib/distribute-split-remainder";

describe("distributeSplitRemainder", () => {
	it("balances the $1.03 outflow proportionally in minor units", () => {
		expect(distributeSplitRemainder([-51, -30, -19], -3)).toEqual([
			-52, -31, -20,
		]);
	});

	it("divides an all-zero split evenly, giving earlier lines the extra units", () => {
		expect(distributeSplitRemainder([0, 0, 0, 0], -6)).toEqual([
			-2, -2, -1, -1,
		]);
	});

	it("puts the rounding residual on the first of the tied largest lines", () => {
		expect(distributeSplitRemainder([-20, -40, -40], -1)).toEqual([
			-20, -41, -40,
		]);
	});

	it("uses absolute weights while applying a positive remainder to mixed flows", () => {
		expect(distributeSplitRemainder([-50, 30, -20], 7)).toEqual([-46, 32, -19]);
	});

	it("leaves a balanced split alone", () => {
		expect(distributeSplitRemainder([-51, 0, 30], 0)).toEqual([-51, 0, 30]);
	});
});
