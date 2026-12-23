import {
	addMonths,
	type Minor,
	type Month,
	type PayoffStrategy,
} from "@/lib/contracts/common";
import type { LiabilityTerms } from "@/lib/contracts/goals";
import { monthlyInterest } from "./loan-interest";

/** Payoffs further out than this (50 years) have no projected date. */
const MAX_PAYOFF_MONTHS = 600;

/**
 * What a credit card carries as debt: what it owes, less the cash already set
 * aside to pay it (**Available** in its **Credit Card Payment Category**, which
 * **Forecast Mode** has none of).
 */
export function carryingBalance(owed: Minor, setAside: Minor = 0): Minor {
	return Math.max(0, owed - Math.max(0, setAside));
}

/** One debt (0 or more is owed) and the terms it is repaid on. */
export interface PayoffDebt extends LiabilityTerms {
	id: string;
	debtBalance: Minor;
}

/** When a payoff ends and what it costs. */
export interface PayoffTotals {
	/** 0 when nothing is owed, or null when the debt isn't paid off in 50 years. */
	payoffMonths: number | null;
	/** Null when nothing is owed, or the debt isn't paid off in 50 years. */
	payoffMonth: Month | null;
	/** This and the other totals are null when the debt isn't paid off in 50 years. */
	totalInterest: Minor | null;
	totalEscrow: Minor | null;
	/** Principal, interest and escrow together. */
	totalPaid: Minor | null;
	/** Whether the payment never gets the debt below what is owed today. */
	negativeAmortization: boolean;
}

/** One debt's payment in one month: `payment = principal + interest + escrow`. */
export interface AmortizationRow {
	month: Month;
	payment: Minor;
	/** Negative when the payment doesn't cover the interest, so the debt grows. */
	principal: Minor;
	interest: Minor;
	escrow: Minor;
	endingBalance: Minor;
}

export interface LoanAmortization extends PayoffTotals {
	/** One row per payment. It runs for 50 years if the loan is never paid off. */
	schedule: AmortizationRow[];
}

/** How several debts are paid off together. */
export interface PayoffPlan extends PayoffTotals {
	/** Debts in the order they are paid off, leaving out any that never are. */
	payoffOrder: { debtId: string; payoffMonths: number; payoffMonth: Month }[];
	/** What each debt still owes by its ID, from the current month on. */
	months: { month: Month; balances: Record<string, Minor> }[];
}

/**
 * Pays `debts` down month by month from one `monthlyPayment`. Each month every
 * open debt accrues interest, escrow and fees come out of the payment first,
 * and each debt gets the rest of its minimum. With `rollover`, what is left
 * goes to the debts in the order given, so the minimum of a debt that is paid
 * off rolls into the others. The first payment lands in the month after
 * `currentMonth`.
 */
function simulatePayoff({
	debts,
	monthlyPayment,
	rollover,
	currentMonth,
}: {
	debts: readonly PayoffDebt[];
	monthlyPayment: Minor;
	rollover: boolean;
	currentMonth: Month;
}): { totals: PayoffTotals; months: Map<string, AmortizationRow>[] } {
	let open = debts.filter(({ debtBalance }) => debtBalance > 0);
	const startingDebt = sumBalances(open);
	const months: Map<string, AmortizationRow>[] = [];
	let totalInterest = 0;
	let totalEscrow = 0;
	while (open.length > 0 && months.length < MAX_PAYOFF_MONTHS) {
		const month = addMonths(currentMonth, months.length + 1);
		let available = monthlyPayment;
		const due = open.map((debt) => {
			const interest = monthlyInterest(debt.debtBalance, debt.aprBasisPoints);
			const escrow = Math.min(debt.monthlyEscrowFees, available);
			available -= escrow;
			totalInterest += interest;
			totalEscrow += escrow;
			return { debt, interest, escrow, owed: debt.debtBalance + interest };
		});
		const pay = (line: (typeof due)[number], amount: Minor) => {
			const paid = Math.min(amount, line.owed, available);
			line.owed -= paid;
			available -= paid;
		};
		for (const line of due) {
			const { minimumPayment, monthlyEscrowFees } = line.debt;
			pay(line, Math.max(0, minimumPayment - monthlyEscrowFees));
		}
		if (rollover) for (const line of due) pay(line, available);
		months.push(
			new Map(
				due.map(({ debt, interest, escrow, owed }) => {
					const principal = debt.debtBalance - owed;
					return [
						debt.id,
						{
							month,
							payment: principal + interest + escrow,
							principal,
							interest,
							escrow,
							endingBalance: owed,
						},
					];
				}),
			),
		);
		open = due
			.filter(({ owed }) => owed > 0)
			.map(({ debt, owed }) => ({ ...debt, debtBalance: owed }));
		if (!Number.isSafeInteger(totalInterest)) break;
	}

	if (open.length > 0) {
		return {
			months,
			totals: {
				payoffMonths: null,
				payoffMonth: null,
				totalInterest: null,
				totalEscrow: null,
				totalPaid: null,
				negativeAmortization: sumBalances(open) >= startingDebt,
			},
		};
	}
	return {
		months,
		totals: {
			payoffMonths: months.length,
			payoffMonth:
				months.length === 0 ? null : addMonths(currentMonth, months.length),
			totalInterest,
			totalEscrow,
			totalPaid: startingDebt + totalInterest + totalEscrow,
			negativeAmortization: false,
		},
	};
}

/** The month-by-month schedule of one loan repaid at its minimum payment. */
export function amortizeLoan(
	loan: PayoffDebt,
	currentMonth: Month,
): LoanAmortization {
	const { totals, months } = simulatePayoff({
		debts: [loan],
		monthlyPayment: loan.minimumPayment,
		rollover: false,
		currentMonth,
	});
	return { ...totals, schedule: months.flatMap((rows) => [...rows.values()]) };
}

/**
 * Every strategy for the same debts. Avalanche and Snowball pay the combined
 * minimums plus `extraMonthly` until the last debt is gone. Minimums Only pays
 * each debt its own minimum and nothing more.
 */
export function comparePayoffStrategies({
	debts,
	extraMonthly,
	currentMonth,
}: {
	debts: readonly PayoffDebt[];
	extraMonthly: Minor;
	currentMonth: Month;
}): Record<PayoffStrategy, PayoffPlan> {
	const minimums = combinedMinimumPayment(
		debts.filter(({ debtBalance }) => debtBalance > 0),
	);
	const plan = (strategy: PayoffStrategy, monthlyPayment: Minor) =>
		planPayoff({ debts, strategy, monthlyPayment, currentMonth });
	return {
		minimums: plan("minimums", minimums),
		avalanche: plan("avalanche", minimums + extraMonthly),
		snowball: plan("snowball", minimums + extraMonthly),
	};
}

/** The strategies that roll freed minimums over, as **Strategy Arena** compares them. */
export type RolloverStrategy = Exclude<PayoffStrategy, "minimums">;

export interface StrategyComparison {
	/** Against Minimums Only; null when either plan is never debt-free. */
	interestSaved: Record<RolloverStrategy, Minor | null>;
	/**
	 * How much less interest the `cheaper` plan costs, which is neither when they
	 * cost the same. Null when either plan is never debt-free.
	 */
	interestDifference: {
		cheaper: RolloverStrategy | null;
		amount: Minor;
	} | null;
	/**
	 * Months by which Snowball pays off its first debt before Avalanche pays off
	 * its own, negative when it is later. Null when either pays none off.
	 */
	snowballFirstPayoffLead: number | null;
}

/** What Avalanche and Snowball gain on Minimums Only and on each other. */
export function compareStrategies({
	minimums,
	avalanche,
	snowball,
}: Record<PayoffStrategy, PayoffPlan>): StrategyComparison {
	const saved = ({ totalInterest }: PayoffPlan) =>
		minimums.totalInterest === null || totalInterest === null
			? null
			: minimums.totalInterest - totalInterest;
	let interestDifference: StrategyComparison["interestDifference"] = null;
	if (avalanche.totalInterest !== null && snowball.totalInterest !== null) {
		const extra = avalanche.totalInterest - snowball.totalInterest;
		interestDifference = {
			cheaper: extra === 0 ? null : extra > 0 ? "snowball" : "avalanche",
			amount: Math.abs(extra),
		};
	}
	const avalancheFirst = avalanche.payoffOrder.at(0);
	const snowballFirst = snowball.payoffOrder.at(0);
	return {
		interestSaved: {
			avalanche: saved(avalanche),
			snowball: saved(snowball),
		},
		interestDifference,
		snowballFirstPayoffLead:
			avalancheFirst && snowballFirst
				? avalancheFirst.payoffMonths - snowballFirst.payoffMonths
				: null,
	};
}

/**
 * Pays several debts off from a fixed `monthlyPayment`, escrow and fees
 * included. The debts are ranked once, by what is owed in `currentMonth`.
 */
export function planPayoff({
	debts,
	strategy,
	monthlyPayment,
	currentMonth,
}: {
	debts: readonly PayoffDebt[];
	strategy: PayoffStrategy;
	monthlyPayment: Minor;
	currentMonth: Month;
}): PayoffPlan {
	const { totals, months } = simulatePayoff({
		debts: [...debts].sort(
			strategy === "snowball" ? compareSnowball : compareAvalanche,
		),
		monthlyPayment,
		rollover: strategy !== "minimums",
		currentMonth,
	});
	let balances = Object.fromEntries(
		debts.map(({ id, debtBalance }) => [id, debtBalance]),
	);
	const plan: PayoffPlan = {
		...totals,
		payoffOrder: [],
		months: [{ month: currentMonth, balances }],
	};
	for (const [index, rows] of months.entries()) {
		const payoffMonths = index + 1;
		const month = addMonths(currentMonth, payoffMonths);
		balances = { ...balances };
		for (const [debtId, { endingBalance }] of rows) {
			balances[debtId] = endingBalance;
			if (endingBalance === 0) {
				plan.payoffOrder.push({ debtId, payoffMonths, payoffMonth: month });
			}
		}
		plan.months.push({ month, balances });
	}
	return plan;
}

/** What the debts need each month between them, escrow and fees included. */
export function combinedMinimumPayment(
	debts: readonly Pick<LiabilityTerms, "minimumPayment">[],
): Minor {
	return debts.reduce((sum, { minimumPayment }) => sum + minimumPayment, 0);
}

/** Highest APR first; equal rates clear the smaller debt first. */
function compareAvalanche(a: PayoffDebt, b: PayoffDebt): number {
	return (
		b.aprBasisPoints - a.aprBasisPoints ||
		a.debtBalance - b.debtBalance ||
		compareTied(a, b)
	);
}

/** Lowest balance first; equal balances clear the higher APR first. */
function compareSnowball(a: PayoffDebt, b: PayoffDebt): number {
	return (
		a.debtBalance - b.debtBalance ||
		b.aprBasisPoints - a.aprBasisPoints ||
		compareTied(a, b)
	);
}

/**
 * Debts with the same APR and balance: the one that frees the most escrow goes
 * first. The ID only decides between debts with identical terms, so a plan's
 * totals never depend on the IDs or on the order the debts arrive in.
 */
function compareTied(a: PayoffDebt, b: PayoffDebt): number {
	return (
		b.monthlyEscrowFees - a.monthlyEscrowFees ||
		b.minimumPayment - a.minimumPayment ||
		(a.id < b.id ? -1 : 1)
	);
}

function sumBalances(debts: readonly Pick<PayoffDebt, "debtBalance">[]): Minor {
	return debts.reduce((sum, { debtBalance }) => sum + debtBalance, 0);
}
