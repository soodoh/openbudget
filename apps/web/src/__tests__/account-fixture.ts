import type { AccountSummary } from "@/lib/contracts/ledger";

/**
 * A complete `AccountSummary` for component tests: an open, on-budget Checking
 * account with zero balances. The return type keeps the overrides' narrower
 * types, so the result can fill shapes such as `InvestmentAccountDetail.account`.
 */
export function makeAccount<T extends Partial<AccountSummary>>(
	// The `never` mapping rejects misspelled fields, which a generic would accept.
	overrides?: T & Record<Exclude<keyof T, keyof AccountSummary>, never>,
): AccountSummary & T {
	// Annotated so a new required field fails to compile until it gets a default.
	const defaults: AccountSummary = {
		id: "account-1",
		budgetId: "budget-1",
		name: "Joint Checking",
		type: "checking",
		onBudget: true,
		closed: false,
		closedDate: null,
		notes: null,
		sortOrder: 0,
		workingBalance: 0,
		clearedBalance: 0,
		unclearedBalance: 0,
		linkedCategoryId: null,
		loanTerms: null,
		autoInterestEnabled: null,
		pairedCategoryId: null,
		cardTerms: null,
	};
	return { ...defaults, ...overrides } as AccountSummary & T;
}
