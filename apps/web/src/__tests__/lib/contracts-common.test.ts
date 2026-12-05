import { afterEach, describe, expect, it, vi } from "vitest";
import {
	addMonths,
	compareMonths,
	detectBrowserTimezone,
	isValidBudgetMode,
	isValidCategoryGroupKind,
	isValidDay,
	isValidMinor,
	isValidMonth,
	isValidTimezone,
	lastDayOfMonth,
	monthFromDay,
	monthRange,
} from "@/lib/contracts";

afterEach(() => vi.restoreAllMocks());

describe("contract validators", () => {
	it("accepts only canonical months in the supported calendar", () => {
		expect(isValidMonth("0001-01")).toBe(true);
		expect(isValidMonth("9999-12")).toBe(true);
		for (const value of [
			null,
			202603,
			"2026-3",
			"2026-00",
			"2026-13",
			"0000-01",
			"2026-03\n",
		]) {
			expect(isValidMonth(value)).toBe(false);
		}
	});

	it("accepts only real Gregorian calendar days", () => {
		for (const value of [
			"2026-03-31",
			"2024-02-29",
			"2000-02-29",
			"0004-02-29",
		]) {
			expect(isValidDay(value)).toBe(true);
		}
		for (const value of [
			undefined,
			"2026-02-30",
			"2026-02-29",
			"1900-02-29",
			"2026-04-31",
			"2026-03-00",
			"2026-03-1",
			"2026-03-01\n",
		]) {
			expect(isValidDay(value)).toBe(false);
		}
	});

	it("accepts only safe integers, including negative minor amounts", () => {
		for (const value of [
			0,
			-100,
			Number.MAX_SAFE_INTEGER,
			Number.MIN_SAFE_INTEGER,
		]) {
			expect(isValidMinor(value)).toBe(true);
		}
		for (const value of [
			"100",
			1.5,
			Number.NaN,
			Number.POSITIVE_INFINITY,
			Number.MAX_SAFE_INTEGER + 1,
		]) {
			expect(isValidMinor(value)).toBe(false);
		}
	});

	it("validates budget modes, category group kinds, and IANA timezones", () => {
		expect(isValidBudgetMode("zero_based")).toBe(true);
		expect(isValidBudgetMode("forecast")).toBe(true);
		expect(isValidBudgetMode("envelope")).toBe(false);
		expect(isValidBudgetMode(null)).toBe(false);

		expect(isValidCategoryGroupKind("expense")).toBe(true);
		expect(isValidCategoryGroupKind("income")).toBe(true);
		expect(isValidCategoryGroupKind("cc_payment")).toBe(true);
		expect(isValidCategoryGroupKind("savings")).toBe(false);

		for (const tz of [
			"UTC",
			"America/New_York",
			"Europe/London",
			"Asia/Tokyo",
		]) {
			expect(isValidTimezone(tz)).toBe(true);
		}
		for (const tz of [
			"",
			null,
			"Mars/Olympus",
			"+05:00",
			"EST",
			"GMT",
			"america/new_york",
			" America/New_York ",
		]) {
			expect(isValidTimezone(tz)).toBe(false);
		}
	});

	it("detects browser timezone and falls back to UTC when unavailable or invalid", () => {
		vi.spyOn(Intl, "DateTimeFormat").mockReturnValue({
			resolvedOptions: () =>
				({ timeZone: "America/Chicago" }) as Intl.ResolvedDateTimeFormatOptions,
		} as Intl.DateTimeFormat);
		expect(detectBrowserTimezone()).toBe("America/Chicago");

		vi.spyOn(Intl, "DateTimeFormat").mockReturnValue({
			resolvedOptions: () =>
				({ timeZone: "" }) as Intl.ResolvedDateTimeFormatOptions,
		} as Intl.DateTimeFormat);
		expect(detectBrowserTimezone()).toBe("UTC");

		vi.spyOn(Intl, "DateTimeFormat").mockImplementation(() => {
			throw new Error("Intl unavailable");
		});
		expect(detectBrowserTimezone()).toBe("UTC");
	});
});

describe("contract month helpers", () => {
	it("adds and subtracts months across years", () => {
		expect(addMonths("2026-12", 1)).toBe("2027-01");
		expect(addMonths("2026-01", -13)).toBe("2024-12");
		expect(addMonths("0099-12", 1)).toBe("0100-01");
		expect(() => addMonths("9999-12", 1)).toThrow(RangeError);
		expect(() => addMonths("0001-01", -1)).toThrow(RangeError);
		expect(() => addMonths("2026-01", 1.5)).toThrow(RangeError);
	});

	it("compares months chronologically and extracts the month from a day", () => {
		expect(compareMonths("2025-12", "2026-01")).toBe(-1);
		expect(compareMonths("2026-06", "2026-03")).toBe(1);
		expect(compareMonths("2026-06", "2026-06")).toBe(0);
		expect(monthFromDay("2026-03-19")).toBe("2026-03");
	});

	it("returns the last calendar day, including leap-year February", () => {
		expect(lastDayOfMonth("2026-01")).toBe("2026-01-31");
		expect(lastDayOfMonth("2026-04")).toBe("2026-04-30");
		expect(lastDayOfMonth("2026-02")).toBe("2026-02-28");
		expect(lastDayOfMonth("2024-02")).toBe("2024-02-29");
	});

	it("lists inclusive month ranges and returns no months for a reversed range", () => {
		expect(monthRange("2025-11", "2026-02")).toEqual([
			"2025-11",
			"2025-12",
			"2026-01",
			"2026-02",
		]);
		expect(monthRange("9999-12", "9999-12")).toEqual(["9999-12"]);
		expect(monthRange("2026-02", "2026-01")).toEqual([]);
	});
});
