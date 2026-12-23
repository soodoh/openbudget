/**
 * Three debts whose Avalanche and Snowball orders differ: a mortgage with escrow
 * and a Paired Category, a car loan, and a credit card carrying a balance.
 */
import type { GridData } from "@/lib/contracts/budget";
import type { AccountSummary } from "@/lib/contracts/ledger";
import { makeAccount } from "../../src/__tests__/account-fixture";
import { pairingResponses } from "../../src/__tests__/loan-pairing-fixture";

const BUDGET_ID = "budget";

function debt(overrides: Partial<AccountSummary>): AccountSummary {
	return makeAccount({ budgetId: BUDGET_ID, ...overrides }) as AccountSummary;
}

const accounts: AccountSummary[] = [
	debt({
		id: "mortgage",
		name: "Home Mortgage",
		type: "loan_mortgage",
		onBudget: false,
		workingBalance: -28_450_000,
		loanTerms: {
			aprBasisPoints: 625,
			minimumPayment: 218_000,
			monthlyEscrowFees: 42_000,
			paymentDueDay: 15,
		},
		autoInterestEnabled: true,
		pairedCategoryId: "car-payment",
	}),
	debt({
		id: "car",
		name: "Car Loan",
		type: "loan_auto",
		onBudget: false,
		workingBalance: -640_000,
		loanTerms: {
			aprBasisPoints: 490,
			minimumPayment: 38_000,
			monthlyEscrowFees: 0,
			paymentDueDay: 1,
		},
		autoInterestEnabled: true,
	}),
	debt({
		id: "visa",
		name: "Visa Signature",
		type: "credit_card",
		workingBalance: -980_000,
		cardTerms: { aprBasisPoints: 2299, minimumPayment: 25_000 },
	}),
];

/** The pairing fixture's grid, with the mortgage's Category named for it. */
function pairing(): Record<string, unknown> {
	const responses = pairingResponses(BUDGET_ID, { carTarget: 218_000 });
	const grid = responses[`/api/budgets/${BUDGET_ID}/grid`] as GridData;
	const paired = grid.groups
		.flatMap(({ categories }) => categories)
		.find(({ id }) => id === "car-payment");
	if (paired) paired.name = "Mortgage Payment";
	return responses;
}

/** Everything the **Loan Planner** reads, for the date the visual clock pins. */
export function loanPlannerResponses(): Record<string, unknown> {
	const responses = pairing();
	return {
		"/api/budgets": responses["/api/budgets"],
		[`/api/budgets/${BUDGET_ID}/accounts`]: accounts,
		[`/api/budgets/${BUDGET_ID}/grid?month=2026-03`]:
			responses[`/api/budgets/${BUDGET_ID}/grid`],
		[`/api/budgets/${BUDGET_ID}/bank-sync`]: { connections: [], links: [] },
	};
}
