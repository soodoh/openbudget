import { describe, expect, it } from "vitest";
import {
	createYnabFlagTagRegistry,
	formatYnabLoanNotes,
	isYnabInternalMasterGroup,
	isYnabReadyToAssignCategory,
	isYnabTransferPayeeName,
	mapYnabAccountType,
	mapYnabApprovedStatus,
	mapYnabCategoryGoalToTarget,
	mapYnabClearedState,
	mapYnabFlagColorToTagColor,
	mapYnabScheduleFrequency,
	milliunitsToMinor,
	parseYnabSnoozeMonth,
	reconcileSplitMinorAmounts,
} from "@/lib/migration/ynab-shared";
import { isAcceptedTargetDefinition } from "@/lib/planning/target-definition";

describe("YNAB shared migration helpers", () => {
	describe("milliunitsToMinor", () => {
		it("converts milliunits across 0-, 2-, and 3-decimal currencies without -0", () => {
			// 2-decimal (USD): 1000 milliunits = 100 cents ($1.00)
			expect(milliunitsToMinor(12_340, "USD")).toBe(1_234);
			expect(milliunitsToMinor(-45_670, "USD")).toBe(-4_567);
			expect(milliunitsToMinor(1_000, "USD")).toBe(100);
			expect(milliunitsToMinor(15, "USD")).toBe(2);

			// 0-decimal (JPY): 1000 milliunits = 1 yen
			expect(milliunitsToMinor(150_000, "JPY")).toBe(150);
			expect(milliunitsToMinor(-250_000, "JPY")).toBe(-250);
			expect(milliunitsToMinor(1_000, "JPY")).toBe(1);

			// 3-decimal (KWD): 1000 milliunits = 1000 fils (1:1)
			expect(milliunitsToMinor(1_234, "KWD")).toBe(1_234);
			expect(milliunitsToMinor(-98_765, "KWD")).toBe(-98_765);

			// Never produces -0
			expect(Object.is(milliunitsToMinor(-1, "USD"), -0)).toBe(false);
			expect(milliunitsToMinor(-1, "USD")).toBe(0);
			expect(Object.is(milliunitsToMinor(-100, "JPY"), -0)).toBe(false);
			expect(milliunitsToMinor(-100, "JPY")).toBe(0);
			expect(Object.is(milliunitsToMinor(-0, "KWD"), -0)).toBe(false);
		});
	});

	describe("reconcileSplitMinorAmounts", () => {
		it("keeps split sums reconciled to the parent amount and prefers adjusting non-transfer lines", () => {
			// -1000 milliunits (-$1.00 = -100 cents) split into 3 thirds: -333, -334, -333
			// Raw rounded: -33, -33, -33 = -99; needs -1 adjustment.
			const plain = reconcileSplitMinorAmounts(
				-100,
				[
					{ milliunits: -333, isTransfer: false },
					{ milliunits: -334, isTransfer: false },
					{ milliunits: -333, isTransfer: false },
				],
				"USD",
			);
			expect(plain.reduce((sum, n) => sum + n, 0)).toBe(-100);
			expect(plain).toEqual([-33, -34, -33]);

			// When the middle split is a transfer, adjust a non-transfer split instead
			// so the transfer split keeps its exact converted amount (-33).
			const withTransfer = reconcileSplitMinorAmounts(
				-100,
				[
					{ milliunits: -333, isTransfer: false },
					{ milliunits: -334, isTransfer: true },
					{ milliunits: -333, isTransfer: false },
				],
				"USD",
			);
			expect(withTransfer.reduce((sum, n) => sum + n, 0)).toBe(-100);
			expect(withTransfer[1]).toBe(-33);
			expect(withTransfer).toEqual([-34, -33, -33]);
		});

		it("leaves corrupt split discrepancies unadjusted instead of looping O(|diff|) or masking errors", () => {
			// Discrepancy of 99,998,000 cents across 2 splits is far beyond rounding error.
			const corrupt = reconcileSplitMinorAmounts(
				-100_000_000,
				[
					{ milliunits: -10_000, isTransfer: false },
					{ milliunits: -10_000, isTransfer: false },
				],
				"USD",
			);
			expect(corrupt).toEqual([-1_000, -1_000]);
		});
	});

	describe("mapYnabAccountType", () => {
		it("maps budget, tracking, lineOfCredit, and loan account types", () => {
			expect(mapYnabAccountType("checking")).toMatchObject({
				type: "checking",
				onBudget: true,
				canOverrideAsCreditCard: false,
				isLoan: false,
			});
			expect(mapYnabAccountType("savings")).toMatchObject({
				type: "savings",
				onBudget: true,
			});
			expect(mapYnabAccountType("cash")).toMatchObject({
				type: "cash",
				onBudget: true,
			});
			expect(mapYnabAccountType("creditCard")).toMatchObject({
				type: "credit_card",
				onBudget: true,
			});
			expect(mapYnabAccountType("otherAsset")).toMatchObject({
				type: "other_asset",
				onBudget: false,
			});
			expect(mapYnabAccountType("otherLiability")).toMatchObject({
				type: "other_liability",
				onBudget: false,
			});
			expect(mapYnabAccountType("lineOfCredit")).toMatchObject({
				type: "other_liability",
				onBudget: false,
				canOverrideAsCreditCard: true,
				isLoan: false,
			});
			for (const [ynabType, label] of [
				["mortgage", "Mortgage"],
				["autoLoan", "Auto Loan"],
				["studentLoan", "Student Loan"],
				["personalLoan", "Personal Loan"],
				["medicalDebt", "Medical Debt"],
				["otherDebt", "Other Debt"],
			] as const) {
				expect(mapYnabAccountType(ynabType)).toMatchObject({
					type: "other_liability",
					onBudget: false,
					canOverrideAsCreditCard: false,
					isLoan: true,
					loanSubtypeLabel: label,
				});
			}
		});
	});

	describe("formatYnabLoanNotes", () => {
		it("preserves existing account note and appends loan subtype, latest APR, and minimum payment", () => {
			const notes = formatYnabLoanNotes({
				existingNote: "Primary residence",
				loanSubtypeLabel: "Mortgage",
				debtInterestRates: {
					"2023-01-01": 6250,
					"2025-06-01": 5750,
				},
				debtMinimumPayments: {
					"2023-01-01": 2_100_000,
					"2025-06-01": 2_250_000,
				},
				currency: "USD",
			});
			expect(notes).toContain("Primary residence");
			expect(notes).toContain("YNAB Loan Type: Mortgage");
			expect(notes).toContain("APR: 5.75%");
			expect(notes).toContain("Minimum Monthly Payment: $2,250.00");
		});
	});

	describe("createYnabFlagTagRegistry", () => {
		it("maps custom flag names and standard colors to unique Tags and tracks counts", () => {
			const registry = createYnabFlagTagRegistry();
			const redTax1 = registry.register("red", "Tax Deductible");
			const redTax2 = registry.register("red", null);
			const blueDefault = registry.register("blue", null);
			const orangeCollision = registry.register("orange", "Tax Deductible");

			expect(redTax1).toBe(redTax2);
			expect(blueDefault).toBeTruthy();
			expect(redTax1).not.toBe(orangeCollision);

			const { tags, flagTagMappings } = registry.finalize();
			expect(tags.map((t) => ({ name: t.name, color: t.color }))).toEqual([
				{ name: "Tax Deductible", color: "red" },
				{ name: "Tax Deductible (Orange)", color: "orange" },
				{ name: "Blue", color: "blue" },
			]);
			expect(flagTagMappings).toEqual([
				{
					flagColor: "red",
					flagName: "Tax Deductible",
					tagName: "Tax Deductible",
					tagColor: "red",
					transactionCount: 2,
				},
				{
					flagColor: "orange",
					flagName: "Tax Deductible",
					tagName: "Tax Deductible (Orange)",
					tagColor: "orange",
					transactionCount: 1,
				},
				{
					flagColor: "blue",
					flagName: null,
					tagName: "Blue",
					tagColor: "blue",
					transactionCount: 1,
				},
			]);
		});
	});

	describe("classification helpers", () => {
		it("detects internal groups, Ready to Assign, transfer payees, cleared/approved states", () => {
			expect(isYnabInternalMasterGroup("Internal Master Category")).toBe(true);
			expect(isYnabInternalMasterGroup("Bills")).toBe(false);
			expect(isYnabReadyToAssignCategory("Inflow: Ready to Assign")).toBe(true);
			expect(isYnabReadyToAssignCategory("Immediate Income SubCategory")).toBe(
				true,
			);
			expect(isYnabReadyToAssignCategory("Groceries")).toBe(false);
			expect(isYnabTransferPayeeName("Transfer : Checking")).toBe(true);
			expect(isYnabTransferPayeeName("Whole Foods")).toBe(false);
			expect(mapYnabClearedState("reconciled")).toEqual({
				cleared: true,
				reconciled: true,
			});
			expect(mapYnabClearedState("cleared")).toEqual({
				cleared: true,
				reconciled: false,
			});
			expect(mapYnabClearedState("uncleared")).toEqual({
				cleared: false,
				reconciled: false,
			});
			expect(mapYnabApprovedStatus(false)).toBe("needs_review");
			expect(mapYnabApprovedStatus(true)).toBe("reviewed");
			expect(mapYnabFlagColorToTagColor("Purple")).toBe("purple");
			expect(mapYnabFlagColorToTagColor("unknown_color")).toBe("slate");
		});
	});

	describe("mapYnabScheduleFrequency", () => {
		it("maps all 13 YNAB scheduled frequencies to OpenBudget ScheduleFrequency values", () => {
			expect(
				(
					[
						["never", "once"],
						["daily", "daily"],
						["weekly", "weekly"],
						["everyOtherWeek", "biweekly"],
						["twiceAMonth", "twice_a_month"],
						["every4Weeks", "every_4_weeks"],
						["monthly", "monthly"],
						["everyOtherMonth", "every_other_month"],
						["every3Months", "every_3_months"],
						["every4Months", "every_4_months"],
						["twiceAYear", "twice_a_year"],
						["yearly", "yearly"],
						["everyOtherYear", "every_other_year"],
					] as const
				).map(([ynab, expected]) => [mapYnabScheduleFrequency(ynab), expected]),
			).toEqual(
				[
					"once",
					"daily",
					"weekly",
					"biweekly",
					"twice_a_month",
					"every_4_weeks",
					"monthly",
					"every_other_month",
					"every_3_months",
					"every_4_months",
					"twice_a_year",
					"yearly",
					"every_other_year",
				].map((expected) => [expected, expected]),
			);
			expect(mapYnabScheduleFrequency(null)).toBeNull();
			expect(mapYnabScheduleFrequency("everyDecade")).toBeNull();
		});
	});

	describe("parseYnabSnoozeMonth", () => {
		it("extracts YYYY-MM from ISO timestamps and date strings, rejecting malformed inputs", () => {
			expect(parseYnabSnoozeMonth("2026-04-02T10:00:00Z")).toBe("2026-04");
			expect(parseYnabSnoozeMonth("2026-04-01T00:00:00-05:00")).toBe("2026-04");
			expect(parseYnabSnoozeMonth("2026-04-01")).toBe("2026-04");
			expect(parseYnabSnoozeMonth(null)).toBeNull();
			expect(parseYnabSnoozeMonth("")).toBeNull();
			expect(parseYnabSnoozeMonth("not-a-date")).toBeNull();
			expect(parseYnabSnoozeMonth("2026-02-30T10:00:00Z")).toBeNull();
			expect(parseYnabSnoozeMonth("2026-04-01T99:99:99Z")).toBeNull();
		});
	});

	describe("mapYnabCategoryGoalToTarget", () => {
		it("returns null when no goal_type is set", () => {
			expect(
				mapYnabCategoryGoalToTarget({
					goal: { goal_type: null, goal_target: 0 },
					currency: "USD",
					linkedAccount: null,
					fallbackStartMonth: "2026-04",
				}),
			).toBeNull();
		});

		it("maps MF, NEED, TB, TBD, and DEBT across weekly, monthly, yearly, and custom cadences", () => {
			const cases = [
				{
					name: "MF monthly",
					goal: {
						goal_type: "MF",
						goal_cadence: 1,
						goal_cadence_frequency: 1,
						goal_day: 15,
						goal_target: 250_000,
					},
					linkedAccount: null,
					expected: {
						cadence: "monthly",
						rolloverBehavior: "set_aside",
						amount: 25_000,
						dayOfMonth: 15,
					},
				},
				{
					name: "NEED monthly with null goal_day is due on the last day",
					goal: {
						goal_type: "NEED",
						goal_cadence: 1,
						goal_cadence_frequency: 1,
						goal_day: null,
						goal_target: 80_000,
					},
					linkedAccount: null,
					expected: {
						cadence: "monthly",
						rolloverBehavior: "refill_up_to",
						amount: 8_000,
						dayOfMonth: 31,
					},
				},
				{
					name: "NEED weekly refill_up_to",
					goal: {
						goal_type: "NEED",
						goal_cadence: 2,
						goal_cadence_frequency: 1,
						goal_day: 5,
						goal_target: 100_000,
						goal_needs_whole_amount: false,
					},
					linkedAccount: null,
					expected: {
						cadence: "weekly",
						rolloverBehavior: "refill_up_to",
						amount: 10_000,
						dayOfWeek: 5,
					},
				},
				{
					name: "NEED yearly set_aside",
					goal: {
						goal_type: "NEED",
						goal_cadence: 13,
						goal_cadence_frequency: 1,
						goal_day: 20,
						goal_target: 1_200_000,
						goal_target_month: "2026-12-01",
						goal_creation_month: "2026-01-01",
						goal_needs_whole_amount: true,
					},
					linkedAccount: null,
					expected: {
						cadence: "yearly",
						rolloverBehavior: "set_aside",
						amount: 120_000,
						targetDate: "2026-12-20",
						startMonth: "2026-01",
					},
				},
				{
					name: "NEED custom fixed-index every 3 months (cadence 4)",
					goal: {
						goal_type: "NEED",
						goal_cadence: 4,
						goal_day: null,
						goal_target: 300_000,
						goal_target_month: "2026-06-01",
						goal_creation_month: "2026-04-01",
					},
					linkedAccount: null,
					expected: {
						cadence: "custom",
						rolloverBehavior: "refill_up_to",
						amount: 30_000,
						targetDate: "2026-06-30",
						startMonth: "2026-04",
						intervalCount: 3,
						intervalUnit: "months",
					},
				},
				{
					name: "NEED custom every 2 years (cadence 14)",
					goal: {
						goal_type: "NEED",
						goal_cadence: 14,
						goal_day: 31,
						goal_target: 500_000,
						goal_target_month: "2027-02-01",
						goal_creation_month: "2026-01-01",
					},
					linkedAccount: null,
					expected: {
						cadence: "custom",
						rolloverBehavior: "refill_up_to",
						amount: 50_000,
						targetDate: "2027-02-28",
						startMonth: "2026-01",
						intervalCount: 2,
						intervalUnit: "years",
					},
				},
				{
					name: "MF custom multiplier every 5 months (cadence 1, freq 5)",
					goal: {
						goal_type: "MF",
						goal_cadence: 1,
						goal_cadence_frequency: 5,
						goal_target: 400_000,
						goal_target_month: "2026-09-01",
						goal_creation_month: "2026-04-01",
					},
					linkedAccount: null,
					expected: {
						cadence: "custom",
						rolloverBehavior: "set_aside",
						amount: 40_000,
						targetDate: "2026-09-30",
						startMonth: "2026-05",
						intervalCount: 5,
						intervalUnit: "months",
					},
				},
				{
					name: "MF custom multiplier every 3 years (cadence 13, freq 3)",
					goal: {
						goal_type: "MF",
						goal_cadence: 13,
						goal_cadence_frequency: 3,
						goal_target: 900_000,
						goal_target_month: "2029-01-01",
						goal_creation_month: "2026-01-01",
					},
					linkedAccount: null,
					expected: {
						cadence: "custom",
						rolloverBehavior: "set_aside",
						amount: 90_000,
						targetDate: "2029-01-31",
						startMonth: "2026-02",
						intervalCount: 3,
						intervalUnit: "years",
					},
				},
				{
					name: "TB indefinite balance",
					goal: {
						goal_type: "TB",
						goal_cadence: null,
						goal_target: 1_000_000,
					},
					linkedAccount: null,
					expected: {
						cadence: "monthly",
						rolloverBehavior: "have_balance",
						amount: 100_000,
						dayOfMonth: null,
					},
				},
				{
					name: "TBD regular category clamps creation month after due month",
					goal: {
						goal_type: "TBD",
						goal_target: 600_000,
						goal_creation_month: "2026-07-01",
						goal_target_month: "2026-05-01",
					},
					linkedAccount: null,
					expected: {
						cadence: "custom",
						rolloverBehavior: "have_balance",
						amount: 60_000,
						targetDate: "2026-05-31",
						startMonth: "2026-05",
						intervalCount: null,
						intervalUnit: null,
					},
				},
				{
					name: "TBD on linked credit card maps to cc_payoff_by_date even without goal_target",
					goal: {
						goal_type: "TBD",
						goal_target: null,
						goal_target_month: "2026-09-01",
					},
					linkedAccount: { type: "credit_card" as const, onBudget: true },
					expected: {
						cadence: "custom",
						rolloverBehavior: "cc_payoff_by_date",
						amount: 0,
						targetDate: "2026-09-30",
						startMonth: null,
					},
				},
				{
					name: "DEBT maps to monthly set_aside ignoring distant payoff month",
					goal: {
						goal_type: "DEBT",
						goal_cadence: 1,
						goal_day: 1,
						goal_target: 350_000,
						goal_target_month: "2031-05-01",
					},
					linkedAccount: null,
					expected: {
						cadence: "monthly",
						rolloverBehavior: "set_aside",
						amount: 35_000,
						dayOfMonth: 1,
					},
				},
			];

			for (const testCase of cases) {
				const mapped = mapYnabCategoryGoalToTarget({
					goal: testCase.goal,
					currency: "USD",
					linkedAccount: testCase.linkedAccount,
					fallbackStartMonth: "2026-04",
				});
				expect(mapped, testCase.name).toMatchObject({
					ok: true,
					definition: testCase.expected,
				});
				if (mapped?.ok) {
					expect(
						isAcceptedTargetDefinition(mapped.definition),
						testCase.name,
					).toBe(true);
				}
			}
		});

		it("clamps old goal_creation_month to the current cycle start for repeating cadences while preserving it for one-time dated targets", () => {
			const yearlyOld = mapYnabCategoryGoalToTarget({
				goal: {
					goal_type: "NEED",
					goal_cadence: 13,
					goal_cadence_frequency: 1,
					goal_target: 1_200_000,
					goal_creation_month: "2023-01-01",
					goal_target_month: "2026-12-01",
				},
				currency: "USD",
				linkedAccount: null,
				fallbackStartMonth: "2026-04",
			});
			expect(yearlyOld).toMatchObject({
				ok: true,
				definition: {
					cadence: "yearly",
					targetDate: "2026-12-31",
					startMonth: "2026-01",
				},
			});

			const quarterlyOld = mapYnabCategoryGoalToTarget({
				goal: {
					goal_type: "NEED",
					goal_cadence: 4,
					goal_target: 300_000,
					goal_creation_month: "2024-01-01",
					goal_target_month: "2026-06-01",
				},
				currency: "USD",
				linkedAccount: null,
				fallbackStartMonth: "2026-04",
			});
			expect(quarterlyOld).toMatchObject({
				ok: true,
				definition: {
					cadence: "custom",
					intervalCount: 3,
					intervalUnit: "months",
					targetDate: "2026-06-30",
					startMonth: "2026-04",
				},
			});

			const biennialOld = mapYnabCategoryGoalToTarget({
				goal: {
					goal_type: "NEED",
					goal_cadence: 14,
					goal_target: 240_000,
					goal_creation_month: "2023-01-01",
					goal_target_month: "2027-06-01",
				},
				currency: "USD",
				linkedAccount: null,
				fallbackStartMonth: "2026-04",
			});
			expect(biennialOld).toMatchObject({
				ok: true,
				definition: {
					cadence: "custom",
					intervalCount: 2,
					intervalUnit: "years",
					targetDate: "2027-06-30",
					startMonth: "2025-07",
				},
			});

			const oneTimeOld = mapYnabCategoryGoalToTarget({
				goal: {
					goal_type: "TBD",
					goal_cadence: 0,
					goal_target: 600_000,
					goal_creation_month: "2023-01-01",
					goal_target_month: "2026-12-01",
				},
				currency: "USD",
				linkedAccount: null,
				fallbackStartMonth: "2026-04",
			});
			expect(oneTimeOld).toMatchObject({
				ok: true,
				definition: {
					cadence: "custom",
					intervalCount: null,
					intervalUnit: null,
					targetDate: "2026-12-31",
					startMonth: "2023-01",
				},
			});
		});

		it("converts goal_target milliunits accurately for 0-decimal (JPY) and 3-decimal (KWD) currencies", () => {
			const jpy = mapYnabCategoryGoalToTarget({
				goal: { goal_type: "MF", goal_cadence: 1, goal_target: 50_000_000 },
				currency: "JPY",
				linkedAccount: null,
				fallbackStartMonth: "2026-04",
			});
			expect(jpy).toMatchObject({ ok: true, definition: { amount: 50_000 } });

			const kwd = mapYnabCategoryGoalToTarget({
				goal: { goal_type: "MF", goal_cadence: 1, goal_target: 12_345 },
				currency: "KWD",
				linkedAccount: null,
				fallbackStartMonth: "2026-04",
			});
			expect(kwd).toMatchObject({ ok: true, definition: { amount: 12_345 } });
		});

		it("rejects incomplete or unmappable goals with clear reasons instead of throwing", () => {
			const invalidCases = [
				{ goal_type: "UNKNOWN", goal_target: 100_000 },
				{ goal_type: "MF", goal_target: null },
				{ goal_type: "MF", goal_target: -10_000 },
				{ goal_type: "TBD", goal_target: 100_000, goal_target_month: null },
				{
					goal_type: "NEED",
					goal_cadence: 2,
					goal_day: null,
					goal_target: 50_000,
				},
				{
					goal_type: "NEED",
					goal_cadence: 2,
					goal_cadence_frequency: 2,
					goal_day: 1,
					goal_target: 50_000,
				},
				{
					goal_type: "NEED",
					goal_cadence: 13,
					goal_target: 50_000,
					goal_target_month: null,
				},
				{
					goal_type: "NEED",
					goal_cadence: 0,
					goal_target: 50_000,
					goal_target_month: null,
				},
				{
					goal_type: "NEED",
					goal_cadence: 99,
					goal_target: 50_000,
				},
			];

			for (const goal of invalidCases) {
				const mapped = mapYnabCategoryGoalToTarget({
					goal,
					currency: "USD",
					linkedAccount: null,
					fallbackStartMonth: "2026-04",
				});
				expect(mapped).toMatchObject({ ok: false });
			}
		});
	});
});
