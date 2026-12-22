import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { AccountType, BudgetMode } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { GoalService } from "@/lib/services/goal-service";
import { ServiceError } from "@/lib/services/payee-service";
import { asSaveUp } from "../goal-fixture";
import { createTestDb } from "../test-utils";

const NOW = new Date("2026-05-15T12:00:00Z");

describe("GoalService and Forecast Left to Budget integration", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let goals: GoalService;
	let planning: ForecastPlanningService;
	let userId: string;

	beforeEach(() => {
		db = createTestDb();
		goals = new GoalService(db);
		planning = new ForecastPlanningService(db);
		userId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Goal Tester",
				email: "goals@example.com",
				emailVerified: false,
				createdAt: NOW,
				updatedAt: NOW,
			})
			.run();
	});

	function seedBudget(mode: BudgetMode) {
		const budgetId = generateId();
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: `${mode} Budget`,
				mode,
				forecastLayout: "category",
				timezone: "UTC",
				createdBy: userId,
			})
			.run();

		if (mode === "forecast") {
			const incomeGroupId = generateId();
			const incomeCategoryId = generateId();
			const expenseGroupId = generateId();
			const expenseCategoryId = generateId();
			db.insert(schema.categoryGroup)
				.values([
					{ id: incomeGroupId, budgetId, name: "Income", kind: "income" },
					{ id: expenseGroupId, budgetId, name: "Living", kind: "expense" },
				])
				.run();
			db.insert(schema.category)
				.values([
					{ id: incomeCategoryId, groupId: incomeGroupId, name: "Salary" },
					{ id: expenseCategoryId, groupId: expenseGroupId, name: "Rent" },
				])
				.run();
			planning.setPlanned(
				budgetId,
				{
					target: { kind: "category", categoryId: incomeCategoryId },
					month: "2026-01",
					amount: 1_000_000,
					applyToFuture: true,
				},
				"owner",
			);
			planning.setPlanned(
				budgetId,
				{
					target: { kind: "category", categoryId: expenseCategoryId },
					month: "2026-01",
					amount: 400_000,
					applyToFuture: true,
				},
				"owner",
			);
		}
		return budgetId;
	}

	it("supports Save Up Goal CRUD, complete, archive, and reorder for Owner and Editor", () => {
		const budgetId = seedBudget("forecast");

		const first = goals.create(
			budgetId,
			{
				name: "Emergency Fund",
				targetAmount: 2_000_000,
				targetDate: "2026-12-31",
				monthlyPlanned: 65_000,
				expectedAnnualGrowthBps: 420,
			},
			"owner",
			NOW,
		);
		expect(first.kind).toBe("save_up");
		expect(first.sortOrder).toBe(0);
		expect(asSaveUp(first).projection.monthsRemaining).toBe(7);
		expect(asSaveUp(first).projection.projectionCurve).toHaveLength(7);

		const second = goals.create(
			budgetId,
			{
				name: "Japan Trip",
				targetAmount: 800_000,
				targetDate: null,
				monthlyPlanned: 50_000,
				expectedAnnualGrowthBps: null,
			},
			"editor",
			NOW,
		);
		expect(second.sortOrder).toBe(1);
		expect(asSaveUp(second).projection.monthsRemaining).toBeNull();
		expect(asSaveUp(second).projection.projectedCompletionMonth).toBe(
			"2027-09",
		);

		const reordered = goals.reorder(
			budgetId,
			{ goalIds: [second.id, first.id] },
			"editor",
			NOW,
		);
		expect(reordered.goals.map((g) => g.id)).toEqual([second.id, first.id]);
		expect(reordered.totalPlannedGoals).toBe(115_000);

		const edited = goals.update(
			budgetId,
			first.id,
			{
				name: "Rainy Day Fund",
				monthlyPlanned: 80_000,
				isCompleted: true,
			},
			"owner",
			NOW,
		);
		expect(edited.name).toBe("Rainy Day Fund");
		expect(edited.isCompleted).toBe(true);

		const archived = goals.update(
			budgetId,
			second.id,
			{ isArchived: true },
			"editor",
			NOW,
		);
		expect(archived.isArchived).toBe(true);

		const listed = goals.list(budgetId, { now: NOW });
		expect(listed.totalPlannedGoals).toBe(0);

		const fetched = goals.get(budgetId, first.id, NOW);
		expect(fetched.name).toBe("Rainy Day Fund");

		expect(goals.delete(budgetId, second.id, "owner")).toEqual({
			deleted: true,
		});
		expect(() => goals.get(budgetId, second.id, NOW)).toThrow(ServiceError);
	});

	it("rejects all Goal reads and writes with 422 on Zero-Based Mode budgets", () => {
		const zbBudgetId = seedBudget("zero_based");

		for (const action of [
			() => goals.list(zbBudgetId),
			() => goals.get(zbBudgetId, "any-id"),
			() =>
				goals.create(
					zbBudgetId,
					{ name: "Blocked", targetAmount: 100_000, monthlyPlanned: 10_000 },
					"owner",
				),
			() => goals.update(zbBudgetId, "any-id", { name: "Nope" }, "owner"),
			() => goals.reorder(zbBudgetId, { goalIds: [] }, "owner"),
			() => goals.delete(zbBudgetId, "any-id", "owner"),
		]) {
			expect(action).toThrowError(
				expect.objectContaining({ status: 422 }) as unknown as Error,
			);
		}
	});

	it("enforces Viewer read-only RBAC on Forecast Mode Goal mutations", () => {
		const budgetId = seedBudget("forecast");
		const created = goals.create(
			budgetId,
			{ name: "House Fund", targetAmount: 5_000_000, monthlyPlanned: 100_000 },
			"owner",
			NOW,
		);

		// Viewer can read
		expect(goals.list(budgetId, { now: NOW }).goals).toHaveLength(1);
		expect(goals.get(budgetId, created.id, NOW).id).toBe(created.id);

		// Viewer cannot mutate
		for (const action of [
			() =>
				goals.create(
					budgetId,
					{ name: "Denied", targetAmount: 50_000, monthlyPlanned: 5_000 },
					"viewer",
				),
			() => goals.update(budgetId, created.id, { name: "Denied" }, "viewer"),
			() => goals.reorder(budgetId, { goalIds: [created.id] }, "viewer"),
			() => goals.delete(budgetId, created.id, "viewer"),
		]) {
			expect(action).toThrowError(
				expect.objectContaining({ status: 403 }) as unknown as Error,
			);
		}
	});

	it("wires active Goals monthlyPlanned into Forecast Month and Yearly Calendar Left to Budget while excluding archived and completed Goals", () => {
		const budgetId = seedBudget("forecast");

		const activeA = goals.create(
			budgetId,
			{
				name: "Emergency Fund",
				targetAmount: 2_000_000,
				monthlyPlanned: 65_000,
			},
			"owner",
			NOW,
		);
		const activeB = goals.create(
			budgetId,
			{ name: "Vacation", targetAmount: 500_000, monthlyPlanned: 35_000 },
			"owner",
			NOW,
		);
		const completed = goals.create(
			budgetId,
			{ name: "Laptop", targetAmount: 200_000, monthlyPlanned: 25_000 },
			"owner",
			NOW,
		);
		goals.update(budgetId, completed.id, { isCompleted: true }, "owner", NOW);

		const archived = goals.create(
			budgetId,
			{ name: "Old Car", targetAmount: 800_000, monthlyPlanned: 40_000 },
			"owner",
			NOW,
		);
		goals.update(budgetId, archived.id, { isArchived: true }, "owner", NOW);

		// Active total = 65_000 + 35_000 = 100_000; completed & archived contribute 0.
		// Expected Income = 1_000_000, Planned Expenses = 400_000 -> Left to Budget = 500_000.
		const monthSummary = planning.getMonth(budgetId, "2026-05");
		expect(monthSummary.totals.plannedGoals).toBe(100_000);
		expect(monthSummary.totals.leftToBudget).toBe(500_000);

		const calendar = planning.getYearlyCalendar(budgetId, 2026, NOW);
		expect(calendar.months).toHaveLength(12);
		for (const month of calendar.months) {
			expect(month.totals.plannedGoals).toBe(100_000);
			expect(month.totals.leftToBudget).toBe(500_000);
		}

		// Updating an active goal immediately flows into Left to Budget
		goals.update(
			budgetId,
			activeA.id,
			{ monthlyPlanned: 150_000 },
			"editor",
			NOW,
		);
		goals.delete(budgetId, activeB.id, "owner");

		const updatedMonth = planning.getMonth(budgetId, "2026-05");
		expect(updatedMonth.totals.plannedGoals).toBe(150_000);
		expect(updatedMonth.totals.leftToBudget).toBe(450_000);
	});

	it("rejects all-undefined update payloads with 400 instead of throwing an unhandled Drizzle error", () => {
		const budgetId = seedBudget("forecast");
		const created = goals.create(
			budgetId,
			{ name: "Emergency Fund", targetAmount: 500_000, monthlyPlanned: 25_000 },
			"owner",
			NOW,
		);

		expect(() =>
			goals.update(budgetId, created.id, { name: undefined }, "owner", NOW),
		).toThrowError(
			expect.objectContaining({ status: 400 }) as unknown as Error,
		);
	});

	describe("Fund Allocations", () => {
		let budgetId: string;
		let accounts: AccountService;

		beforeEach(() => {
			budgetId = seedBudget("forecast");
			accounts = new AccountService(db);
		});

		function openAccount(
			name: string,
			type: AccountType,
			openingBalance: number,
			inBudgetId = budgetId,
		) {
			return accounts.create(
				inBudgetId,
				{ name, type, openingBalance, openingDate: "2026-01-01" },
				"owner",
			).id;
		}

		function saveUp(
			name: string,
			targetAmount: number,
			rest: {
				targetDate?: string;
				monthlyPlanned?: number;
				expectedAnnualGrowthBps?: number;
			} = {},
		) {
			return goals.create(
				budgetId,
				{ name, targetAmount, monthlyPlanned: 0, ...rest },
				"owner",
				NOW,
			).id;
		}

		function fix(goalId: string, accountId: string, allocatedAmount: number) {
			return goals.setAllocation(
				budgetId,
				goalId,
				accountId,
				{ allocationMode: "fixed_amount", allocatedAmount },
				"editor",
				NOW,
			);
		}

		function claimFullBalance(goalId: string, accountId: string) {
			return goals.setAllocation(
				budgetId,
				goalId,
				accountId,
				{ allocationMode: "full_balance" },
				"editor",
				NOW,
			);
		}

		function accountIn(
			list: ReturnType<GoalService["list"]>,
			accountId: string,
		) {
			const found = list.accountAllocations.find(
				(account) => account.accountId === accountId,
			);
			if (!found) throw new Error("Expected an eligible account");
			return found;
		}

		function goalIn(list: ReturnType<GoalService["list"]>, goalId: string) {
			const found = list.goals.find((row) => row.id === goalId);
			if (!found) throw new Error("Expected a Goal");
			return asSaveUp(found);
		}

		function post(accountId: string, amount: number) {
			db.insert(schema.transaction)
				.values({ id: generateId(), accountId, date: "2026-05-01", amount })
				.run();
		}

		it("surfaces an $800 overflow across three Goals and trims only the last one to fit", () => {
			const savings = openAccount("High-Yield Savings", "savings", 1_850_000);
			const brokerage = openAccount("Vanguard Brokerage", "inv_brokerage", 0);
			db.update(schema.financialAccount)
				.set({ cashSettlementBalance: 1_420_000 })
				.where(eq(schema.financialAccount.id, brokerage))
				.run();
			const emergency = saveUp("Emergency Fund", 2_000_000, {
				targetDate: "2026-12-31",
				monthlyPlanned: 65_000,
				expectedAnnualGrowthBps: 420,
			});
			const japan = saveUp("Japan Trip", 800_000, {
				targetDate: "2027-04-30",
				monthlyPlanned: 35_000,
				expectedAnnualGrowthBps: 0,
			});
			const remodel = saveUp("Home Remodel", 3_500_000, {
				targetDate: "2028-10-31",
				monthlyPlanned: 50_000,
				expectedAnnualGrowthBps: 650,
			});
			fix(emergency, savings, 1_200_000);
			fix(japan, savings, 450_000);
			fix(remodel, savings, 280_000);
			const before = claimFullBalance(remodel, brokerage);

			expect(accountIn(before, savings)).toMatchObject({
				accountBalance: 1_850_000,
				allocatedTotal: 1_930_000,
				unallocated: 0,
				overAllocated: 80_000,
				slices: [
					{ goalName: "Emergency Fund", amount: 1_200_000 },
					{ goalName: "Japan Trip", amount: 450_000 },
					{ goalName: "Home Remodel", amount: 280_000 },
				],
			});
			expect(accountIn(before, brokerage)).toMatchObject({
				allocatedTotal: 1_420_000,
				unallocated: 0,
				overAllocated: 0,
			});
			expect(
				before.goals.map((row) => asSaveUp(row).hasOverAllocatedAccount),
			).toEqual([true, true, true]);
			expect(goalIn(before, remodel).projection).toMatchObject({
				netFunded: 1_700_000,
				progressPct: 49,
				monthsRemaining: 29,
				projectedAtTarget: 3_553_829,
			});

			const after = goals.trimToFit(budgetId, savings, "editor", NOW);

			expect(accountIn(after, savings)).toMatchObject({
				allocatedTotal: 1_850_000,
				unallocated: 0,
				overAllocated: 0,
				slices: [
					{ goalId: emergency, amount: 1_200_000 },
					{ goalId: japan, amount: 450_000 },
					{ goalId: remodel, amount: 200_000 },
				],
			});
			expect(
				after.goals.some((row) => asSaveUp(row).hasOverAllocatedAccount),
			).toBe(false);
			const trimmed = goalIn(after, remodel);
			expect(trimmed.projection.netFunded).toBe(1_620_000);
			expect(trimmed.projection.projectedAtTarget).toBe(3_460_258);
			expect(trimmed.projection.projectionCurve[0].balance).toBe(1_620_000);
			expect(trimmed.allocations).toEqual([
				{
					accountId: savings,
					allocationMode: "fixed_amount",
					amount: 200_000,
				},
				{
					accountId: brokerage,
					allocationMode: "full_balance",
					amount: 1_420_000,
				},
			]);
			// The untouched Goals project exactly as before.
			for (const id of [emergency, japan]) {
				expect(goalIn(after, id)).toEqual({
					...goalIn(before, id),
					hasOverAllocatedAccount: false,
				});
			}
			// The trim is persisted, and trimming an account that fits changes nothing.
			expect(goals.list(budgetId, { now: NOW })).toEqual(after);
			expect(goals.trimToFit(budgetId, savings, "owner", NOW)).toEqual(after);
		});

		it("tracks the live working balance in full_balance mode and moves status with it", () => {
			const cash = openAccount("Wallet", "cash", 40_000);
			const goalId = saveUp("Camera", 100_000, { targetDate: "2026-06-30" });

			const start = claimFullBalance(goalId, cash);
			expect(goalIn(start, goalId).projection).toMatchObject({
				netFunded: 40_000,
				status: "at_risk",
			});

			post(cash, 60_000);
			const funded = goals.get(budgetId, goalId, NOW);
			expect(funded.projection).toMatchObject({
				netFunded: 100_000,
				progressPct: 100,
				status: "on_track",
			});

			post(cash, -130_000);
			const overdrawn = goals.list(budgetId, { now: NOW });
			expect(accountIn(overdrawn, cash)).toMatchObject({
				accountBalance: -30_000,
				allocatedTotal: 0,
				unallocated: 0,
				overAllocated: 0,
			});
			expect(goalIn(overdrawn, goalId).projection.netFunded).toBe(0);
		});

		it("trims in reverse sort order, removing emptied allocations and converting full_balance to fixed_amount", () => {
			const checking = openAccount("Checking", "checking", 100_000);
			const first = saveUp("First", 500_000);
			const second = saveUp("Second", 500_000);
			const third = saveUp("Third", 500_000);
			fix(first, checking, 30_000);
			claimFullBalance(second, checking);
			const before = fix(third, checking, 20_000);
			expect(accountIn(before, checking).overAllocated).toBe(50_000);

			const after = goals.trimToFit(budgetId, checking, "owner", NOW);
			expect(accountIn(after, checking)).toMatchObject({
				allocatedTotal: 100_000,
				overAllocated: 0,
			});
			expect(goalIn(after, first).allocations).toMatchObject([
				{ allocationMode: "fixed_amount", amount: 30_000 },
			]);
			expect(goalIn(after, second).allocations).toMatchObject([
				{ allocationMode: "fixed_amount", amount: 70_000 },
			]);
			expect(goalIn(after, third).allocations).toEqual([]);

			// The converted row no longer follows the balance.
			post(checking, 25_000);
			expect(
				accountIn(goals.list(budgetId, { now: NOW }), checking).unallocated,
			).toBe(25_000);
		});

		it("follows reordered Goals when trimming and brings an overdrawn account to 0 over-allocated", () => {
			const checking = openAccount("Checking", "checking", 50_000);
			const first = saveUp("First", 500_000);
			const second = saveUp("Second", 500_000);
			fix(first, checking, 40_000);
			fix(second, checking, 40_000);
			goals.reorder(budgetId, { goalIds: [second, first] }, "owner", NOW);

			const after = goals.trimToFit(budgetId, checking, "owner", NOW);
			expect(
				accountIn(after, checking).slices.map(({ goalId, amount }) => [
					goalId,
					amount,
				]),
			).toEqual([
				[second, 40_000],
				[first, 10_000],
			]);

			post(checking, -60_000);
			const emptied = goals.trimToFit(budgetId, checking, "owner", NOW);
			expect(accountIn(emptied, checking)).toMatchObject({
				accountBalance: -10_000,
				overAllocated: 0,
				slices: [],
			});
		});

		it("replaces, and at 0 removes, a Goal's allocation on an account", () => {
			const checking = openAccount("Checking", "checking", 100_000);
			const goalId = saveUp("Laptop", 200_000);
			claimFullBalance(goalId, checking);
			const replaced = fix(goalId, checking, 25_000);
			expect(goalIn(replaced, goalId).allocations).toEqual([
				{
					accountId: checking,
					allocationMode: "fixed_amount",
					amount: 25_000,
				},
			]);
			expect(accountIn(replaced, checking).unallocated).toBe(75_000);

			const removed = fix(goalId, checking, 0);
			expect(goalIn(removed, goalId).allocations).toEqual([]);
			expect(db.select().from(schema.goalFundAllocation).all()).toEqual([]);
		});

		it("releases an archived Goal's claim but keeps a completed Goal's", () => {
			const checking = openAccount("Checking", "checking", 100_000);
			const archived = saveUp("Archived", 200_000);
			const completed = saveUp("Completed", 200_000);
			fix(archived, checking, 80_000);
			fix(completed, checking, 60_000);
			goals.update(budgetId, completed, { isCompleted: true }, "owner", NOW);
			expect(
				accountIn(goals.list(budgetId, { now: NOW }), checking).overAllocated,
			).toBe(40_000);

			const released = goals.update(
				budgetId,
				archived,
				{ isArchived: true },
				"owner",
				NOW,
			);
			expect(released).toMatchObject({
				hasOverAllocatedAccount: false,
				projection: { netFunded: 80_000 },
			});
			expect(
				accountIn(goals.list(budgetId, { now: NOW }), checking),
			).toMatchObject({ allocatedTotal: 60_000, overAllocated: 0 });
		});

		it("rejects ineligible accounts, Pay Down Goals, Zero-Based Mode and Viewers", () => {
			const checking = openAccount("Checking", "checking", 100_000);
			const goalId = saveUp("Laptop", 200_000);
			const payDown = saveUp("Card payoff", 200_000);
			db.update(schema.goal)
				.set({ kind: "pay_down" })
				.where(eq(schema.goal.id, payDown))
				.run();
			const closed = openAccount("Old Savings", "savings", 0);
			accounts.update(budgetId, closed, { closed: true }, "owner");
			const ineligible = [
				closed,
				openAccount("Visa", "credit_card", 0),
				openAccount("House", "real_estate", 100_000),
				openAccount("IOU", "other_liability", -100_000),
			];

			const status = (code: number) =>
				expect.objectContaining({ status: code }) as unknown as Error;
			for (const accountId of ineligible) {
				expect(() => fix(goalId, accountId, 100)).toThrowError(status(422));
				expect(() =>
					goals.trimToFit(budgetId, accountId, "owner"),
				).toThrowError(status(422));
			}
			expect(() => fix(payDown, checking, 100)).toThrowError(status(422));
			expect(() => fix("missing", checking, 100)).toThrowError(status(404));
			expect(() => fix(goalId, "missing", 100)).toThrowError(status(404));
			expect(() => fix(goalId, checking, -1)).toThrowError(status(400));

			const zeroBased = seedBudget("zero_based");
			const zbChecking = openAccount("ZB", "checking", 100, zeroBased);
			// Another Budget's account is as good as missing.
			expect(() => fix(goalId, zbChecking, 100)).toThrowError(status(404));
			expect(() =>
				goals.setAllocation(
					zeroBased,
					"any",
					zbChecking,
					{ allocationMode: "full_balance" },
					"owner",
				),
			).toThrowError(status(422));
			expect(() =>
				goals.trimToFit(zeroBased, zbChecking, "owner"),
			).toThrowError(status(422));

			expect(() =>
				goals.setAllocation(
					budgetId,
					goalId,
					checking,
					{ allocationMode: "full_balance" },
					"viewer",
				),
			).toThrowError(status(403));
			expect(() => goals.trimToFit(budgetId, checking, "viewer")).toThrowError(
				status(403),
			);

			expect(
				goals
					.list(budgetId, { now: NOW })
					.accountAllocations.map(({ accountId }) => accountId),
			).toEqual([checking]);
			expect(db.select().from(schema.goalFundAllocation).all()).toEqual([]);
		});

		it("ignores an allocation while its account is closed and restores it on reopening", () => {
			const savings = openAccount("Savings", "savings", 100_000);
			const goalId = saveUp("Laptop", 200_000);
			fix(goalId, savings, 30_000);

			accounts.update(budgetId, savings, { closed: true }, "owner");
			const whileClosed = goals.list(budgetId, { now: NOW });
			expect(whileClosed.accountAllocations).toEqual([]);
			expect(goalIn(whileClosed, goalId)).toMatchObject({
				allocations: [],
				projection: { netFunded: 0 },
			});

			accounts.update(budgetId, savings, { closed: false }, "owner");
			expect(
				asSaveUp(goals.get(budgetId, goalId, NOW)).projection.netFunded,
			).toBe(30_000);
		});
	});
});
