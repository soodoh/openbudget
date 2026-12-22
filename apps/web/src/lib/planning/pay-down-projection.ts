import { addMonths, type Minor, type Month } from "@/lib/contracts/common";
import type { LiabilityTerms, PayDownProjection } from "@/lib/contracts/goals";

/** Payoffs further out than this (50 years) have no projected date. */
const MAX_PAYOFF_MONTHS = 600;
const BASIS_POINT_MONTHS = 10_000 * 12;

/** One liability's debt (0 or more) and the terms it is repaid on. */
export interface PayDownDebt extends LiabilityTerms {
	debtBalance: Minor;
}

/**
 * Month-by-month payoff of the liabilities a **Pay Down** **Goal** tracks. Each
 * month every open debt accrues interest, escrow and fees come out of the
 * payment first, each debt gets its minimum (which includes its escrow), and
 * the rest goes to the highest APR. `monthlyPlanned` stays the same, so the
 * minimum of a debt that is paid off rolls into the others.
 *
 * As in an undated Save Up projection, the first payment lands next month.
 */
export function computePayDownProjection({
	debts,
	monthlyPlanned,
	currentMonth,
}: {
	debts: readonly PayDownDebt[];
	monthlyPlanned: Minor;
	currentMonth: Month;
}): PayDownProjection {
	const combinedDebtBalance = debts.reduce(
		(sum, { debtBalance }) => sum + debtBalance,
		0,
	);
	const totals = {
		combinedDebtBalance,
		combinedMinimumPayment: combinedMinimumPayment(debts),
	};

	// Highest APR first; equal rates clear the smaller debt first.
	let open = debts
		.filter(({ debtBalance }) => debtBalance > 0)
		.sort(
			(a, b) =>
				b.aprBasisPoints - a.aprBasisPoints || a.debtBalance - b.debtBalance,
		)
		.map((debt) => ({ ...debt }));
	let totalInterest = 0;
	let months = 0;
	while (open.length > 0 && months < MAX_PAYOFF_MONTHS) {
		months += 1;
		let payment = monthlyPlanned;
		for (const debt of open) {
			const interest = Math.round(
				(debt.debtBalance * debt.aprBasisPoints) / BASIS_POINT_MONTHS,
			);
			totalInterest += interest;
			debt.debtBalance += interest;
			payment -= debt.monthlyEscrowFees;
		}
		payment = Math.max(0, payment);
		const pay = (debt: PayDownDebt, amount: Minor) => {
			const paid = Math.min(amount, debt.debtBalance, payment);
			debt.debtBalance -= paid;
			payment -= paid;
		};
		for (const debt of open) {
			pay(debt, Math.max(0, debt.minimumPayment - debt.monthlyEscrowFees));
		}
		for (const debt of open) pay(debt, payment);
		open = open.filter(({ debtBalance }) => debtBalance > 0);
		if (!Number.isSafeInteger(totalInterest)) break;
	}

	if (open.length > 0) {
		const owed = open.reduce((sum, { debtBalance }) => sum + debtBalance, 0);
		return {
			...totals,
			payoffMonths: null,
			payoffMonth: null,
			totalInterest: null,
			negativeAmortization: owed >= combinedDebtBalance,
		};
	}
	return {
		...totals,
		payoffMonths: months,
		payoffMonth: months === 0 ? null : addMonths(currentMonth, months),
		totalInterest,
		negativeAmortization: false,
	};
}

/** What the debts need each month between them, escrow and fees included. */
export function combinedMinimumPayment(
	debts: readonly Pick<LiabilityTerms, "minimumPayment">[],
): Minor {
	return debts.reduce((sum, { minimumPayment }) => sum + minimumPayment, 0);
}
