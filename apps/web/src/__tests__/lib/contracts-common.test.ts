import { afterEach, describe, expect, it, vi } from "vitest";
import {
	addMonths,
	BUDGET_MODES,
	BUDGETING_SCOPES,
	budgetingScopeModeRefusal,
	CATEGORY_GROUP_KINDS,
	categoryGroupKindRefusal,
	compareMonths,
	detectBrowserTimezone,
	FLEX_BUCKETS,
	FORECAST_LAYOUTS,
	flexBucketModeRefusal,
	flexLayoutInitializedModeRefusal,
	forecastLayoutModeRefusal,
	GOAL_ALLOCATION_MODES,
	GOAL_KINDS,
	GOAL_LIABILITY_TRACKING_PATHS,
	GOAL_LINK_KINDS,
	GOAL_STATUSES,
	goalModeRefusal,
	isValidBudgetMode,
	isValidCategoryGroupKind,
	isValidDay,
	isValidMinor,
	isValidMonth,
	isValidReviewStatus,
	isValidTagColor,
	isValidTagFilterMode,
	isValidTimezone,
	lastDayOfMonth,
	linkedAccountModeRefusal,
	monthFromDay,
	monthRange,
	nullCategoryLabel,
	ROLLOVER_NOT_CONFIGURED,
	referenceMonthlyIncomeModeRefusal,
	rolloverModeRefusal,
	TAG_COLORS,
	TAG_FILTER_MODES,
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

	it("allows every Category Group kind in every Budget Mode except income in Zero-Based and cc_payment in Forecast", () => {
		const refused = new Set(["zero_based:income", "forecast:cc_payment"]);
		for (const mode of BUDGET_MODES) {
			for (const kind of CATEGORY_GROUP_KINDS) {
				expect(categoryGroupKindRefusal(mode, kind) === null).toBe(
					!refused.has(`${mode}:${kind}`),
				);
			}
		}
		expect(categoryGroupKindRefusal("zero_based", "income")).toBe(
			"Income category groups are not allowed in Zero-Based Mode",
		);
		expect(categoryGroupKindRefusal("forecast", "cc_payment")).toBe(
			"Credit Card Payment category groups are not allowed in Forecast Mode",
		);
		expect(categoryGroupKindRefusal("forecast", "income")).toBeNull();
	});

	it("refuses a linked account only in Forecast Mode", () => {
		expect(linkedAccountModeRefusal("zero_based")).toBeNull();
		expect(linkedAccountModeRefusal("forecast")).toBe(
			"Linked Credit Card Payment categories are not allowed in Forecast Mode",
		);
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

		expect(isValidReviewStatus("needs_review")).toBe(true);
		expect(isValidReviewStatus("reviewed")).toBe(true);
		expect(isValidReviewStatus("approved")).toBe(false);
		expect(isValidReviewStatus(null)).toBe(false);

		for (const color of TAG_COLORS) {
			expect(isValidTagColor(color)).toBe(true);
		}
		for (const invalid of ["", "Red", "magenta", null, 123]) {
			expect(isValidTagColor(invalid)).toBe(false);
		}
		for (const mode of TAG_FILTER_MODES) {
			expect(isValidTagFilterMode(mode)).toBe(true);
		}
		for (const invalid of ["", "ANY", "none", null, 42]) {
			expect(isValidTagFilterMode(invalid)).toBe(false);
		}

		for (const tz of [
			"UTC",
			"Etc/UTC",
			"Etc/GMT+5",
			"America/New_York",
			"Europe/London",
			"Asia/Tokyo",
			"Asia/Calcutta",
			"Asia/Kolkata",
			"Europe/Kiev",
			"Europe/Kyiv",
			"US/Eastern",
			"America/Indiana/Indianapolis",
		]) {
			expect(isValidTimezone(tz)).toBe(true);
		}
		for (const tz of [
			"",
			"   ",
			null,
			"Mars/Olympus",
			"+05:00",
			"UTC+2",
			"GMT-5",
			"EST",
			"PST",
			"CST",
			"MST",
			"CET",
			"GMT",
			"america/new_york",
			"AMERICA/NEW_YORK",
			"etc/utc",
			"Etc/Utc",
			"US/EASTERN",
			" America/New_York ",
		]) {
			expect(isValidTimezone(tz)).toBe(false);
		}
	});

	it("accepts IANA link/alias timezones even when ICU canonicalizes resolvedOptions().timeZone", () => {
		const canonicalMap: Record<string, string> = {
			"etc/utc": "UTC",
			"asia/kolkata": "Asia/Calcutta",
			"europe/kyiv": "Europe/Kiev",
			"us/eastern": "America/New_York",
			"america/new_york": "America/New_York",
			"etc/gmt+5": "Etc/GMT+5",
		};
		function MockDateTimeFormat(
			_locale?: Intl.LocalesArgument,
			options?: Intl.DateTimeFormatOptions,
		) {
			const tz = options?.timeZone;
			const canonical = tz ? canonicalMap[tz.toLowerCase()] : undefined;
			if (!canonical) throw new RangeError(`Invalid time zone: ${tz}`);
			return {
				resolvedOptions: () =>
					({ timeZone: canonical }) as Intl.ResolvedDateTimeFormatOptions,
			} as Intl.DateTimeFormat;
		}
		vi.spyOn(Intl, "DateTimeFormat").mockImplementation(
			MockDateTimeFormat as unknown as typeof Intl.DateTimeFormat,
		);

		for (const tz of ["Etc/UTC", "Asia/Kolkata", "Europe/Kyiv", "US/Eastern"]) {
			expect(isValidTimezone(tz)).toBe(true);
		}
		for (const tz of [
			"etc/utc",
			"Etc/Utc",
			"ETC/UTC",
			"US/EASTERN",
			"us/eastern",
			"ASIA/KOLKATA",
			"America/New_york",
			"Etc/gmt+5",
			"Mars/Olympus",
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

describe("Forecast-only metadata by Budget Mode", () => {
	it("refuses a non-default Flex Bucket only in Zero-Based Mode", () => {
		for (const bucket of FLEX_BUCKETS) {
			expect(flexBucketModeRefusal("forecast", bucket)).toBeNull();
			expect(flexBucketModeRefusal("zero_based", bucket) === null).toBe(
				bucket === "flex",
			);
		}
		expect(flexBucketModeRefusal("zero_based", "fixed")).toBe(
			"Flex Buckets are only allowed in Forecast Mode",
		);
	});

	it("refuses By Group only in Zero-Based Mode", () => {
		for (const scope of BUDGETING_SCOPES) {
			expect(budgetingScopeModeRefusal("forecast", scope)).toBeNull();
			expect(budgetingScopeModeRefusal("zero_based", scope) === null).toBe(
				scope === "by_category",
			);
		}
		expect(budgetingScopeModeRefusal("zero_based", "by_group")).toBe(
			"Group-Level Budgeting (By Group) is only allowed in Forecast Mode",
		);
	});

	it("refuses any configured Rollover only in Zero-Based Mode", () => {
		const configured = [
			{ rolloverEnabled: true },
			{ rolloverConfigured: true },
			{ rolloverStartMonth: "2026-01" },
			{ rolloverStartBalance: -1 },
			{ rolloverDisabledFromMonth: "2026-03" },
			{
				rolloverEarlierPeriods: [
					{ startMonth: "2025-01", startBalance: 0, endMonth: "2025-06" },
				],
			},
		];
		expect(
			rolloverModeRefusal("zero_based", ROLLOVER_NOT_CONFIGURED),
		).toBeNull();
		expect(rolloverModeRefusal("forecast", ROLLOVER_NOT_CONFIGURED)).toBeNull();
		for (const change of configured) {
			const rollover = { ...ROLLOVER_NOT_CONFIGURED, ...change };
			expect(rolloverModeRefusal("forecast", rollover)).toBeNull();
			expect(rolloverModeRefusal("zero_based", rollover)).toBe(
				"Opt-in Rollover is only allowed in Forecast Mode",
			);
		}
	});
});

describe("Budget settings by Budget Mode", () => {
	it("refuses a Reference Monthly Income only in Forecast Mode", () => {
		expect(referenceMonthlyIncomeModeRefusal("zero_based")).toBeNull();
		expect(referenceMonthlyIncomeModeRefusal("forecast")).toBe(
			"Reference Monthly Income is only available in Zero-Based Mode",
		);
	});

	it("refuses a Forecast Layout other than Flex only in Zero-Based Mode", () => {
		for (const layout of FORECAST_LAYOUTS) {
			expect(forecastLayoutModeRefusal("forecast", layout)).toBeNull();
			expect(forecastLayoutModeRefusal("zero_based", layout) === null).toBe(
				layout === "flex",
			);
		}
		expect(forecastLayoutModeRefusal("zero_based", "category")).toBe(
			"Category Layout is only allowed in Forecast Mode",
		);
	});

	it("refuses an initialized Flex Layout only in Zero-Based Mode", () => {
		for (const initialized of [false, true]) {
			expect(
				flexLayoutInitializedModeRefusal("forecast", initialized),
			).toBeNull();
			expect(
				flexLayoutInitializedModeRefusal("zero_based", initialized) === null,
			).toBe(!initialized);
		}
		expect(flexLayoutInitializedModeRefusal("zero_based", true)).toBe(
			"An initialized Flex Layout is only allowed in Forecast Mode",
		);
	});

	it("refuses Goals only in Zero-Based Mode and exposes canonical Goal enums", () => {
		expect(goalModeRefusal("forecast")).toBeNull();
		expect(goalModeRefusal("zero_based")).toBe(
			"Goals are only available in Forecast Mode",
		);
		expect(GOAL_KINDS).toEqual(["save_up", "pay_down"]);
		expect(GOAL_ALLOCATION_MODES).toEqual(["fixed_amount", "full_balance"]);
		expect(GOAL_LINK_KINDS).toEqual(["contribution", "spend_from_goal"]);
		expect(GOAL_LIABILITY_TRACKING_PATHS).toEqual([
			"pay_down_goal",
			"expense_category",
			"unplanned",
		]);
		expect(GOAL_STATUSES).toEqual(["ahead", "on_track", "at_risk"]);
	});
});

describe("nullCategoryLabel", () => {
	it("labels an empty Category as Uncategorized for transfers and by Budget Mode otherwise", () => {
		expect(nullCategoryLabel({ transferAccountId: null }, "zero_based")).toBe(
			"Ready to Assign",
		);
		expect(
			nullCategoryLabel({ transferAccountId: undefined }, "zero_based"),
		).toBe("Ready to Assign");
		expect(nullCategoryLabel({ transferAccountId: null }, "forecast")).toBe(
			"Uncategorized",
		);
		expect(
			nullCategoryLabel({ transferAccountId: "acc-savings" }, "zero_based"),
		).toBe("Uncategorized");
		expect(
			nullCategoryLabel({ transferAccountId: "acc-savings" }, "forecast"),
		).toBe("Uncategorized");
	});
});
