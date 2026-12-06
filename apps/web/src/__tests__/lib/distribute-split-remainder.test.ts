import { describe, expect, it } from "vitest";
import { distributeSplitRemainder } from "@/lib/distribute-split-remainder";

describe("distributeSplitRemainder", () => {
	it("balances the $1.03 outflow proportionally in minor units", () => {
		expect(distributeSplitRemainder([-51, -30, -19], -3n)).toEqual([
			-52, -31, -20,
		]);
	});

	it("divides an all-zero split evenly, giving earlier lines the extra units", () => {
		expect(distributeSplitRemainder([0, 0, 0, 0], -6n)).toEqual([
			-2, -2, -1, -1,
		]);
	});

	it("puts the rounding residual on the first of the tied largest lines", () => {
		expect(distributeSplitRemainder([-20, -40, -40], -1n)).toEqual([
			-20, -41, -40,
		]);
	});

	it("uses absolute weights while applying a positive remainder to mixed flows", () => {
		expect(distributeSplitRemainder([-50, 30, -20], 7n)).toEqual([
			-46, 32, -19,
		]);
	});

	it("does not reverse the direction of any adjustment to correct rounding", () => {
		expect(distributeSplitRemainder([100, 100, 100, 100], 2n)).toEqual([
			100, 100, 101, 101,
		]);
	});

	it("puts a share that would overflow on another line", () => {
		const max = Number.MAX_SAFE_INTEGER;
		expect(distributeSplitRemainder([max, -max], 2n)).toEqual([max, 2 - max]);
	});

	it("redistributes a capped share proportionally among the remaining lines", () => {
		const max = Number.MAX_SAFE_INTEGER;
		expect(
			distributeSplitRemainder([max, -max, -max], 9007199254740990n),
		).toEqual([max, -4503599627370496, -4503599627370496]);
	});

	it("leaves a balanced split alone", () => {
		expect(distributeSplitRemainder([-51, 0, 30], 0n)).toEqual([-51, 0, 30]);
	});
});
