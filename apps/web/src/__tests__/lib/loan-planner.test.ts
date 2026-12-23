import { describe, expect, it } from "vitest";
import {
	amortizeLoan,
	comparePayoffStrategies,
	comparePayoffs,
	compareStrategies,
	type ExtraPayments,
	type PayoffDebt,
	type PayoffPlan,
	solveExtraMonthly,
} from "@/lib/planning/loan-planner";

const MONTH = "2026-01";

function debt(overrides: Partial<PayoffDebt> = {}): PayoffDebt {
	return {
		id: "loan",
		debtBalance: 1_000_000,
		aprBasisPoints: 0,
		minimumPayment: 0,
		monthlyEscrowFees: 0,
		...overrides,
	};
}

const AUTO = debt({
	id: "auto",
	debtBalance: 1_200_000,
	aprBasisPoints: 600,
	minimumPayment: 40_000,
	monthlyEscrowFees: 5_000,
});

const CARD = debt({
	id: "card",
	debtBalance: 400_000,
	aprBasisPoints: 2199,
	minimumPayment: 12_000,
});
const MEDICAL = debt({
	id: "medical",
	debtBalance: 90_000,
	minimumPayment: 5_000,
});
const MORTGAGE = debt({
	id: "mortgage",
	debtBalance: 28_450_000,
	aprBasisPoints: 625,
	minimumPayment: 218_000,
	monthlyEscrowFees: 42_000,
});

function payoffs({ payoffOrder }: PayoffPlan) {
	return payoffOrder.map(({ debtId, payoffMonth }) => [debtId, payoffMonth]);
}

function balancesIn({ months }: PayoffPlan, month: string) {
	return months.find((entry) => entry.month === month)?.balances;
}

describe("amortizeLoan", () => {
	it("takes escrow out of the payment before splitting interest and principal", () => {
		const { schedule, ...totals } = amortizeLoan(AUTO, MONTH);
		expect(schedule[0]).toEqual({
			month: "2026-02",
			payment: 40_000,
			principal: 29_000,
			interest: 6_000,
			escrow: 5_000,
			endingBalance: 1_171_000,
		});
		expect(schedule).toHaveLength(38);
		expect(totals).toEqual({
			payoffMonths: 38,
			payoffMonth: "2029-03",
			totalInterest: 119_675,
			// 38 months of $50.00, then principal + interest + escrow.
			totalEscrow: 190_000,
			totalPaid: 1_509_675,
			negativeAmortization: false,
		});
	});

	it("pays a 0% APR loan off with a smaller final payment", () => {
		const loan = amortizeLoan(
			debt({
				debtBalance: 125_000,
				minimumPayment: 11_000,
				monthlyEscrowFees: 1_000,
			}),
			MONTH,
		);
		expect(loan).toMatchObject({
			payoffMonths: 13,
			payoffMonth: "2027-02",
			totalInterest: 0,
			totalPaid: 138_000,
		});
		expect(loan.schedule.at(-1)).toEqual({
			month: "2027-02",
			payment: 6_000,
			principal: 5_000,
			interest: 0,
			escrow: 1_000,
			endingBalance: 0,
		});
	});

	it("has no schedule for a loan with nothing owed", () => {
		expect(amortizeLoan(debt({ debtBalance: 0 }), MONTH)).toEqual({
			schedule: [],
			payoffMonths: 0,
			payoffMonth: null,
			totalInterest: 0,
			totalEscrow: 0,
			totalPaid: 0,
			negativeAmortization: false,
		});
	});

	it("gives no payoff date when the payment never covers the interest", () => {
		// 12% APR on $100,000.00 accrues $1,000.00; only $900.00 is left after escrow.
		const loan = amortizeLoan(
			debt({
				debtBalance: 10_000_000,
				aprBasisPoints: 1200,
				minimumPayment: 110_000,
				monthlyEscrowFees: 20_000,
			}),
			MONTH,
		);
		expect(loan).toMatchObject({
			payoffMonths: null,
			payoffMonth: null,
			totalInterest: null,
			totalEscrow: null,
			totalPaid: null,
			negativeAmortization: true,
		});
		expect(loan.schedule).toHaveLength(600);
		expect(loan.schedule[0]).toEqual({
			month: "2026-02",
			payment: 110_000,
			principal: -10_000,
			interest: 100_000,
			escrow: 20_000,
			endingBalance: 10_010_000,
		});
	});

	it("dates a payoff in month 600, but not in month 601", () => {
		const loan = (debtBalance: number) =>
			amortizeLoan(debt({ debtBalance, minimumPayment: 100 }), MONTH);
		expect(loan(60_000)).toMatchObject({
			payoffMonths: 600,
			payoffMonth: "2076-01",
		});
		expect(loan(60_001)).toMatchObject({
			payoffMonths: null,
			payoffMonth: null,
			negativeAmortization: false,
		});
	});
});

/** The issue's worked example: $12,000.00 at 6.00%, $400.00 with $50.00 escrow. */
describe("What-If payments on top of the minimum", () => {
	const baseline = amortizeLoan(AUTO, MONTH);
	const compare = (extras: ExtraPayments) => {
		const simulated = amortizeLoan(AUTO, MONTH, extras);
		return {
			payoffMonth: simulated.payoffMonth,
			...comparePayoffs(baseline, simulated),
		};
	};

	it("adds an extra amount every month", () => {
		expect(compare({ extraMonthly: 10_000 })).toEqual({
			payoffMonth: "2028-06",
			monthsSaved: 9,
			interestSaved: 28_528,
		});
	});

	it("adds a lump sum in one month only", () => {
		const lumpSum = { month: "2026-07", amount: 200_000 };
		expect(compare({ lumpSum })).toEqual({
			payoffMonth: "2028-09",
			monthsSaved: 6,
			interestSaved: 31_016,
		});
		const { schedule } = amortizeLoan(AUTO, MONTH, { lumpSum });
		expect(schedule.slice(4, 7).map(({ payment }) => payment)).toEqual([
			40_000, 240_000, 40_000,
		]);
	});

	it("never takes more than what is owed", () => {
		const { schedule, payoffMonth, totalPaid } = amortizeLoan(AUTO, MONTH, {
			lumpSum: { month: "2026-02", amount: 5_000_000 },
		});
		expect(payoffMonth).toBe("2026-02");
		expect(schedule[0]).toMatchObject({
			payment: 1_211_000,
			endingBalance: 0,
		});
		expect(totalPaid).toBe(1_211_000);
	});

	it("covers escrow before principal when the minimum doesn't", () => {
		const loan = debt({ minimumPayment: 3_000, monthlyEscrowFees: 5_000 });
		expect(
			amortizeLoan(loan, MONTH, { extraMonthly: 10_000 }).schedule[0],
		).toMatchObject({ payment: 13_000, escrow: 5_000, principal: 8_000 });
	});

	it("has nothing to compare with when the minimum never pays the loan off", () => {
		const loan = debt({
			debtBalance: 10_000_000,
			aprBasisPoints: 1200,
			minimumPayment: 100_000,
		});
		const simulated = amortizeLoan(loan, MONTH, { extraMonthly: 100_000 });
		expect(simulated.payoffMonth).not.toBeNull();
		expect(comparePayoffs(amortizeLoan(loan, MONTH), simulated)).toBeNull();
	});
});

describe("solveExtraMonthly", () => {
	const payoffMonth = (loan: PayoffDebt, extraMonthly: number) =>
		amortizeLoan(loan, MONTH, { extraMonthly }).payoffMonth;

	it("finds the smallest extra that pays off by the target month", () => {
		expect(solveExtraMonthly(AUTO, MONTH, "2028-01")).toBe(18_185);
		expect(payoffMonth(AUTO, 18_185)).toBe("2028-01");
		expect(payoffMonth(AUTO, 18_184)).toBe("2028-02");
	});

	it("needs nothing when the loan already meets the target", () => {
		expect(solveExtraMonthly(AUTO, MONTH, "2029-03")).toBe(0);
		expect(solveExtraMonthly(AUTO, MONTH, "2040-01")).toBe(0);
		expect(solveExtraMonthly(debt({ debtBalance: 0 }), MONTH, "2026-02")).toBe(
			0,
		);
	});

	it("splits a 0% APR balance over the months, rounding up", () => {
		const loan = debt({ debtBalance: 100_000, minimumPayment: 5_000 });
		// $1,000.00 over 3 months is $333.34, less the $50.00 minimum.
		expect(solveExtraMonthly(loan, MONTH, "2026-04")).toBe(28_334);
	});

	it("pays off in the first month, interest and escrow included", () => {
		// $12,000.00 + $60.00 interest + $50.00 escrow, less the $400.00 minimum.
		expect(solveExtraMonthly(AUTO, MONTH, "2026-02")).toBe(1_171_000);
	});

	it("solves a loan its minimum never pays off", () => {
		const loan = debt({
			debtBalance: 10_000_000,
			aprBasisPoints: 1200,
			minimumPayment: 100_000,
		});
		const extra = solveExtraMonthly(loan, MONTH, "2036-01");
		expect(payoffMonth(loan, extra)).toBe("2036-01");
		expect(payoffMonth(loan, extra - 1)).not.toBe("2036-01");
	});

	it("rejects a target that leaves no month to pay in", () => {
		expect(() => solveExtraMonthly(AUTO, MONTH, MONTH)).toThrow(RangeError);
	});
});

/** Expected months and interest come from a separate exact-fraction simulation. */
describe("comparePayoffStrategies", () => {
	it("rolls paid-off minimums into Avalanche and Snowball, but not Minimums Only", () => {
		const { minimums, avalanche, snowball } = comparePayoffStrategies({
			debts: [CARD, AUTO, MEDICAL],
			extraMonthly: 20_000,
			currentMonth: MONTH,
		});

		expect(minimums).toMatchObject({
			payoffMonth: "2030-05",
			totalInterest: 343_329,
		});
		expect(payoffs(minimums)).toEqual([
			["medical", "2027-07"],
			["auto", "2029-03"],
			["card", "2030-05"],
		]);

		expect(avalanche).toMatchObject({
			payoffMonth: "2028-03",
			totalInterest: 154_584,
		});
		expect(payoffs(avalanche)).toEqual([
			["card", "2027-04"],
			["medical", "2027-07"],
			["auto", "2028-03"],
		]);

		expect(snowball).toMatchObject({
			payoffMonth: "2028-03",
			totalInterest: 168_420,
		});
		expect(payoffs(snowball)).toEqual([
			["medical", "2026-05"],
			["card", "2027-05"],
			["auto", "2028-03"],
		]);
	});

	it("gives every debt a balance in every month, starting with what is owed now", () => {
		const { avalanche, snowball } = comparePayoffStrategies({
			debts: [CARD, AUTO, MEDICAL, debt({ id: "cleared", debtBalance: 0 })],
			extraMonthly: 20_000,
			currentMonth: MONTH,
		});
		expect(avalanche.months[0]).toEqual({
			month: "2026-01",
			balances: {
				card: 400_000,
				auto: 1_200_000,
				medical: 90_000,
				cleared: 0,
			},
		});
		expect(balancesIn(avalanche, "2026-07")).toEqual({
			card: 245_031,
			auto: 1_023_811,
			medical: 60_000,
			cleared: 0,
		});
		expect(balancesIn(snowball, "2026-07")).toEqual({
			card: 309_836,
			auto: 1_023_811,
			medical: 0,
			cleared: 0,
		});
		expect(snowball.months.at(-1)).toEqual({
			month: "2028-03",
			balances: { card: 0, auto: 0, medical: 0, cleared: 0 },
		});
	});

	it("frees a paid-off debt's escrow, which can make Snowball the cheaper plan", () => {
		const { avalanche, snowball } = comparePayoffStrategies({
			debts: [CARD, AUTO, MEDICAL, MORTGAGE],
			extraMonthly: 20_000,
			currentMonth: MONTH,
		});
		expect(avalanche).toMatchObject({
			payoffMonth: "2041-10",
			totalInterest: 17_395_340,
		});
		expect(snowball).toMatchObject({
			payoffMonth: "2041-10",
			totalInterest: 17_354_580,
		});
	});

	it("breaks equal APRs by lower balance in Avalanche", () => {
		const large = debt({ id: "a", debtBalance: 500_000, aprBasisPoints: 900 });
		const small = debt({ id: "b", debtBalance: 200_000, aprBasisPoints: 900 });
		const { avalanche } = comparePayoffStrategies({
			debts: [large, small],
			extraMonthly: 40_000,
			currentMonth: MONTH,
		});
		expect(avalanche.payoffOrder.map(({ debtId }) => debtId)).toEqual([
			"b",
			"a",
		]);
	});

	it("breaks equal balances by higher APR in Snowball", () => {
		const low = debt({ id: "a", debtBalance: 300_000, aprBasisPoints: 500 });
		const high = debt({ id: "b", debtBalance: 300_000, aprBasisPoints: 2100 });
		const { snowball } = comparePayoffStrategies({
			debts: [low, high],
			extraMonthly: 40_000,
			currentMonth: MONTH,
		});
		expect(snowball.payoffOrder.map(({ debtId }) => debtId)).toEqual([
			"b",
			"a",
		]);
	});

	it("gives the same plans whatever order fully tied debts arrive in", () => {
		const tied = ["a", "b", "c"].map((id) =>
			debt({
				id,
				debtBalance: 100_000,
				aprBasisPoints: 1200,
				minimumPayment: 5_000,
			}),
		);
		const plans = comparePayoffStrategies({
			debts: tied,
			extraMonthly: 10_000,
			currentMonth: MONTH,
		});
		expect(
			comparePayoffStrategies({
				debts: [...tied].reverse(),
				extraMonthly: 10_000,
				currentMonth: MONTH,
			}),
		).toEqual(plans);
		for (const plan of Object.values(plans)) {
			expect(plan.payoffOrder.map(({ debtId }) => debtId)).toEqual([
				"a",
				"b",
				"c",
			]);
		}
	});

	it("still tracks balances and paid-off debts when a plan is never debt-free", () => {
		// The card's $20.00 minimum never covers its $73.30 of interest.
		const { minimums, snowball } = comparePayoffStrategies({
			debts: [{ ...CARD, minimumPayment: 2_000 }, MEDICAL],
			extraMonthly: 10_000,
			currentMonth: MONTH,
		});
		expect(minimums).toMatchObject({
			payoffMonths: null,
			payoffMonth: null,
			totalInterest: null,
			negativeAmortization: true,
		});
		expect(payoffs(minimums)).toEqual([["medical", "2027-07"]]);
		expect(minimums.months).toHaveLength(601);
		expect(snowball.payoffMonth).not.toBeNull();
	});

	it("is debt-free from the start when nothing is owed", () => {
		for (const debts of [
			[],
			[debt({ debtBalance: 0, minimumPayment: 5_000 })],
		]) {
			const plans = comparePayoffStrategies({
				debts,
				extraMonthly: 10_000,
				currentMonth: MONTH,
			});
			for (const plan of Object.values(plans)) {
				expect(plan).toMatchObject({
					payoffMonths: 0,
					payoffMonth: null,
					totalInterest: 0,
					negativeAmortization: false,
					payoffOrder: [],
				});
				expect(plan.months).toHaveLength(1);
			}
		}
	});

	it("doesn't count the minimum of a debt that is already paid off", () => {
		const plan = (debts: PayoffDebt[]) =>
			comparePayoffStrategies({
				debts,
				extraMonthly: 0,
				currentMonth: MONTH,
			}).avalanche.payoffMonth;
		expect(plan([AUTO, { ...MEDICAL, debtBalance: 0 }])).toBe("2029-03");
	});
});

describe("compareStrategies", () => {
	const compare = (debts: PayoffDebt[], extraMonthly = 20_000) =>
		compareStrategies(
			comparePayoffStrategies({ debts, extraMonthly, currentMonth: MONTH }),
		);

	it("measures each strategy against Minimums Only and each other", () => {
		expect(compare([CARD, AUTO, MEDICAL])).toEqual({
			interestSaved: { avalanche: 188_745, snowball: 174_909 },
			interestDifference: { cheaper: "avalanche", amount: 13_836 },
			snowballFirstPayoffLead: 11,
		});
	});

	it("names Snowball when it is the cheaper plan", () => {
		expect(compare([CARD, AUTO, MEDICAL, MORTGAGE]).interestDifference).toEqual(
			{ cheaper: "snowball", amount: 40_760 },
		);
	});

	it("names neither when both cost the same", () => {
		expect(compare([AUTO])).toMatchObject({
			interestDifference: { cheaper: null, amount: 0 },
			snowballFirstPayoffLead: 0,
		});
	});

	it("has no figure to give for a plan that is never debt-free", () => {
		const stuck = debt({
			debtBalance: 1_000_000,
			aprBasisPoints: 2400,
			minimumPayment: 10_000,
		});
		expect(compare([stuck], 0)).toEqual({
			interestSaved: { avalanche: null, snowball: null },
			interestDifference: null,
			snowballFirstPayoffLead: null,
		});
		expect(compare([stuck], 20_000).interestSaved).toEqual({
			avalanche: null,
			snowball: null,
		});
	});
});
