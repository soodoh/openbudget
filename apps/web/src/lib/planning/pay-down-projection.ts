import type { Minor, Month } from "@/lib/contracts/common";
import type { LiabilityTerms, PayDownProjection } from "@/lib/contracts/goals";
import { combinedMinimumPayment, planPayoff } from "./loan-planner";

/** One liability's debt (0 or more) and the terms it is repaid on. */
export interface PayDownDebt extends LiabilityTerms {
	debtBalance: Minor;
}

/**
 * Payoff of the liabilities a **Pay Down** **Goal** tracks: the **Loan
 * Planner**'s Avalanche strategy with `monthlyPlanned` as the whole payment.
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
	const { payoffMonths, payoffMonth, totalInterest, negativeAmortization } =
		planPayoff({
			debts: debts.map((debt, index) => ({ ...debt, id: String(index) })),
			strategy: "avalanche",
			monthlyPayment: monthlyPlanned,
			currentMonth,
		});
	return {
		combinedDebtBalance: debts.reduce(
			(sum, { debtBalance }) => sum + debtBalance,
			0,
		),
		combinedMinimumPayment: combinedMinimumPayment(debts),
		payoffMonths,
		payoffMonth,
		totalInterest,
		negativeAmortization,
	};
}
