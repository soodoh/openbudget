import { describe, expect, it } from "vitest";
import {
	createYnabFlagTagRegistry,
	formatYnabLoanNotes,
	isYnabInternalMasterGroup,
	isYnabReadyToAssignCategory,
	isYnabTransferPayeeName,
	mapYnabAccountType,
	mapYnabApprovedStatus,
	mapYnabClearedState,
	mapYnabFlagColorToTagColor,
	milliunitsToMinor,
	reconcileSplitMinorAmounts,
} from "@/lib/migration/ynab-shared";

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
});
