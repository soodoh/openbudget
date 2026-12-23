import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { BUDGET_MODES, type BudgetMode } from "@/lib/contracts/common";
import type { CreateAccountInput } from "@/lib/contracts/ledger";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { GoalService } from "@/lib/services/goal-service";
import { createTestDb } from "../test-utils";

const CARD_TERMS = { aprBasisPoints: 1999, minimumPayment: 12_000 };
const LINK_TERMS = {
	aprBasisPoints: 2400,
	minimumPayment: 5_000,
	monthlyEscrowFees: 0,
};

describe("credit card terms", () => {
	let db: ReturnType<typeof createTestDb>;
	let accounts: AccountService;
	let budgets: BudgetService;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		accounts = new AccountService(db);
		budgets = new BudgetService(db);
	});

	function createBudget(mode: BudgetMode): string {
		return budgets.create("owner", { name: "Household", mode }).id;
	}

	function openCard(budgetId: string, input: Partial<CreateAccountInput> = {}) {
		return accounts.create(budgetId, {
			name: "Visa",
			type: "credit_card",
			openingBalance: -400_000,
			openingDate: "2026-01-01",
			...input,
		});
	}

	const refusal = (status: number, message: string) =>
		expect.objectContaining({
			status,
			message: expect.stringContaining(message),
		}) as unknown as Error;

	describe.each(BUDGET_MODES)("on a %s Budget Account", (mode) => {
		it("adds terms on creation, or later, then changes and clears them", () => {
			const budgetId = createBudget(mode);
			expect(openCard(budgetId, { cardTerms: CARD_TERMS }).cardTerms).toEqual(
				CARD_TERMS,
			);

			const { id, cardTerms } = openCard(budgetId, { name: "Other" });
			expect(cardTerms).toBeNull();
			const changed = { aprBasisPoints: 0, minimumPayment: 2_500 };
			for (const terms of [CARD_TERMS, changed, null]) {
				accounts.update(budgetId, id, { cardTerms: terms });
				expect(accounts.getById(budgetId, id).cardTerms).toEqual(terms);
			}
		});

		it("keeps the terms through an edit that doesn't name them", () => {
			const budgetId = createBudget(mode);
			const { id } = openCard(budgetId, { cardTerms: CARD_TERMS });

			accounts.update(budgetId, id, { name: "Rewards Visa" });

			expect(accounts.getById(budgetId, id).cardTerms).toEqual(CARD_TERMS);
		});
	});

	it.each([
		["only an APR", { aprBasisPoints: 1999 }],
		["only a minimum payment", { minimumPayment: 12_000 }],
		["an APR over 100%", { ...CARD_TERMS, aprBasisPoints: 10_001 }],
		["a negative minimum payment", { ...CARD_TERMS, minimumPayment: -1 }],
		["escrow", { ...CARD_TERMS, monthlyEscrowFees: 100 }],
	])("refuses %s", (_label, terms) => {
		const budgetId = createBudget("forecast");
		const cardTerms = terms as typeof CARD_TERMS;
		const { id } = openCard(budgetId, { name: "Other" });

		expect(() => openCard(budgetId, { cardTerms })).toThrow();
		expect(() => accounts.update(budgetId, id, { cardTerms })).toThrow();
		expect(accounts.list(budgetId)).toMatchObject([{ cardTerms: null }]);
	});

	it.each<[string, Partial<CreateAccountInput>]>([
		["a checking account", { type: "checking" }],
		["an off-budget credit card", { onBudget: false }],
		["a Loan Account", { type: "loan_personal", onBudget: false }],
	])("refuses terms on %s", (_label, input) => {
		const budgetId = createBudget("forecast");
		const expected = refusal(422, "credit card Budget Accounts");

		expect(() =>
			openCard(budgetId, { ...input, cardTerms: CARD_TERMS }),
		).toThrow(expected);
		const { id } = openCard(budgetId, input);
		expect(() =>
			accounts.update(budgetId, id, { cardTerms: CARD_TERMS }),
		).toThrow(expected);
	});

	it.each<[string, { type?: "savings"; onBudget?: boolean }]>([
		["becomes another type", { type: "savings" }],
		["leaves the budget", { onBudget: false }],
	])("clears the terms when a card %s", (_label, change) => {
		const budgetId = createBudget("zero_based");
		const { id } = openCard(budgetId, {
			openingBalance: 0,
			cardTerms: CARD_TERMS,
		});

		expect(accounts.update(budgetId, id, change).cardTerms).toBeNull();
		expect(
			accounts.update(budgetId, id, { type: "credit_card", onBudget: true })
				.cardTerms,
		).toBeNull();
	});

	it("refuses a Viewer changing terms", () => {
		const budgetId = createBudget("forecast");
		const { id } = openCard(budgetId, { cardTerms: CARD_TERMS });

		expect(() =>
			accounts.update(budgetId, id, { cardTerms: null }, "viewer"),
		).toThrow(refusal(403, ""));
		expect(accounts.getById(budgetId, id).cardTerms).toEqual(CARD_TERMS);
	});

	it("gives a Pay Down Goal the card's terms over its link's, until they are cleared", () => {
		const budgetId = createBudget("forecast");
		const goals = new GoalService(db);
		const { id: accountId } = openCard(budgetId);
		const { id: goalId } = goals.create(
			budgetId,
			{
				kind: "pay_down",
				name: "Clear the Visa",
				monthlyPlanned: 20_000,
				liabilities: [{ accountId, ...LINK_TERMS }],
			},
			"owner",
		);
		const liability = () => {
			const goal = goals.get(budgetId, goalId);
			if (goal.kind !== "pay_down") throw new Error("Expected Pay Down");
			return goal.liabilities[0];
		};
		expect(liability()).toMatchObject({
			...LINK_TERMS,
			hasLoanProfile: false,
		});

		accounts.update(budgetId, accountId, { cardTerms: CARD_TERMS });
		expect(liability()).toMatchObject({
			...CARD_TERMS,
			monthlyEscrowFees: 0,
			hasLoanProfile: true,
		});
		expect(goals.list(budgetId).liabilityAccounts).toMatchObject([
			{ accountId, loanTerms: { ...CARD_TERMS, monthlyEscrowFees: 0 } },
		]);

		// What a client sends for read-only terms leaves the link's own alone.
		goals.update(budgetId, goalId, { liabilities: [{ accountId }] }, "owner");
		accounts.update(budgetId, accountId, { cardTerms: null });
		expect(liability()).toMatchObject({
			...LINK_TERMS,
			hasLoanProfile: false,
		});
	});

	it.each(
		BUDGET_MODES.flatMap((from) =>
			BUDGET_MODES.map((to): [BudgetMode, BudgetMode] => [from, to]),
		),
	)("carries terms over in a %s to %s Fresh Start", (from, to) => {
		const budgetId = createBudget(from);
		openCard(budgetId, { cardTerms: CARD_TERMS });
		openCard(budgetId, { name: "No terms" });

		const next = budgets.freshStart("owner", budgetId, {
			name: "Next year",
			month: "2026-05",
			mode: to,
		}).id;

		expect(accounts.list(next)).toMatchObject([
			{ name: "Visa", cardTerms: CARD_TERMS },
			{ name: "No terms", cardTerms: null },
		]);
	});
});
