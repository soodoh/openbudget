import type { GridCategory, GridGroup } from "@/lib/contracts/budget";
import {
	loanPairingModeRefusal,
	pairedCategoryRefusal,
} from "@/lib/contracts/loan-pairing";
import { currentBudgetMonth } from "@/lib/planning/budget-month";
import { useAccounts } from "./use-accounts";
import { useBudgetGrid } from "./use-budget-grid";
import { useBudgets } from "./use-budgets";

/** What a **Loan Account** can be paired with. */
export interface LoanPairingOptions {
	/** The expense Category Groups, each with only the Categories to offer. */
	groups: GridGroup[];
	/** The Category the loan is paired with now, or null. */
	paired: GridCategory | null;
}

/**
 * The Categories the loan `accountId` (null for a new one) can be paired with:
 * every visible one that no other loan is paired with, and its own. `available` is false
 * until the Budget is known to be in **Zero-Based Mode**, so Forecast Mode never
 * shows pairing.
 */
export function useLoanPairingOptions(
	budgetId: string,
	accountId: string | null,
	{ enabled = true }: { enabled?: boolean } = {},
): {
	available: boolean;
	options: LoanPairingOptions | null;
	error: Error | null;
} {
	const budgets = useBudgets({ enabled });
	const budget = budgets.data?.find(({ id }) => id === budgetId);
	const available =
		enabled &&
		budget !== undefined &&
		loanPairingModeRefusal(budget.mode) === null;
	const accounts = useAccounts(budgetId, { enabled: available });
	const grid = useBudgetGrid(
		budgetId,
		currentBudgetMonth(budget?.timezone ?? "UTC"),
		{
			enabled: available,
		},
	);
	if (!available || !accounts.data || !grid.data)
		return {
			available,
			options: null,
			error: available ? (accounts.error ?? grid.error) : null,
		};

	const pairedId =
		accounts.data.find(({ id }) => id === accountId)?.pairedCategoryId ?? null;
	const taken = new Set(
		accounts.data.flatMap(({ id, pairedCategoryId }) =>
			id !== accountId && pairedCategoryId ? [pairedCategoryId] : [],
		),
	);
	const groups = grid.data.groups
		.filter(
			({ kind, isHidden, categories }) =>
				kind === "expense" &&
				(!isHidden || categories.some(({ id }) => id === pairedId)),
		)
		.map((group) => ({
			...group,
			categories: group.categories.filter(
				({ id, isHidden, linkedAccountId }) =>
					id === pairedId ||
					(!isHidden &&
						!taken.has(id) &&
						pairedCategoryRefusal({
							groupKind: group.kind,
							linkedAccountId,
						}) === null),
			),
		}));
	return {
		available,
		options: {
			groups,
			paired:
				groups
					.flatMap(({ categories }) => categories)
					.find(({ id }) => id === pairedId) ?? null,
		},
		error: null,
	};
}
