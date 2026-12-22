import { describe, expect, it } from "vitest";
import { comparePayoffStrategies } from "@/lib/planning/loan-planner";
import {
	computePayDownProjection,
	type PayDownDebt,
} from "@/lib/planning/pay-down-projection";

const MONTH = "2026-05";

function debt(overrides: Partial<PayDownDebt>): PayDownDebt {
	return {
		debtBalance: 1_000_000,
		aprBasisPoints: 0,
		minimumPayment: 0,
		monthlyEscrowFees: 0,
		...overrides,
	};
}

/** Expected months and interest come from a separate exact-fraction simulation. */
describe("computePayDownProjection", () => {
	it("amortizes a 30-year loan to its known payoff month and total interest", () => {
		expect(
			computePayDownProjection({
				debts: [
					debt({
						debtBalance: 20_000_000,
						aprBasisPoints: 600,
						minimumPayment: 119_911,
					}),
				],
				monthlyPlanned: 119_911,
				currentMonth: MONTH,
			}),
		).toEqual({
			combinedDebtBalance: 20_000_000,
			combinedMinimumPayment: 119_911,
			payoffMonths: 360,
			payoffMonth: "2056-05",
			totalInterest: 23_167_080,
			negativeAmortization: false,
		});
	});

	it("deducts escrow and fees before the interest and principal split", () => {
		const projection = computePayDownProjection({
			debts: [
				debt({
					debtBalance: 28_450_000,
					aprBasisPoints: 625,
					minimumPayment: 218_000,
					monthlyEscrowFees: 42_000,
				}),
			],
			monthlyPlanned: 218_000,
			currentMonth: MONTH,
		});
		expect(projection.payoffMonths).toBe(356);
		expect(projection.payoffMonth).toBe("2056-01");
		expect(projection.totalInterest).toBe(34_045_753);
	});

	it("pays off a 0% APR debt with no interest", () => {
		expect(
			computePayDownProjection({
				debts: [debt({ debtBalance: 120_000, minimumPayment: 10_000 })],
				monthlyPlanned: 10_000,
				currentMonth: MONTH,
			}),
		).toMatchObject({
			payoffMonths: 12,
			payoffMonth: "2027-05",
			totalInterest: 0,
		});
	});

	it("rolls a paid-off debt's freed minimum into the remaining debt", () => {
		// $100/mo each clears the $1,000 debt in 10 months; $200/mo then clears
		// the other's last $2,000 in 10 more. Without rollover it takes 30.
		expect(
			computePayDownProjection({
				debts: [
					debt({ debtBalance: 100_000, minimumPayment: 10_000 }),
					debt({ debtBalance: 300_000, minimumPayment: 10_000 }),
				],
				monthlyPlanned: 20_000,
				currentMonth: MONTH,
			}).payoffMonths,
		).toBe(20);
	});

	it("puts money above the combined minimums on the highest-APR debt first", () => {
		const card = debt({
			debtBalance: 400_000,
			aprBasisPoints: 2199,
			minimumPayment: 12_000,
		});
		const loan = debt({
			debtBalance: 1_000_000,
			aprBasisPoints: 600,
			minimumPayment: 20_000,
		});
		for (const debts of [
			[card, loan],
			[loan, card],
		]) {
			expect(
				computePayDownProjection({
					debts,
					monthlyPlanned: 50_000,
					currentMonth: MONTH,
				}),
			).toMatchObject({
				combinedDebtBalance: 1_400_000,
				combinedMinimumPayment: 32_000,
				payoffMonths: 32,
				totalInterest: 163_923,
			});
		}
	});

	it("reports no payoff when the payment never gets ahead of interest", () => {
		// 24% APR on $10,000 accrues $200 in the first month.
		for (const monthlyPlanned of [0, 15_000, 20_000]) {
			expect(
				computePayDownProjection({
					debts: [debt({ aprBasisPoints: 2400 })],
					monthlyPlanned,
					currentMonth: MONTH,
				}),
			).toMatchObject({
				payoffMonths: null,
				payoffMonth: null,
				totalInterest: null,
				negativeAmortization: true,
			});
		}
	});

	it("stays finite when a debt grows at the highest APR and nothing is paid", () => {
		expect(
			computePayDownProjection({
				debts: [debt({ debtBalance: 900_000_000_000, aprBasisPoints: 10_000 })],
				monthlyPlanned: 0,
				currentMonth: MONTH,
			}),
		).toMatchObject({ payoffMonth: null, negativeAmortization: true });
	});

	it("projects a debt whose own minimum is under its interest once a freed minimum rescues it", () => {
		expect(
			computePayDownProjection({
				debts: [
					debt({ debtBalance: 100_000, minimumPayment: 50_000 }),
					debt({ aprBasisPoints: 2400, minimumPayment: 10_000 }),
				],
				monthlyPlanned: 60_000,
				currentMonth: MONTH,
			}),
		).toMatchObject({
			payoffMonths: 23,
			totalInterest: 279_282,
			negativeAmortization: false,
		});
	});

	it("gives no payoff date past the 50-year horizon, without calling it negative amortization", () => {
		expect(
			computePayDownProjection({
				debts: [debt({ debtBalance: 100_000_000 })],
				monthlyPlanned: 100,
				currentMonth: MONTH,
			}),
		).toMatchObject({ payoffMonth: null, negativeAmortization: false });
	});

	it("has nothing to pay off when no debt is owed", () => {
		for (const debts of [
			[],
			[debt({ debtBalance: 0, minimumPayment: 2_500 })],
		]) {
			expect(
				computePayDownProjection({
					debts,
					monthlyPlanned: 2_500,
					currentMonth: MONTH,
				}),
			).toMatchObject({
				combinedDebtBalance: 0,
				payoffMonths: 0,
				payoffMonth: null,
				totalInterest: 0,
				negativeAmortization: false,
			});
		}
	});

	it("matches the Loan Planner's Avalanche for the same debts and monthly total", () => {
		const debts = [
			debt({
				debtBalance: 400_000,
				aprBasisPoints: 2199,
				minimumPayment: 12_000,
			}),
			debt({
				debtBalance: 1_200_000,
				aprBasisPoints: 600,
				minimumPayment: 40_000,
				monthlyEscrowFees: 5_000,
			}),
			debt({ debtBalance: 90_000, minimumPayment: 5_000 }),
		];
		const { avalanche } = comparePayoffStrategies({
			debts: debts.map((entry, index) => ({ ...entry, id: `debt-${index}` })),
			extraMonthly: 20_000,
			currentMonth: "2026-01",
		});
		const expected = { payoffMonth: "2028-03", totalInterest: 154_584 };
		expect(avalanche).toMatchObject(expected);
		expect(
			computePayDownProjection({
				debts,
				monthlyPlanned: 77_000,
				currentMonth: "2026-01",
			}),
		).toMatchObject(expected);
	});

	it("gives one result for debts tied on APR and balance, whatever their order", () => {
		// Clearing the escrowed debt first frees its $50.00 for the other one.
		const escrowed = debt({
			aprBasisPoints: 600,
			minimumPayment: 20_000,
			monthlyEscrowFees: 5_000,
		});
		const plain = debt({ aprBasisPoints: 600, minimumPayment: 20_000 });
		const [first, second] = [
			[escrowed, plain],
			[plain, escrowed],
		].map((debts) =>
			computePayDownProjection({
				debts,
				monthlyPlanned: 60_000,
				currentMonth: MONTH,
			}),
		);
		expect(first).toEqual(second);
	});
});
