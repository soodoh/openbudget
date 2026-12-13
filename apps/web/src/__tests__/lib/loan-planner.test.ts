import { describe, expect, it } from "vitest";
import {
	amortizeSingleLoan,
	computeMonthlyInterestMinor,
	filterMultiDebtCandidates,
	type LoanPlannerDebt,
	simulateMultiDebtStrategies,
	solveExtraMonthlyForTargetMonths,
	solveSingleLoanWhatIf,
} from "@/lib/planning/loan-planner";

describe("loan-planner amortization & multi-debt payoff engine", () => {
	it("amortizes a standard 30-year fixed loan to the cent without escrow", () => {
		// $300,000 @ 6.00% APR: exact formula is $1,798.651575... -> lender payment $1,798.66 (179_866 cents) pays off in 360 months
		const run = amortizeSingleLoan({
			principalMinor: 30_000_000,
			aprBasisPoints: 600,
			minimumPaymentMinor: 179_866,
			monthlyEscrowFeesMinor: 0,
			startMonth: "2026-05",
		});

		expect(run.negativeAmortization).toBe(false);
		expect(run.months).toBe(360);
		expect(run.payoffMonth).toBe("2056-05");
		expect(run.totalEscrowMinor).toBe(0);

		// Month 1: $300,000 * 0.06 / 12 = $1,500.00 interest, $298.66 principal
		expect(run.rows[0]).toEqual({
			monthOffset: 1,
			month: "2026-06",
			paymentMinor: 179_866,
			principalMinor: 29_866,
			interestMinor: 150_000,
			escrowMinor: 0,
			endingBalanceMinor: 29_970_134,
			cumulativeInterestMinor: 150_000,
		});

		// Sum of principal across all rows must equal initial principal exactly
		const sumPrincipal = run.rows.reduce((s, r) => s + r.principalMinor, 0);
		const sumInterest = run.rows.reduce((s, r) => s + r.interestMinor, 0);
		const sumPayments = run.rows.reduce((s, r) => s + r.paymentMinor, 0);
		expect(sumPrincipal).toBe(30_000_000);
		expect(sumInterest).toBe(run.totalInterestMinor);
		expect(sumPayments).toBe(run.totalPaidMinor);
		expect(run.rows.at(-1)?.endingBalanceMinor).toBe(0);
	});

	it("deducts flat monthlyEscrowFees before the interest/principal split", () => {
		// $284,500 mortgage @ 6.25% APR:
		// With $2,180.00 total payment including $420.00 escrow, net P&I is $1,760.00.
		const withEscrow = amortizeSingleLoan({
			principalMinor: 28_450_000,
			aprBasisPoints: 625,
			minimumPaymentMinor: 218_000,
			monthlyEscrowFeesMinor: 42_000,
			startMonth: "2026-05",
		});
		const withoutEscrowSameNetPi = amortizeSingleLoan({
			principalMinor: 28_450_000,
			aprBasisPoints: 625,
			minimumPaymentMinor: 176_000,
			monthlyEscrowFeesMinor: 0,
			startMonth: "2026-05",
		});

		expect(withEscrow.negativeAmortization).toBe(false);
		expect(withEscrow.months).toBe(withoutEscrowSameNetPi.months);
		expect(withEscrow.payoffMonth).toBe(withoutEscrowSameNetPi.payoffMonth);
		expect(withEscrow.totalInterestMinor).toBe(
			withoutEscrowSameNetPi.totalInterestMinor,
		);
		expect(withEscrow.totalEscrowMinor).toBe(withEscrow.months * 42_000);
		expect(withEscrow.totalPaidMinor).toBe(
			withoutEscrowSameNetPi.totalPaidMinor + withEscrow.totalEscrowMinor,
		);

		// Month 1 check: interest = round(28_450_000 * 625 / 120_000) = 148_177 ($1,481.77)
		// Net P&I = 218_000 - 42_000 = 176_000 -> principal = 176_000 - 148_177 = 27_823 ($278.23)
		expect(computeMonthlyInterestMinor(28_450_000, 625)).toBe(148_177);
		expect(withEscrow.rows[0]).toMatchObject({
			paymentMinor: 218_000,
			escrowMinor: 42_000,
			interestMinor: 148_177,
			principalMinor: 27_823,
			endingBalanceMinor: 28_422_177,
		});
	});

	it("handles 0% APR loans, final partial-month payoff, zero principal, and negative amortization", () => {
		// $1,250 medical debt @ 0% APR, $100/mo minimum -> 12 months @ $100 + 13th month @ $50
		const zeroApr = amortizeSingleLoan({
			principalMinor: 125_000,
			aprBasisPoints: 0,
			minimumPaymentMinor: 10_000,
			monthlyEscrowFeesMinor: 0,
			startMonth: "2026-05",
		});
		expect(zeroApr.months).toBe(13);
		expect(zeroApr.payoffMonth).toBe("2027-06");
		expect(zeroApr.totalInterestMinor).toBe(0);
		expect(zeroApr.totalPaidMinor).toBe(125_000);
		expect(zeroApr.rows[12]).toMatchObject({
			monthOffset: 13,
			paymentMinor: 5_000,
			principalMinor: 5_000,
			interestMinor: 0,
			endingBalanceMinor: 0,
		});

		// Zero starting principal
		const paidOff = amortizeSingleLoan({
			principalMinor: 0,
			aprBasisPoints: 650,
			minimumPaymentMinor: 25_000,
			monthlyEscrowFeesMinor: 0,
			startMonth: "2026-05",
		});
		expect(paidOff.months).toBe(0);
		expect(paidOff.payoffMonth).toBe("2026-05");
		expect(paidOff.rows).toEqual([]);

		// Negative amortization when payment net of escrow <= monthly interest
		const negAmort = amortizeSingleLoan({
			principalMinor: 10_000_000, // $100,000 @ 12% APR -> $1,000/mo interest
			aprBasisPoints: 1200,
			minimumPaymentMinor: 110_000, // $1,100 payment - $200 escrow = $900 net < $1,000 interest
			monthlyEscrowFeesMinor: 20_000,
			startMonth: "2026-05",
		});
		expect(negAmort.negativeAmortization).toBe(true);
		expect(negAmort.payoffMonth).toBeNull();
	});

	it("solves all 3 Single-Loan What-If tabs: Extra Monthly, One-Time Lump Sum, and Target Payoff Date", () => {
		const autoLoan = {
			principalMinor: 1_850_000, // $18,500
			aprBasisPoints: 610, // 6.10%
			minimumPaymentMinor: 44_000, // $440/mo
			monthlyEscrowFeesMinor: 0,
			startMonth: "2026-05",
		};

		// 1. Extra Monthly (+$150/mo)
		const extraTab = solveSingleLoanWhatIf({
			...autoLoan,
			tab: "extra_monthly",
			extraMonthlyMinor: 15_000,
		});
		expect(extraTab.baseline.months).toBe(48);
		expect(extraTab.simulated.months).toBeLessThan(extraTab.baseline.months);
		expect(extraTab.monthsSaved).toBe(
			extraTab.baseline.months - extraTab.simulated.months,
		);
		expect(extraTab.interestSavedMinor).toBe(
			extraTab.baseline.totalInterestMinor -
				extraTab.simulated.totalInterestMinor,
		);
		expect(extraTab.interestSavedMinor).toBeGreaterThan(0);

		// 2. One-Time Lump Sum ($3,000 at month 3)
		const lumpTab = solveSingleLoanWhatIf({
			...autoLoan,
			tab: "lump_sum",
			lumpSumMinor: 300_000,
			lumpSumMonthOffset: 3,
		});
		// Month 1 and 2 have normal $440 payment; Month 3 has $440 + $3,000 = $3,440 payment
		expect(lumpTab.simulated.rows[0].paymentMinor).toBe(44_000);
		expect(lumpTab.simulated.rows[1].paymentMinor).toBe(44_000);
		expect(lumpTab.simulated.rows[2].paymentMinor).toBe(344_000);
		expect(lumpTab.monthsSaved).toBeGreaterThan(6);
		expect(lumpTab.interestSavedMinor).toBeGreaterThan(0);

		// 3. Target Payoff Date reverse-solver (pay off in 24 months)
		const targetTab = solveSingleLoanWhatIf({
			...autoLoan,
			tab: "target_date",
			targetMonths: 24,
		});
		expect(targetTab.simulated.months).toBeLessThanOrEqual(24);
		expect(targetTab.effectiveExtraMonthlyMinor).toBeGreaterThan(0);

		// Verify minimality to 1 cent: 1 cent less must require > 24 months
		const oneCentLess = amortizeSingleLoan({
			...autoLoan,
			extraMonthlyMinor: targetTab.effectiveExtraMonthlyMinor - 1,
		});
		expect(oneCentLess.months).toBeGreaterThan(24);

		// Even 1-month payoff on a large mortgage solves accurately
		const oneMonthExtra = solveExtraMonthlyForTargetMonths({
			principalMinor: 28_450_000,
			aprBasisPoints: 625,
			minimumPaymentMinor: 218_000,
			monthlyEscrowFeesMinor: 42_000,
			startMonth: "2026-05",
			targetMonths: 1,
		});
		const oneMonthRun = amortizeSingleLoan({
			principalMinor: 28_450_000,
			aprBasisPoints: 625,
			minimumPaymentMinor: 218_000,
			monthlyEscrowFeesMinor: 42_000,
			startMonth: "2026-05",
			extraMonthlyMinor: oneMonthExtra,
		});
		expect(oneMonthRun.months).toBe(1);
	});

	it("simulates Multi-Debt Avalanche vs. Snowball rollover, Mortgage toggle, credit cards, and Time Machine snapshots", () => {
		const allDebts: LoanPlannerDebt[] = [
			{
				id: "cc-sapphire",
				name: "Sapphire Preferred",
				type: "credit_card",
				principalMinor: 640_000, // $6,400 @ 22.99%
				aprBasisPoints: 2299,
				minimumPaymentMinor: 18_500,
				monthlyEscrowFeesMinor: 0,
			},
			{
				id: "loan-personal",
				name: "SoFi Personal Loan",
				type: "loan_personal",
				principalMinor: 980_000, // $9,800 @ 13.40%
				aprBasisPoints: 1340,
				minimumPaymentMinor: 26_500,
				monthlyEscrowFeesMinor: 0,
			},
			{
				id: "loan-auto",
				name: "Honda CR-V Auto Loan",
				type: "loan_auto",
				principalMinor: 1_850_000, // $18,500 @ 6.10%
				aprBasisPoints: 610,
				minimumPaymentMinor: 44_000,
				monthlyEscrowFeesMinor: 0,
			},
			{
				id: "loan-student",
				name: "Federal Student Loan",
				type: "loan_student",
				principalMinor: 320_000, // $3,200 @ 4.50% (smallest balance, lowest APR!)
				aprBasisPoints: 450,
				minimumPaymentMinor: 11_000,
				monthlyEscrowFeesMinor: 0,
			},
			{
				id: "loan-mortgage",
				name: "Home Mortgage",
				type: "loan_mortgage",
				principalMinor: 28_450_000, // $284,500 @ 6.25%
				aprBasisPoints: 625,
				minimumPaymentMinor: 218_000,
				monthlyEscrowFeesMinor: 42_000,
			},
		];

		const withoutMortgage = filterMultiDebtCandidates(allDebts, {
			includeMortgages: false,
		});
		expect(withoutMortgage.map((d) => d.id)).toEqual([
			"cc-sapphire",
			"loan-personal",
			"loan-auto",
			"loan-student",
		]);

		const comparison = simulateMultiDebtStrategies({
			debts: withoutMortgage,
			extraMonthlyMinor: 40_000, // +$400/mo above minimums
			startMonth: "2026-05",
		});

		// Avalanche pays highest APR first (Sapphire 22.99%) and saves more interest than Snowball
		expect(comparison.avalanche.payoffOrder[0].debtId).toBe("cc-sapphire");
		// Snowball pays smallest balance first (Student Loan $3,200) and gets an earlier first win
		expect(comparison.snowball.payoffOrder[0].debtId).toBe("loan-student");

		expect(comparison.avalancheVsSnowballInterestDeltaMinor).toBeGreaterThan(0);
		expect(comparison.snowballFirstPayoffAdvantageMonths).toBeGreaterThan(0);
		expect(comparison.avalancheInterestSavedVsMinimumsMinor).toBeGreaterThan(
			comparison.snowballInterestSavedVsMinimumsMinor,
		);
		expect(comparison.avalanche.totalMonths).toBeLessThan(
			comparison.minimums.totalMonths,
		);

		// Verify Time Machine Scrubber snapshot at Snowball's first payoff month
		const firstWinMonth = comparison.snowball.payoffOrder[0].payoffMonthOffset;
		const sbSnap = comparison.snowball.snapshots[firstWinMonth];
		const avSnap = comparison.avalanche.snapshots[firstWinMonth];
		expect(sbSnap.paidOffDebtIds).toContain("loan-student");
		expect(sbSnap.perDebtRemainingMinor["loan-student"]).toBe(0);
		expect(avSnap.perDebtRemainingMinor["loan-student"]).toBeGreaterThan(0);

		// Including mortgage expands total starting balance and runs full 30-year horizon cleanly
		const withMortgage = simulateMultiDebtStrategies({
			debts: filterMultiDebtCandidates(allDebts, { includeMortgages: true }),
			extraMonthlyMinor: 40_000,
			startMonth: "2026-05",
		});
		expect(withMortgage.totalStartingBalanceMinor).toBe(32_240_000);
		expect(withMortgage.avalanche.negativeAmortization).toBe(false);
		expect(withMortgage.avalanche.snapshots.at(-1)?.totalRemainingMinor).toBe(
			0,
		);
	});

	it("breaks ties deterministically: Avalanche by lowest balance, Snowball by highest APR", () => {
		const tiedAprDebts: LoanPlannerDebt[] = [
			{
				id: "big-same-apr",
				name: "Larger 10% Loan",
				type: "loan_personal",
				principalMinor: 500_000,
				aprBasisPoints: 1000,
				minimumPaymentMinor: 10_000,
				monthlyEscrowFeesMinor: 0,
			},
			{
				id: "small-same-apr",
				name: "Smaller 10% Loan",
				type: "loan_personal",
				principalMinor: 200_000,
				aprBasisPoints: 1000,
				minimumPaymentMinor: 10_000,
				monthlyEscrowFeesMinor: 0,
			},
		];
		const tiedApr = simulateMultiDebtStrategies({
			debts: tiedAprDebts,
			extraMonthlyMinor: 30_000,
			startMonth: "2026-05",
		});
		expect(tiedApr.avalanche.payoffOrder[0].debtId).toBe("small-same-apr");

		const tiedBalanceDebts: LoanPlannerDebt[] = [
			{
				id: "low-apr-same-bal",
				name: "Low APR $3k",
				type: "loan_personal",
				principalMinor: 300_000,
				aprBasisPoints: 500,
				minimumPaymentMinor: 10_000,
				monthlyEscrowFeesMinor: 0,
			},
			{
				id: "high-apr-same-bal",
				name: "High APR $3k",
				type: "credit_card",
				principalMinor: 300_000,
				aprBasisPoints: 2100,
				minimumPaymentMinor: 10_000,
				monthlyEscrowFeesMinor: 0,
			},
		];
		const tiedBal = simulateMultiDebtStrategies({
			debts: tiedBalanceDebts,
			extraMonthlyMinor: 30_000,
			startMonth: "2026-05",
		});
		expect(tiedBal.snowball.payoffOrder[0].debtId).toBe("high-apr-same-bal");
	});
});
