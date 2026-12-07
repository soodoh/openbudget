import { describe, expect, it } from "vitest";
import type { Minor, Month } from "@/lib/contracts/common";
import {
	computeRolloverSeries,
	type RolloverAdjustment,
} from "@/lib/planning/forecast-rollover";

const MONTHS: Month[] = ["2026-12", "2027-01", "2027-02", "2027-03"];

function dining(adjustments: RolloverAdjustment[]) {
	const actual: Record<Month, Minor> = {
		"2026-11": 30000,
		"2026-12": 30000,
		"2027-01": 32000,
		"2027-02": 10000,
	};
	const series = computeRolloverSeries({
		months: MONTHS,
		settings: {
			enabled: true,
			startMonth: "2026-11",
			startBalance: 8000,
			disabledFromMonth: null,
			earlierPeriods: [],
		},
		planned: () => 30000,
		actual: (month) => actual[month] ?? 0,
		adjustments,
	});
	return MONTHS.map((month) => {
		const entry = series.get(month);
		return [entry?.rolloverCarry, entry?.remaining];
	});
}

describe("Rollover series adjustments", () => {
	it("carries a Move in a month into its Remaining and every later month", () => {
		expect(dining([])).toEqual([
			[8000, 8000],
			[8000, 6000],
			[6000, 26000],
			[26000, 56000],
		]);
		expect(dining([{ kind: "move", month: "2026-12", amount: -5000 }])).toEqual(
			[
				[8000, 3000],
				[3000, 1000],
				[1000, 21000],
				[21000, 51000],
			],
		);
	});

	it("replaces the prior Rollover from a Reset month onward with a signed balance", () => {
		expect(dining([{ kind: "reset", month: "2027-02", balance: 0 }])).toEqual([
			[8000, 8000],
			[8000, 6000],
			[0, 20000],
			[20000, 50000],
		]);
		expect(
			dining([
				{ kind: "move", month: "2026-12", amount: -5000 },
				{ kind: "reset", month: "2027-02", balance: -2000 },
			]),
		).toEqual([
			[8000, 3000],
			[3000, 1000],
			[-2000, 18000],
			[18000, 48000],
		]);
	});
});
