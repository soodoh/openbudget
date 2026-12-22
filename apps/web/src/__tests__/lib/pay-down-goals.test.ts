import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { AccountType, BudgetMode, Month } from "@/lib/contracts/common";
import type {
	CreatePayDownGoalInput,
	GoalListResponse,
	PayDownGoalDto,
} from "@/lib/contracts/goals";
import { AccountService } from "@/lib/services/account-service";
import { CategoryService } from "@/lib/services/category-service";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { ForecastSettingsService } from "@/lib/services/forecast-settings-service";
import { GoalService } from "@/lib/services/goal-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

const NOW = new Date("2026-05-15T12:00:00Z");
const MONTH = "2026-05";
const BUDGET = "fc";

describe("Pay Down Goals", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let goals: GoalService;
	let planning: ForecastPlanningService;
	let accounts: AccountService;
	let ledger: TransactionService;

	function seedBudget(id: string, mode: BudgetMode) {
		db.insert(schema.budget)
			.values({
				id,
				name: id,
				mode,
				forecastLayout: "category",
				timezone: "UTC",
				createdBy: "alex",
			})
			.run();
	}

	beforeEach(() => {
		db = createTestDb();
		goals = new GoalService(db);
		planning = new ForecastPlanningService(db);
		accounts = new AccountService(db);
		ledger = new TransactionService(db);
		db.insert(schema.user)
			.values({ id: "alex", name: "Alex", email: "alex@example.com" })
			.run();
		seedBudget(BUDGET, "forecast");
		seedBudget("zb", "zero_based");
		db.insert(schema.categoryGroup)
			.values([
				{ id: "income", budgetId: BUDGET, name: "Income", kind: "income" },
				{ id: "living", budgetId: BUDGET, name: "Living", kind: "expense" },
				{ id: "housing", budgetId: BUDGET, name: "Housing", kind: "expense" },
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: "salary", groupId: "income", name: "Salary" },
				{ id: "everyday", groupId: "living", name: "Everyday" },
				{ id: "mortgage", groupId: "housing", name: "Mortgage & Housing" },
			])
			.run();
	});

	function plan(categoryId: string, amount: number, month: Month = MONTH) {
		planning.setPlanned(
			BUDGET,
			{
				target: { kind: "category", categoryId },
				month,
				amount,
				applyToFuture: true,
			},
			"owner",
		);
	}

	function planned(categoryId: string, month: Month): number | undefined {
		return planning
			.getMonth(BUDGET, month)
			.rows.find(
				({ target }) =>
					target.kind === "category" && target.categoryId === categoryId,
			)?.planned;
	}

	function addAccount(name: string, type: AccountType, openingBalance: number) {
		return accounts.create(
			BUDGET,
			{ name, type, openingBalance, openingDate: "2026-01-01" },
			"owner",
		).id;
	}

	function createPayDown(
		input: Omit<CreatePayDownGoalInput, "kind" | "name"> & { name?: string },
	): PayDownGoalDto {
		return payDown(
			goals.create(
				BUDGET,
				{ kind: "pay_down", name: "Debt Free", ...input },
				"owner",
				NOW,
			),
		);
	}

	function payDown(goal: GoalListResponse["goals"][number]): PayDownGoalDto {
		if (goal.kind !== "pay_down") throw new Error("Expected a Pay Down Goal");
		return goal;
	}

	const list = () => goals.list(BUDGET, { now: NOW });
	const load = (id: string) => payDown(goals.get(BUDGET, id, NOW));
	const totals = (month: Month = MONTH) =>
		planning.getMonth(BUDGET, month).totals;

	const status = (code: number) =>
		expect.objectContaining({ status: code }) as unknown as Error;

	describe("worked example: Home Mortgage tracked twice", () => {
		let mortgage: string;
		let goalId: string;

		beforeEach(() => {
			plan("salary", 1_000_000);
			plan("everyday", 450_000);
			plan("mortgage", 218_000);
			goals.create(
				BUDGET,
				{ name: "Emergency Fund", targetAmount: 1e6, monthlyPlanned: 50_000 },
				"owner",
				NOW,
			);
			mortgage = addAccount("Home Mortgage", "other_liability", -28_450_000);
			goalId = createPayDown({
				name: "Mortgage Freedom",
				monthlyPlanned: 218_000,
				liabilities: [
					{
						accountId: mortgage,
						expenseCategoryId: "mortgage",
						aprBasisPoints: 625,
						minimumPayment: 218_000,
						monthlyEscrowFees: 42_000,
					},
				],
			}).id;
		});

		it("flags the liability and counts it twice until resolved", () => {
			expect(load(goalId)).toMatchObject({
				hasDoubleCountConflict: true,
				projection: {
					combinedDebtBalance: 28_450_000,
					combinedMinimumPayment: 218_000,
					payoffMonth: "2056-01",
					totalInterest: 34_045_753,
				},
			});
			expect(list().doubleCountConflicts).toEqual([
				{
					goalId,
					goalName: "Mortgage Freedom",
					accountId: mortgage,
					accountName: "Home Mortgage",
					month: MONTH,
					categories: [
						{
							categoryId: "mortgage",
							categoryName: "Mortgage & Housing",
							planned: 218_000,
						},
					],
				},
			]);
			expect(totals()).toMatchObject({
				plannedExpenses: 668_000,
				plannedGoals: 268_000,
				leftToBudget: 64_000,
			});
		});

		it("Use Pay Down Goal zeroes the Category from this month onward", () => {
			plan("mortgage", 220_000, "2026-04");
			plan("mortgage", 218_000);
			plan("mortgage", 230_000, "2027-01");

			const result = goals.resolveDoubleCount(
				BUDGET,
				goalId,
				mortgage,
				{ resolution: "use_pay_down_goal" },
				"editor",
				NOW,
			);

			expect(result.doubleCountConflicts).toEqual([]);
			expect(load(goalId)).toMatchObject({
				monthlyPlanned: 218_000,
				hasDoubleCountConflict: false,
				liabilities: [{ trackingPath: "pay_down_goal" }],
			});
			expect(totals()).toMatchObject({
				plannedExpenses: 450_000,
				plannedGoals: 268_000,
				leftToBudget: 282_000,
			});
			expect(planned("mortgage", "2026-04")).toBe(220_000);
			expect(planned("mortgage", "2026-06")).toBe(0);
			expect(planned("mortgage", "2027-02")).toBe(0);
		});

		it("Keep Expense Category takes the liability out of Planned Goals", () => {
			const result = goals.resolveDoubleCount(
				BUDGET,
				goalId,
				mortgage,
				{ resolution: "keep_expense_category" },
				"owner",
				NOW,
			);

			expect(result.doubleCountConflicts).toEqual([]);
			expect(load(goalId)).toMatchObject({
				monthlyPlanned: 0,
				liabilities: [
					{ trackingPath: "expense_category", expenseCategoryId: "mortgage" },
				],
				projection: { combinedDebtBalance: 0, combinedMinimumPayment: 0 },
			});
			expect(totals()).toMatchObject({
				plannedExpenses: 668_000,
				plannedGoals: 50_000,
				leftToBudget: 282_000,
			});
			expect(planned("mortgage", "2026-06")).toBe(218_000);
		});

		it("refuses to resolve a conflict someone already resolved", () => {
			const resolve = (
				resolution: "use_pay_down_goal" | "keep_expense_category",
			) =>
				goals.resolveDoubleCount(
					BUDGET,
					goalId,
					mortgage,
					{ resolution },
					"owner",
					NOW,
				);
			resolve("keep_expense_category");
			expect(() => resolve("use_pay_down_goal")).toThrowError(status(409));
			expect(planned("mortgage", MONTH)).toBe(218_000);
		});

		it("switches cleanly between all three tracking paths", () => {
			const track = (
				trackingPath: "pay_down_goal" | "expense_category" | "unplanned",
			) =>
				goals.setLiabilityTracking(
					BUDGET,
					goalId,
					mortgage,
					{ trackingPath },
					"owner",
					NOW,
				);

			// Unplanned leaves the Category's own Planned alone.
			expect(track("unplanned").doubleCountConflicts).toEqual([]);
			expect(load(goalId).monthlyPlanned).toBe(0);
			expect(planned("mortgage", MONTH)).toBe(218_000);

			expect(track("expense_category").doubleCountConflicts).toEqual([]);
			expect(load(goalId).monthlyPlanned).toBe(0);
			expect(planned("mortgage", MONTH)).toBe(218_000);

			// Back on the Goal: its minimum is planned again, and only there.
			expect(track("pay_down_goal").doubleCountConflicts).toEqual([]);
			expect(load(goalId).monthlyPlanned).toBe(218_000);
			expect(planned("mortgage", MONTH)).toBe(0);
			expect(totals().leftToBudget).toBe(282_000);
		});

		it("stops flagging the liability once the Goal is completed", () => {
			goals.update(BUDGET, goalId, { isCompleted: true }, "owner", NOW);
			expect(list().doubleCountConflicts).toEqual([]);
			expect(() =>
				goals.setLiabilityTracking(
					BUDGET,
					goalId,
					mortgage,
					{ trackingPath: "unplanned" },
					"owner",
					NOW,
				),
			).toThrowError(status(422));
		});

		it("flags only Planned amounts that count in Left to Budget", () => {
			// By Group: the group's own Planned replaces its Categories'.
			new ForecastSettingsService(db).setBudgetingScope(
				BUDGET,
				{ groupId: "housing", scope: "by_group" },
				"owner",
			);
			expect(totals().plannedExpenses).toBe(450_000);
			expect(list().doubleCountConflicts).toEqual([]);
		});

		it("still guards the liability after its Category is reassigned to another", () => {
			new CategoryService(db).deleteCategory(BUDGET, "mortgage", "everyday");

			expect(load(goalId).liabilities).toMatchObject([
				{ accountId: mortgage, expenseCategoryId: "everyday" },
			]);
			expect(list().doubleCountConflicts).toMatchObject([
				{
					accountId: mortgage,
					categories: [{ categoryId: "everyday", planned: 450_000 }],
				},
			]);
		});

		it("clears the link's Category when it is reassigned to an income Category", () => {
			new CategoryService(db).deleteCategory(BUDGET, "mortgage", "salary");

			expect(load(goalId).liabilities).toMatchObject([
				{ accountId: mortgage, expenseCategoryId: null },
			]);
		});

		it("keeps the link, without its Category, when the Category is deleted", () => {
			new CategoryService(db).deleteCategory(BUDGET, "mortgage");
			expect(load(goalId)).toMatchObject({
				hasDoubleCountConflict: false,
				liabilities: [{ accountId: mortgage, expenseCategoryId: null }],
			});
		});
	});

	describe("detection through categorized payment transfers", () => {
		let checking: string;
		let loan: string;
		let goalId: string;

		beforeEach(() => {
			checking = addAccount("Checking", "checking", 1_000_000);
			loan = addAccount("Car Loan", "other_liability", -900_000);
			plan("everyday", 30_000);
			goalId = createPayDown({
				liabilities: [{ accountId: loan, minimumPayment: 30_000 }],
			}).id;
		});

		const flagged = () =>
			list().doubleCountConflicts.flatMap(({ categories }) =>
				categories.map(({ categoryId }) => categoryId),
			);

		it("flags the Category of a recent payment, and zeroes it", () => {
			expect(flagged()).toEqual([]);
			ledger.create(
				BUDGET,
				{
					accountId: checking,
					transferAccountId: loan,
					date: "2026-04-10",
					amount: -30_000,
					categoryId: "everyday",
				},
				"owner",
			);
			expect(flagged()).toEqual(["everyday"]);

			goals.resolveDoubleCount(
				BUDGET,
				goalId,
				loan,
				{ resolution: "use_pay_down_goal" },
				"owner",
				NOW,
			);
			expect(planned("everyday", MONTH)).toBe(0);
			expect(flagged()).toEqual([]);
		});

		it("flags the Category of a split payment line, and links it on Keep Expense Category", () => {
			ledger.create(
				BUDGET,
				{
					accountId: checking,
					date: "2026-05-02",
					amount: -50_000,
					splits: [
						{
							amount: -30_000,
							categoryId: "everyday",
							transferAccountId: loan,
						},
						{ amount: -20_000, categoryId: "mortgage" },
					],
				},
				"owner",
			);
			plan("mortgage", 20_000);
			expect(flagged()).toEqual(["everyday"]);

			goals.resolveDoubleCount(
				BUDGET,
				goalId,
				loan,
				{ resolution: "keep_expense_category" },
				"owner",
				NOW,
			);
			expect(load(goalId).liabilities).toMatchObject([
				{ trackingPath: "expense_category", expenseCategoryId: "everyday" },
			]);
		});

		it("ignores uncategorized payments, money taken out of the loan, and old payments", () => {
			for (const [date, amount, categoryId] of [
				["2026-05-02", -30_000, null],
				["2026-05-03", 10_000, "everyday"],
				["2026-01-31", -30_000, "everyday"],
			] as const) {
				ledger.create(
					BUDGET,
					{
						accountId: checking,
						transferAccountId: loan,
						date,
						amount,
						categoryId,
					},
					"owner",
				);
			}
			expect(flagged()).toEqual([]);
		});
	});

	describe("minimum payments", () => {
		let card: string;
		let loan: string;

		beforeEach(() => {
			card = addAccount("Sapphire", "credit_card", -400_000);
			loan = addAccount("Student Loan", "other_liability", -1_000_000);
		});

		const twoDebts = () => [
			{ accountId: card, aprBasisPoints: 2199, minimumPayment: 12_000 },
			{ accountId: loan, aprBasisPoints: 600, minimumPayment: 20_000 },
		];

		it("plans the combined minimum by default and refuses less with 422", () => {
			const goal = createPayDown({ liabilities: twoDebts() });
			expect(goal.monthlyPlanned).toBe(32_000);

			expect(() =>
				createPayDown({ monthlyPlanned: 31_999, liabilities: twoDebts() }),
			).toThrowError(status(422));
			expect(() =>
				goals.update(BUDGET, goal.id, { monthlyPlanned: 31_999 }, "owner", NOW),
			).toThrowError(status(422));
			expect(list().goals).toHaveLength(1);

			expect(
				payDown(
					goals.update(
						BUDGET,
						goal.id,
						{ monthlyPlanned: 50_000 },
						"editor",
						NOW,
					),
				).projection,
			).toMatchObject({ payoffMonths: 32, totalInterest: 163_923 });
			expect(totals().plannedGoals).toBe(50_000);
		});

		it("checks new terms against Monthly Planned, but lets the Goal be renamed", () => {
			const goal = createPayDown({ liabilities: twoDebts() });
			const [first, second] = twoDebts();
			const raised = [{ ...first, minimumPayment: 15_000 }, second];
			expect(() =>
				goals.update(BUDGET, goal.id, { liabilities: raised }, "owner", NOW),
			).toThrowError(status(422));
			expect(load(goal.id).projection.combinedMinimumPayment).toBe(32_000);

			goals.update(
				BUDGET,
				goal.id,
				{ liabilities: raised, monthlyPlanned: 35_000 },
				"owner",
				NOW,
			);
			expect(load(goal.id).projection.combinedMinimumPayment).toBe(35_000);
			goals.update(BUDGET, goal.id, { name: "Freedom" }, "owner", NOW);
			expect(load(goal.id).name).toBe("Freedom");
		});

		it("lets an archived Goal sit below its minimums until it is active again", () => {
			const goal = createPayDown({ liabilities: twoDebts() });
			goals.update(BUDGET, goal.id, { isArchived: true }, "owner", NOW);
			goals.update(BUDGET, goal.id, { monthlyPlanned: 0 }, "owner", NOW);
			expect(() =>
				goals.update(BUDGET, goal.id, { isArchived: false }, "owner", NOW),
			).toThrowError(status(422));
		});

		it("moves only one liability's minimum when the Goal keeps others", () => {
			const goal = createPayDown({
				monthlyPlanned: 50_000,
				liabilities: twoDebts(),
			});
			const track = (trackingPath: "unplanned" | "pay_down_goal") =>
				goals.setLiabilityTracking(
					BUDGET,
					goal.id,
					card,
					{ trackingPath },
					"owner",
					NOW,
				);
			track("unplanned");
			expect(load(goal.id)).toMatchObject({
				monthlyPlanned: 38_000,
				projection: {
					combinedMinimumPayment: 20_000,
					combinedDebtBalance: 1_000_000,
				},
			});
			track("pay_down_goal");
			expect(load(goal.id).monthlyPlanned).toBe(50_000);
		});

		it("refuses a monthly payment while no liability is tracked by the Goal", () => {
			const goal = createPayDown({ liabilities: [twoDebts()[0]] });
			goals.setLiabilityTracking(
				BUDGET,
				goal.id,
				card,
				{ trackingPath: "unplanned" },
				"owner",
				NOW,
			);
			expect(() =>
				goals.update(BUDGET, goal.id, { monthlyPlanned: 12_000 }, "owner", NOW),
			).toThrowError(status(422));
		});

		it("refuses to track a liability in two active Goals at once", () => {
			const first = createPayDown({ liabilities: [twoDebts()[0]] });
			expect(() =>
				createPayDown({ liabilities: [twoDebts()[0]] }),
			).toThrowError(status(422));

			goals.update(BUDGET, first.id, { isArchived: true }, "owner", NOW);
			createPayDown({ liabilities: [twoDebts()[0]] });
			expect(() =>
				goals.update(BUDGET, first.id, { isArchived: false }, "owner", NOW),
			).toThrowError(status(422));
		});

		it("takes terms from a Loan Account profile over the Goal's own", () => {
			goals = new GoalService(
				db,
				undefined,
				() =>
					new Map([
						[
							loan,
							{
								aprBasisPoints: 450,
								minimumPayment: 25_000,
								monthlyEscrowFees: 0,
							},
						],
					]),
			);
			const goal = createPayDown({ liabilities: twoDebts() });
			expect(goal.monthlyPlanned).toBe(37_000);
			expect(goal.liabilities).toMatchObject([
				{ accountId: card, hasLoanProfile: false, aprBasisPoints: 2199 },
				{ accountId: loan, hasLoanProfile: true, aprBasisPoints: 450 },
			]);
		});
	});

	it("resolves a conflict even after the loan's minimum rose above the plan", () => {
		const loan = addAccount("Home Mortgage", "other_liability", -28_450_000);
		plan("mortgage", 218_000);
		let minimumPayment = 218_000;
		goals = new GoalService(
			db,
			undefined,
			() =>
				new Map([
					[loan, { aprBasisPoints: 625, minimumPayment, monthlyEscrowFees: 0 }],
				]),
		);
		const { id } = createPayDown({
			liabilities: [{ accountId: loan, expenseCategoryId: "mortgage" }],
		});
		minimumPayment = 230_000;
		const { doubleCountConflicts } = goals.resolveDoubleCount(
			BUDGET,
			id,
			loan,
			{ resolution: "use_pay_down_goal" },
			"owner",
			NOW,
		);
		expect(doubleCountConflicts).toEqual([]);
		expect(load(id).monthlyPlanned).toBe(218_000);
	});

	it("keeps Save Up Goals out of liability tracking", () => {
		const loan = addAccount("Student Loan", "other_liability", -1_000_000);
		const { id } = goals.create(
			BUDGET,
			{ name: "Emergency Fund", targetAmount: 100_000 },
			"owner",
			NOW,
		);
		expect(() =>
			goals.setLiabilityTracking(
				BUDGET,
				id,
				loan,
				{ trackingPath: "pay_down_goal" },
				"owner",
				NOW,
			),
		).toThrowError(status(422));
	});

	describe("liability accounts", () => {
		it("offers and accepts only open cards, other liabilities and loans", () => {
			const checking = addAccount("Checking", "checking", 5_000);
			const card = addAccount("Sapphire", "credit_card", -400_000);
			const loan = addAccount("Student Loan", "other_liability", -1_000_000);
			const closed = addAccount("Old Card", "credit_card", 0);
			accounts.update(BUDGET, closed, { closed: true }, "owner");

			expect(list().liabilityAccounts).toMatchObject([
				{ accountId: card, debtBalance: 400_000, loanTerms: null },
				{ accountId: loan, debtBalance: 1_000_000, loanTerms: null },
			]);
			for (const accountId of [checking, closed]) {
				expect(() =>
					createPayDown({ liabilities: [{ accountId }] }),
				).toThrowError(status(422));
			}
			expect(() =>
				createPayDown({ liabilities: [{ accountId: "elsewhere" }] }),
			).toThrowError(status(404));
		});

		it("stops counting an account that closes, and keeps showing it", () => {
			const card = addAccount("Sapphire", "credit_card", 0);
			const loan = addAccount("Student Loan", "other_liability", -1_000_000);
			const goal = createPayDown({
				liabilities: [
					{ accountId: card, minimumPayment: 5_000 },
					{ accountId: loan, minimumPayment: 20_000 },
				],
			});
			accounts.update(BUDGET, card, { closed: true }, "owner");
			const after = load(goal.id);
			expect(after.projection.combinedMinimumPayment).toBe(20_000);
			expect(after.liabilities.map((l) => l.ineligibleReason)).toEqual([
				"Closed accounts can't be paid down",
				null,
			]);
		});

		it("plans nothing once the only linked account is closed", () => {
			plan("salary", 100_000);
			const card = addAccount("Sapphire", "credit_card", 0);
			const goal = createPayDown({
				monthlyPlanned: 20_000,
				liabilities: [{ accountId: card }],
			});
			expect(totals()).toMatchObject({
				plannedGoals: 20_000,
				leftToBudget: 80_000,
			});

			accounts.update(BUDGET, card, { closed: true }, "owner");

			expect(list().totalPlannedGoals).toBe(0);
			expect(load(goal.id).monthlyPlanned).toBe(0);
			expect(totals()).toMatchObject({
				plannedGoals: 0,
				leftToBudget: 100_000,
			});
		});

		it.each([
			["account type", { type: "checking" }],
			["on-budget status", { onBudget: false }],
		] as const)(
			"plans nothing once a change of %s stops the only linked account counting",
			(_, change) => {
				const card = addAccount("Sapphire", "credit_card", 0);
				const goal = createPayDown({
					monthlyPlanned: 20_000,
					liabilities: [{ accountId: card }],
				});

				accounts.update(BUDGET, card, change, "owner");

				expect(list().totalPlannedGoals).toBe(0);
				expect(load(goal.id).monthlyPlanned).toBe(0);
				expect(totals().plannedGoals).toBe(0);
			},
		);

		it("keeps what a Goal plans while it still tracks a liability, and what a Save Up Goal plans", () => {
			const card = addAccount("Sapphire", "credit_card", 0);
			const loan = addAccount("Student Loan", "other_liability", -1_000_000);
			const goal = createPayDown({
				monthlyPlanned: 30_000,
				liabilities: [{ accountId: card }, { accountId: loan }],
			});
			goals.create(
				BUDGET,
				{ name: "Emergency Fund", targetAmount: 1e6, monthlyPlanned: 50_000 },
				"owner",
				NOW,
			);

			accounts.update(BUDGET, card, { closed: true }, "owner");

			expect(load(goal.id).monthlyPlanned).toBe(30_000);
			expect(list().totalPlannedGoals).toBe(80_000);
			expect(totals().plannedGoals).toBe(80_000);
		});

		it("starts from nothing when a Goal left with a closed account tracks another", () => {
			const card = addAccount("Sapphire", "credit_card", 0);
			const loan = addAccount("Student Loan", "other_liability", -1_000_000);
			const goal = createPayDown({
				liabilities: [
					{ accountId: card },
					{ accountId: loan, minimumPayment: 5_000 },
				],
			});
			const track = (trackingPath: "pay_down_goal" | "unplanned") =>
				goals.setLiabilityTracking(
					BUDGET,
					goal.id,
					loan,
					{ trackingPath },
					"owner",
					NOW,
				);
			track("unplanned");
			goals.update(BUDGET, goal.id, { monthlyPlanned: 20_000 }, "owner", NOW);
			accounts.update(BUDGET, card, { closed: true }, "owner");

			track("pay_down_goal");

			expect(load(goal.id).monthlyPlanned).toBe(5_000);
		});

		it("refuses income Categories and escrow above the minimum", () => {
			const loan = addAccount("Student Loan", "other_liability", -1_000_000);
			for (const terms of [
				{ expenseCategoryId: "salary" },
				{ minimumPayment: 10_000, monthlyEscrowFees: 10_001 },
			]) {
				expect(() =>
					createPayDown({ liabilities: [{ accountId: loan, ...terms }] }),
				).toThrowError(status(422));
			}
		});
	});

	it("422s in Zero-Based Mode and 403s for a Viewer", () => {
		const loan = addAccount("Student Loan", "other_liability", -1_000_000);
		const goal = createPayDown({ liabilities: [{ accountId: loan }] });
		const writes = (budgetId: string, role: "owner" | "viewer") => [
			() =>
				goals.create(
					budgetId,
					{
						kind: "pay_down",
						name: "Denied",
						liabilities: [{ accountId: loan }],
					},
					role,
				),
			() => goals.update(budgetId, goal.id, { monthlyPlanned: 1 }, role),
			() =>
				goals.setLiabilityTracking(
					budgetId,
					goal.id,
					loan,
					{ trackingPath: "unplanned" },
					role,
				),
			() =>
				goals.resolveDoubleCount(
					budgetId,
					goal.id,
					loan,
					{ resolution: "use_pay_down_goal" },
					role,
				),
		];
		for (const write of writes("zb", "owner")) {
			expect(write).toThrowError(status(422));
		}
		for (const write of writes(BUDGET, "viewer")) {
			expect(write).toThrowError(status(403));
		}
	});
});
