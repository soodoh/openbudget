import { describe, expect, it } from "vitest";
import { addDays, chunkDayRange, dayDistance } from "@/lib/contracts/common";

describe("day math", () => {
	it("adds and subtracts days across month, year and leap-day boundaries", () => {
		expect(addDays("2025-11-30", 1)).toBe("2025-12-01");
		expect(addDays("2025-12-31", 1)).toBe("2026-01-01");
		expect(addDays("2024-03-01", -1)).toBe("2024-02-29");
		expect(addDays("2025-12-01", 0)).toBe("2025-12-01");
	});

	it("measures the absolute distance in days", () => {
		expect(dayDistance("2025-12-01", "2025-12-11")).toBe(10);
		expect(dayDistance("2025-12-11", "2025-12-01")).toBe(10);
		expect(dayDistance("2024-02-28", "2024-03-01")).toBe(2);
	});

	it("splits a 200-day range into contiguous windows of at most 90 days", () => {
		expect(chunkDayRange("2025-01-01", "2025-07-19", 90)).toEqual([
			{ start: "2025-01-01", end: "2025-03-31" },
			{ start: "2025-04-01", end: "2025-06-29" },
			{ start: "2025-06-30", end: "2025-07-19" },
		]);
	});

	it("returns one window for a short range and none for an empty one", () => {
		expect(chunkDayRange("2025-12-01", "2025-12-01", 90)).toEqual([
			{ start: "2025-12-01", end: "2025-12-01" },
		]);
		expect(chunkDayRange("2025-12-02", "2025-12-01", 90)).toEqual([]);
	});
});
