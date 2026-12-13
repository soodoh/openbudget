import type { BudgetSummary } from "@/lib/contracts/budget";

/** A Budget with more than one member is Shared; otherwise it is Personal. */
export function isSharedBudget(budget: {
	members?: readonly unknown[];
}): boolean {
	return (budget.members?.length ?? 0) > 1;
}

/**
 * Member Attribution chrome shows on Shared Budgets, and on a solo Budget only
 * when the Budget turned it on (Budget Settings).
 */
export function showsAttribution(budget: {
	members?: readonly unknown[];
	showAttributionOnSolo?: boolean;
}): boolean {
	return isSharedBudget(budget) || budget.showAttributionOnSolo === true;
}

/** The switcher's two sections, each in the order the API listed them. */
export function groupBudgets<T extends Pick<BudgetSummary, "members">>(
	budgets: readonly T[],
): { personal: T[]; shared: T[] } {
	return {
		personal: budgets.filter((budget) => !isSharedBudget(budget)),
		shared: budgets.filter(isSharedBudget),
	};
}
