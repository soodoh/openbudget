import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { AccountType, BudgetMode, Minor } from "@/lib/contracts/common";
import type {
	CreatePayDownGoalInput,
	CreateSaveUpGoalInput,
} from "@/lib/contracts/goals";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { GoalService } from "@/lib/services/goal-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

/**
 * Goals across Fresh Start (ADR-0005), built around the worked example: a
 * Forecast Budget with High-Yield Savings, a closed Old Savings and a Sapphire
 * Preferred card, an Emergency Fund Save Up Goal funded from both savings
 * accounts, an archived Old Vacation Goal, a Card Freedom Pay Down Goal and an
 * "Auto-save" rule that links rows to Emergency Fund.
 */
describe("Fresh Start Goals", () => {
	let db: ReturnType<typeof createTestDb>;
	let budgets: BudgetService;
	let accounts: AccountService;
	let goals: GoalService;
	let rules: TransactionRuleService;
	let planning: ForecastPlanningService;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		budgets = new BudgetService(db);
		accounts = new AccountService(db);
		goals = new GoalService(db);
		rules = new TransactionRuleService(db);
		planning = new ForecastPlanningService(db);
	});

	function createBudget(mode: BudgetMode): string {
		return budgets.create("owner", { name: "Household", mode }).id;
	}

	function openAccount(
		budgetId: string,
		name: string,
		type: AccountType,
		openingBalance: Minor = 0,
	): string {
		return accounts.create(budgetId, { name, type, openingBalance }, "owner")
			.id;
	}

	function closeAccount(budgetId: string, accountId: string) {
		accounts.update(budgetId, accountId, { closed: true }, "owner");
	}

	function expenseCategory(budgetId: string, name: string): string {
		const categories = new CategoryService(db);
		const group = categories.createGroup(budgetId, { name: `${name} group` });
		return categories.createCategory(budgetId, group.id, { name }).id;
	}

	function saveUp(budgetId: string, input: CreateSaveUpGoalInput): string {
		return goals.create(budgetId, input, "owner").id;
	}

	function payDown(
		budgetId: string,
		input: Omit<CreatePayDownGoalInput, "kind">,
	): string {
		return goals.create(budgetId, { kind: "pay_down", ...input }, "owner").id;
	}

	function allocate(
		budgetId: string,
		goalId: string,
		accountId: string,
		allocatedAmount: Minor,
	) {
		goals.setAllocation(
			budgetId,
			goalId,
			accountId,
			{ allocationMode: "fixed_amount", allocatedAmount },
			"owner",
		);
	}

	function linkRule(budgetId: string, name: string, goalId: string) {
		rules.create(
			budgetId,
			{
				name,
				conditions: [
					{
						field: "originalStatement",
						operator: "contains",
						value: name,
					},
				],
				actions: { linkGoalId: goalId, goalLinkKind: "contribution" },
			},
			"owner",
		);
	}

	function freshStart(sourceId: string, mode?: BudgetMode): string {
		return budgets.freshStart("owner", sourceId, {
			name: "Next year",
			month: "2027-01",
			mode,
		}).id;
	}

	function accountId(budgetId: string, name: string): string {
		const account = accounts
			.list(budgetId)
			.find((candidate) => candidate.name === name);
		if (!account) throw new Error(`No account ${name}`);
		return account.id;
	}

	function goalNamed(budgetId: string, name: string) {
		const found = goals.list(budgetId).goals.find((row) => row.name === name);
		if (!found) throw new Error(`No Goal ${name}`);
		return found;
	}

	function saveUpNamed(budgetId: string, name: string) {
		const found = goalNamed(budgetId, name);
		if (found.kind !== "save_up") throw new Error("Expected a Save Up Goal");
		return found;
	}

	function payDownNamed(budgetId: string, name: string) {
		const found = goalNamed(budgetId, name);
		if (found.kind !== "pay_down") throw new Error("Expected a Pay Down Goal");
		return found;
	}

	/** The rows Fresh Start must not create in a Budget that takes no Goals. */
	function goalRowCounts(budgetId: string) {
		const inBudget = eq(schema.goal.budgetId, budgetId);
		return {
			goals: db.select().from(schema.goal).where(inBudget).all().length,
			allocations: db
				.select()
				.from(schema.goalFundAllocation)
				.innerJoin(
					schema.goal,
					eq(schema.goal.id, schema.goalFundAllocation.goalId),
				)
				.where(inBudget)
				.all().length,
			liabilityLinks: db
				.select()
				.from(schema.goalLiabilityLink)
				.innerJoin(
					schema.goal,
					eq(schema.goal.id, schema.goalLiabilityLink.goalId),
				)
				.where(inBudget)
				.all().length,
		};
	}

	function workedExample() {
		const sourceId = createBudget("forecast");
		const highYield = openAccount(
			sourceId,
			"High-Yield Savings",
			"savings",
			1_500_000,
		);
		const oldSavings = openAccount(sourceId, "Old Savings", "savings");
		const card = openAccount(
			sourceId,
			"Sapphire Preferred",
			"credit_card",
			-400_000,
		);
		const emergencyFund = saveUp(sourceId, {
			name: "Emergency Fund",
			targetAmount: 2_000_000,
			targetDate: "2028-06-01",
			monthlyPlanned: 60_000,
			expectedAnnualGrowthBps: 400,
		});
		allocate(sourceId, emergencyFund, highYield, 1_000_000);
		allocate(sourceId, emergencyFund, oldSavings, 50_000);
		closeAccount(sourceId, oldSavings);
		const oldVacation = saveUp(sourceId, {
			name: "Old Vacation",
			targetAmount: 100_000,
			monthlyPlanned: 5_000,
		});
		goals.update(sourceId, oldVacation, { isArchived: true }, "owner");
		payDown(sourceId, {
			name: "Card Freedom",
			monthlyPlanned: 30_000,
			liabilities: [{ accountId: card }],
		});
		linkRule(sourceId, "Auto-save", emergencyFund);
		return { sourceId, highYield, card, emergencyFund };
	}

	describe("Forecast → Forecast", () => {
		it("carries over the worked example's active Goals, remapped to the new accounts and rule", () => {
			const { sourceId, highYield, card, emergencyFund } = workedExample();
			const before = goals.list(sourceId);

			const id = freshStart(sourceId);

			const carried = goals.list(id);
			expect(carried.goals.map(({ name }) => name)).toEqual([
				"Emergency Fund",
				"Card Freedom",
			]);
			const fund = saveUpNamed(id, "Emergency Fund");
			expect(fund).toMatchObject({
				targetAmount: 2_000_000,
				targetDate: "2028-06-01",
				monthlyPlanned: 60_000,
				expectedAnnualGrowthBps: 400,
				sortOrder: 0,
				isCompleted: false,
				isArchived: false,
			});
			expect(fund.id).not.toBe(emergencyFund);
			const newHighYield = accountId(id, "High-Yield Savings");
			expect(newHighYield).not.toBe(highYield);
			expect(
				fund.allocations.map(({ accountId, amount }) => ({
					accountId,
					amount,
				})),
			).toEqual([{ accountId: newHighYield, amount: 1_000_000 }]);
			const freedom = payDownNamed(id, "Card Freedom");
			expect(freedom).toMatchObject({ monthlyPlanned: 30_000, sortOrder: 2 });
			const newCard = accountId(id, "Sapphire Preferred");
			expect(newCard).not.toBe(card);
			expect(freedom.liabilities.map(({ accountId }) => accountId)).toEqual([
				newCard,
			]);
			expect(carried.totalPlannedGoals).toBe(90_000);
			expect(planning.getMonth(id, "2027-01").totals.plannedGoals).toBe(90_000);
			expect(rules.list(id)).toMatchObject([
				{
					name: "Auto-save",
					enabled: true,
					hasWarning: false,
					actions: { linkGoalId: fund.id, goalLinkKind: "contribution" },
				},
			]);
			expect(goals.list(sourceId)).toEqual(before);
		});

		it("carries each link's tracking path and fallback terms, with its expense Category remapped", () => {
			const sourceId = createBudget("forecast");
			const card = openAccount(sourceId, "Card", "credit_card", -200_000);
			const loan = openAccount(sourceId, "Loan", "other_liability", -900_000);
			const debtPayments = expenseCategory(sourceId, "Debt payments");
			const goalId = payDown(sourceId, {
				name: "Debt free",
				monthlyPlanned: 40_000,
				liabilities: [
					{
						accountId: card,
						aprBasisPoints: 2499,
						minimumPayment: 4_000,
						monthlyEscrowFees: 500,
					},
					{ accountId: loan, expenseCategoryId: debtPayments },
				],
			});
			goals.setLiabilityTracking(
				sourceId,
				goalId,
				loan,
				{ trackingPath: "expense_category" },
				"owner",
			);

			const id = freshStart(sourceId);

			const carried = payDownNamed(id, "Debt free");
			expect(carried.monthlyPlanned).toBe(40_000);
			expect(carried.liabilities).toMatchObject([
				{
					accountId: accountId(id, "Card"),
					trackingPath: "pay_down_goal",
					expenseCategoryId: null,
					aprBasisPoints: 2499,
					minimumPayment: 4_000,
					monthlyEscrowFees: 500,
				},
				{
					accountId: accountId(id, "Loan"),
					trackingPath: "expense_category",
					expenseCategoryName: "Debt payments",
				},
			]);
			expect(carried.liabilities[1].expenseCategoryId).not.toBe(debtPayments);
		});

		it("plans nothing for a Pay Down Goal whose only tracked liability is closed", () => {
			const sourceId = createBudget("forecast");
			const paidCard = openAccount(sourceId, "Paid card", "credit_card");
			const openCard = openAccount(
				sourceId,
				"Open card",
				"credit_card",
				-5_000,
			);
			const goalId = payDown(sourceId, {
				name: "Paid off",
				monthlyPlanned: 20_000,
				liabilities: [{ accountId: paidCard }, { accountId: openCard }],
			});
			goals.setLiabilityTracking(
				sourceId,
				goalId,
				openCard,
				{ trackingPath: "unplanned" },
				"owner",
			);
			closeAccount(sourceId, paidCard);

			const id = freshStart(sourceId);

			const carried = payDownNamed(id, "Paid off");
			expect(carried.monthlyPlanned).toBe(0);
			expect(carried.liabilities).toMatchObject([
				{ accountName: "Open card", trackingPath: "unplanned" },
			]);
			expect(goals.list(id).totalPlannedGoals).toBe(0);
		});

		it("keeps Monthly Planned while a tracked liability remains", () => {
			const sourceId = createBudget("forecast");
			const paidCard = openAccount(sourceId, "Paid card", "credit_card");
			const openCard = openAccount(
				sourceId,
				"Open card",
				"credit_card",
				-5_000,
			);
			payDown(sourceId, {
				name: "Cards",
				monthlyPlanned: 20_000,
				liabilities: [{ accountId: paidCard }, { accountId: openCard }],
			});
			closeAccount(sourceId, paidCard);

			const carried = payDownNamed(freshStart(sourceId), "Cards");

			expect(carried.monthlyPlanned).toBe(20_000);
			expect(carried.liabilities).toMatchObject([{ accountName: "Open card" }]);
		});

		it("keeps a completed Goal completed, with its Monthly Planned and full-balance allocation", () => {
			const sourceId = createBudget("forecast");
			const savings = openAccount(sourceId, "Savings", "savings", 30_000);
			const card = openAccount(sourceId, "Card", "credit_card");
			const car = saveUp(sourceId, {
				name: "Car",
				targetAmount: 30_000,
				monthlyPlanned: 1_000,
			});
			goals.setAllocation(
				sourceId,
				car,
				savings,
				{ allocationMode: "full_balance" },
				"owner",
			);
			goals.update(sourceId, car, { isCompleted: true }, "owner");
			const paid = payDown(sourceId, {
				name: "Card paid",
				monthlyPlanned: 2_000,
				liabilities: [{ accountId: card }],
			});
			goals.update(sourceId, paid, { isCompleted: true }, "owner");
			closeAccount(sourceId, card);

			const id = freshStart(sourceId);

			expect(saveUpNamed(id, "Car")).toMatchObject({
				isCompleted: true,
				monthlyPlanned: 1_000,
				allocations: [{ allocationMode: "full_balance", amount: 30_000 }],
			});
			expect(payDownNamed(id, "Card paid")).toMatchObject({
				isCompleted: true,
				monthlyPlanned: 2_000,
				liabilities: [],
			});
			expect(goals.list(id).totalPlannedGoals).toBe(0);
		});

		it("turns off a rule linking to an archived Goal, naming it", () => {
			const sourceId = createBudget("forecast");
			const goalId = saveUp(sourceId, {
				name: "Old Vacation",
				targetAmount: 100_000,
			});
			linkRule(sourceId, "Vacation", goalId);
			goals.update(sourceId, goalId, { isArchived: true }, "owner");

			const [rule] = rules.list(freshStart(sourceId));

			expect(rule).toMatchObject({
				enabled: false,
				hasWarning: true,
				warningMessage: 'Not carried over by Fresh Start: Goal "Old Vacation".',
			});
			expect(rule.actions).not.toHaveProperty("linkGoalId");
		});

		it("leaves transaction Goal links behind, so progress restarts from Fund Allocations", () => {
			const sourceId = createBudget("forecast");
			const savings = openAccount(sourceId, "Savings", "savings", 100_000);
			const goalId = saveUp(sourceId, { name: "Trip", targetAmount: 100_000 });
			allocate(sourceId, goalId, savings, 40_000);
			const ledger = new TransactionService(db);
			const linked = ledger.create(
				sourceId,
				{
					accountId: savings,
					date: "2026-05-02",
					amount: 10_000,
					goalId,
					goalLinkKind: "contribution",
				},
				"owner",
			);

			const id = freshStart(sourceId);

			expect(saveUpNamed(id, "Trip").projection.netFunded).toBe(40_000);
			expect(saveUpNamed(sourceId, "Trip").projection.netFunded).toBe(50_000);
			expect(ledger.getById(sourceId, linked.id)).toMatchObject({
				goalId,
				goalLinkKind: "contribution",
			});
		});
	});

	describe("Forecast → Zero-Based", () => {
		it("creates no Goals, leaves the source's intact, and turns the linked rule off naming the Goal", () => {
			const { sourceId } = workedExample();
			const before = goals.list(sourceId);

			const id = freshStart(sourceId, "zero_based");

			expect(goalRowCounts(id)).toEqual({
				goals: 0,
				allocations: 0,
				liabilityLinks: 0,
			});
			expect(goals.list(sourceId)).toEqual(before);
			const [rule] = rules.list(id);
			expect(rule).toMatchObject({
				name: "Auto-save",
				enabled: false,
				hasWarning: true,
				warningMessage:
					'Not carried over by Fresh Start: Goal "Emergency Fund".',
			});
			expect(rule.actions).not.toHaveProperty("linkGoalId");
			expect(rule.actions).not.toHaveProperty("goalLinkKind");
		});
	});

	describe("Zero-Based → Forecast", () => {
		it("starts with no Goals, whatever Targets the source has", () => {
			const sourceId = createBudget("zero_based");
			openAccount(sourceId, "Savings", "savings", 100_000);
			const vacation = expenseCategory(sourceId, "Vacation");
			db.insert(schema.target)
				.values({
					id: "vacation-target",
					categoryId: vacation,
					cadence: "custom",
					rolloverBehavior: "have_balance",
					amount: 300_000,
				})
				.run();

			const id = freshStart(sourceId, "forecast");

			expect(goals.list(id)).toMatchObject({
				goals: [],
				totalPlannedGoals: 0,
			});
		});
	});
});
