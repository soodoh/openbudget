import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import {
	type BudgetMode,
	LOAN_ACCOUNT_TYPES,
	type LoanAccountType,
} from "@/lib/contracts/common";
import { reportFiltersInput } from "@/lib/contracts/report-filters";
import { monthsReportPeriod } from "@/lib/contracts/report-period";
import { AccountService } from "@/lib/services/account-service";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { GoalService } from "@/lib/services/goal-service";
import { ReportService } from "@/lib/services/report-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

const NOW = new Date("2026-05-15T12:00:00Z");
const MONTH = "2026-05";

const MORTGAGE_TERMS = {
	aprBasisPoints: 600,
	minimumPayment: 40_000,
	monthlyEscrowFees: 5_000,
	paymentDueDay: 17,
};
const ZERO_TERMS = {
	aprBasisPoints: 0,
	minimumPayment: 0,
	monthlyEscrowFees: 0,
	paymentDueDay: 1,
};

describe("Loan Accounts", () => {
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

	function openLoan(
		budgetId: string,
		type: LoanAccountType = "loan_mortgage",
		openingBalance = -900_000,
	) {
		return accounts.create(budgetId, {
			name: "Loan",
			type,
			openingBalance,
			openingDate: "2026-01-01",
			loanTerms: MORTGAGE_TERMS,
		});
	}

	/** Every stored profile's account, to show that none is orphaned. */
	const profiledAccounts = () =>
		db
			.select()
			.from(schema.loanAccountProfile)
			.all()
			.map(({ accountId }) => accountId);

	const refusal = (status: number, message: string) =>
		expect.objectContaining({
			status,
			message: expect.stringContaining(message),
		}) as unknown as Error;

	describe.each(["zero_based", "forecast"] as const)(
		"in a %s Budget",
		(mode) => {
			it.each(LOAN_ACCOUNT_TYPES)(
				"creates and edits a %s off budget with its terms",
				(type) => {
					const budgetId = createBudget(mode);

					const loan = openLoan(budgetId, type);

					expect(loan).toMatchObject({
						type,
						onBudget: false,
						workingBalance: -900_000,
						loanTerms: MORTGAGE_TERMS,
					});
					accounts.update(budgetId, loan.id, {
						name: "Renamed",
						loanTerms: { aprBasisPoints: 725, paymentDueDay: 31 },
					});
					expect(accounts.getById(budgetId, loan.id)).toMatchObject({
						name: "Renamed",
						loanTerms: {
							...MORTGAGE_TERMS,
							aprBasisPoints: 725,
							paymentDueDay: 31,
						},
					});
				},
			);

			it("keeps a payment from a Budget Account a categorized outflow", () => {
				const budgetId = createBudget(mode);
				const checking = accounts.create(budgetId, {
					name: "Checking",
					type: "checking",
					openingBalance: 500_000,
					openingDate: "2026-05-01",
				}).id;
				const loan = openLoan(budgetId).id;
				const categories = new CategoryService(db);
				const group = categories.createGroup(budgetId, { name: "Debt" });
				const payment = categories.createCategory(budgetId, group.id, {
					name: "Mortgage payment",
				}).id;

				const transaction = new TransactionService(db).create(budgetId, {
					accountId: checking,
					transferAccountId: loan,
					date: "2026-05-10",
					amount: -40_000,
					categoryId: payment,
				});

				expect(transaction).toMatchObject({ categoryId: payment });
				expect(accounts.getById(budgetId, loan).workingBalance).toBe(-860_000);
				if (mode === "zero_based") {
					const paid = new BudgetGridService(db)
						.getGridData(budgetId, MONTH)
						.groups.flatMap((row) => row.categories)
						.find(({ id }) => id === payment);
					expect(paid?.activity).toBe(-40_000);
				} else {
					const { totals } = new ForecastPlanningService(db).getMonth(
						budgetId,
						MONTH,
					);
					expect(totals.actualExpenses).toBe(40_000);
				}
			});
		},
	);

	it("gives a loan created without terms zero terms", () => {
		const budgetId = createBudget("forecast");

		const loan = accounts.create(budgetId, {
			name: "Medical bill",
			type: "loan_medical",
		});

		expect(loan.loanTerms).toEqual(ZERO_TERMS);
	});

	it("fills in the terms left out on creation", () => {
		const budgetId = createBudget("forecast");

		const loan = accounts.create(budgetId, {
			name: "Car",
			type: "loan_auto",
			loanTerms: { aprBasisPoints: 499, minimumPayment: 30_000 },
		});

		expect(loan.loanTerms).toEqual({
			...ZERO_TERMS,
			aprBasisPoints: 499,
			minimumPayment: 30_000,
		});
	});

	it("refuses an on-budget Loan Account on creation and edit", () => {
		const budgetId = createBudget("zero_based");
		const loan = openLoan(budgetId);

		expect(() =>
			accounts.create(budgetId, {
				name: "Loan",
				type: "loan_auto",
				onBudget: true,
			}),
		).toThrow(refusal(422, "Loan Accounts must be off-budget"));
		expect(() =>
			accounts.update(budgetId, loan.id, { onBudget: true }),
		).toThrow(refusal(422, "Loan Accounts must be off-budget"));
	});

	it.each([
		"checking",
		"credit_card",
		"other_liability",
		"inv_brokerage",
	] as const)("refuses loan terms on a %s account", (type) => {
		const budgetId = createBudget("zero_based");
		const account = accounts.create(budgetId, { name: "Other", type });

		expect(account.loanTerms).toBeNull();
		expect(() =>
			accounts.create(budgetId, {
				name: "Other",
				type,
				loanTerms: MORTGAGE_TERMS,
			}),
		).toThrow(refusal(422, "Loan terms apply only to Loan Accounts"));
		expect(() =>
			accounts.update(budgetId, account.id, {
				loanTerms: { aprBasisPoints: 100 },
			}),
		).toThrow(refusal(422, "Loan terms apply only to Loan Accounts"));
		expect(profiledAccounts()).toEqual([]);
	});

	it.each([
		[{ aprBasisPoints: -1 }, 400, "APR must be nonnegative"],
		[{ aprBasisPoints: 10_001 }, 400, "APR cannot exceed 100%"],
		[{ minimumPayment: -1 }, 400, "Payments must be nonnegative"],
		[{ monthlyEscrowFees: -1 }, 400, "Payments must be nonnegative"],
		[{ paymentDueDay: 0 }, 400, "Payment due day must be from 1 to 31"],
		[{ paymentDueDay: 32 }, 400, "Payment due day must be from 1 to 31"],
		[{ paymentDueDay: 1.5 }, 400, "Payment due day must be from 1 to 31"],
		[{ monthlyEscrowFees: 40_001 }, 422, "they can't exceed it"],
		[{ minimumPayment: 4_999 }, 422, "they can't exceed it"],
	])("refuses the terms %j on creation and edit", (bad, status, message) => {
		const budgetId = createBudget("forecast");
		const loan = openLoan(budgetId);

		expect(() =>
			accounts.create(budgetId, {
				name: "Bad",
				type: "loan_personal",
				loanTerms: { ...MORTGAGE_TERMS, ...bad },
			}),
		).toThrow(refusal(status, message));
		expect(() =>
			accounts.update(budgetId, loan.id, { loanTerms: bad }),
		).toThrow(refusal(status, message));
		expect(accounts.list(budgetId)).toHaveLength(1);
		expect(accounts.getById(budgetId, loan.id).loanTerms).toEqual(
			MORTGAGE_TERMS,
		);
	});

	it("refuses a Viewer creating or editing a loan", () => {
		const budgetId = createBudget("forecast");
		const loan = openLoan(budgetId);

		expect(() =>
			accounts.create(budgetId, { name: "Mine", type: "loan_auto" }, "viewer"),
		).toThrow(refusal(403, "Forbidden"));
		expect(() =>
			accounts.update(
				budgetId,
				loan.id,
				{ loanTerms: { aprBasisPoints: 1 } },
				"viewer",
			),
		).toThrow(refusal(403, "Forbidden"));
	});

	describe("changing type", () => {
		it("switches between loan types with transactions, keeping the terms", () => {
			const budgetId = createBudget("forecast");
			const loan = openLoan(budgetId, "loan_personal");

			accounts.update(budgetId, loan.id, { type: "loan_student" });

			expect(accounts.getById(budgetId, loan.id)).toMatchObject({
				type: "loan_student",
				workingBalance: -900_000,
				loanTerms: MORTGAGE_TERMS,
			});
		});

		it.each([
			["loan_auto", "other_liability"],
			["other_liability", "loan_auto"],
		] as const)("refuses %s to %s once it has transactions", (from, to) => {
			const budgetId = createBudget("forecast");
			const { id } = accounts.create(budgetId, {
				name: "Debt",
				type: from,
				openingBalance: -100,
			});
			const before = profiledAccounts();

			expect(() => accounts.update(budgetId, id, { type: to })).toThrow(
				refusal(409, "with transaction history"),
			);
			expect(profiledAccounts()).toEqual(before);
		});

		it("adds a profile when an empty account becomes a loan and removes it when it stops being one", () => {
			const budgetId = createBudget("zero_based");
			const { id } = accounts.create(budgetId, {
				name: "Debt",
				type: "credit_card",
			});

			expect(
				accounts.update(budgetId, id, { type: "loan_other_debt" }),
			).toMatchObject({
				onBudget: false,
				linkedCategoryId: null,
				loanTerms: ZERO_TERMS,
			});
			expect(profiledAccounts()).toEqual([id]);

			expect(
				accounts.update(budgetId, id, { type: "other_liability" }).loanTerms,
			).toBeNull();
			expect(profiledAccounts()).toEqual([]);

			expect(
				accounts.update(budgetId, id, {
					type: "loan_auto",
					loanTerms: { aprBasisPoints: 499 },
				}).loanTerms,
			).toEqual({ ...ZERO_TERMS, aprBasisPoints: 499 });
		});

		it("deletes the profile with its account", () => {
			const budgetId = createBudget("forecast");
			const { id } = accounts.create(budgetId, {
				name: "Debt",
				type: "loan_auto",
			});

			accounts.delete(budgetId, id);

			expect(profiledAccounts()).toEqual([]);
		});
	});

	it("counts a loan as a liability in Net Worth, in its own family", async () => {
		const budgetId = createBudget("forecast");
		accounts.create(budgetId, {
			name: "Checking",
			type: "checking",
			openingBalance: 1_000_000,
			openingDate: "2026-01-01",
		});
		openLoan(budgetId);

		const report = await new ReportService(
			db,
			undefined,
			undefined,
			() => NOW,
		).getNetWorth(
			budgetId,
			monthsReportPeriod("2026-04", MONTH),
			reportFiltersInput.parse({}),
		);

		expect(report.points.at(-1)).toMatchObject({
			assets: 1_000_000,
			liabilities: 900_000,
			netWorth: 100_000,
			families: [
				{ family: "cash", assets: 1_000_000, liabilities: 0 },
				{ family: "loans", assets: 0, liabilities: 900_000 },
			],
		});
	});

	it("never affects Ready to Assign", () => {
		const budgetId = createBudget("zero_based");
		accounts.create(budgetId, {
			name: "Checking",
			type: "checking",
			openingBalance: 500_000,
			openingDate: "2026-05-01",
		});
		const readyToAssign = () =>
			new BudgetGridService(db).getGridData(budgetId, MONTH).readyToAssign;
		expect(readyToAssign()).toBe(500_000);

		openLoan(budgetId);

		expect(readyToAssign()).toBe(500_000);
	});

	it("never affects Left to Budget", () => {
		const budgetId = createBudget("forecast");
		const leftToBudget = () =>
			new ForecastPlanningService(db).getMonth(budgetId, MONTH).totals
				.leftToBudget;
		const before = leftToBudget();

		openLoan(budgetId);

		expect(leftToBudget()).toBe(before);
	});

	it("worked example: a Goal projects with the loan's terms over its link's, before and after Fresh Start", () => {
		const budgetId = createBudget("forecast");
		const loan = openLoan(budgetId).id;
		const goals = new GoalService(db);
		const goal = goals.create(
			budgetId,
			{
				kind: "pay_down",
				name: "Pay off the house",
				monthlyPlanned: 45_000,
				liabilities: [
					{ accountId: loan, aprBasisPoints: 500, minimumPayment: 30_000 },
				],
			},
			"owner",
			NOW,
		);
		const expectLoanTerms = (id: string) => {
			const [found] = goals.list(id, { now: NOW }).goals;
			expect(found).toMatchObject({
				liabilities: [
					{
						hasLoanProfile: true,
						aprBasisPoints: 600,
						minimumPayment: 40_000,
						monthlyEscrowFees: 5_000,
					},
				],
				projection: { combinedMinimumPayment: 40_000 },
			});
			return found;
		};

		const before = expectLoanTerms(budgetId);
		expect(() =>
			goals.update(budgetId, goal.id, { monthlyPlanned: 35_000 }, "owner", NOW),
		).toThrow(refusal(422, "combined minimum payments"));

		const next = budgets.freshStart("owner", budgetId, {
			name: "Next year",
			month: MONTH,
		}).id;
		const [copy] = accounts.list(next);
		expect(copy).toMatchObject({
			type: "loan_mortgage",
			workingBalance: -900_000,
			loanTerms: MORTGAGE_TERMS,
		});
		expect(copy.id).not.toBe(loan);
		expect(expectLoanTerms(next).projection).toEqual(before.projection);
	});

	it.each([
		["zero_based", "zero_based"],
		["zero_based", "forecast"],
		["forecast", "zero_based"],
		["forecast", "forecast"],
	] as const)(
		"Fresh Start from %s to %s copies open loans with their balance and terms",
		(from, to) => {
			const budgetId = createBudget(from);
			const loan = openLoan(budgetId);
			const checking = accounts.create(budgetId, {
				name: "Checking",
				type: "checking",
			}).id;
			const categories = new CategoryService(db);
			const group = categories.createGroup(budgetId, { name: "Debt" });
			const { id: categoryId } = categories.createCategory(budgetId, group.id, {
				name: "Payment",
			});
			new TransactionService(db).create(budgetId, {
				accountId: checking,
				transferAccountId: loan.id,
				date: "2026-02-01",
				amount: -100_000,
				categoryId,
			});
			const closed = accounts.create(budgetId, {
				name: "Paid off",
				type: "loan_auto",
			}).id;
			accounts.update(budgetId, closed, { closed: true });

			const next = budgets.freshStart("owner", budgetId, {
				name: "Next year",
				month: "2027-01",
				mode: to,
			}).id;

			const carried = accounts
				.list(next)
				.filter((row) => row.loanTerms !== null);
			expect(carried).toMatchObject([
				{
					name: "Loan",
					type: "loan_mortgage",
					onBudget: false,
					workingBalance: -800_000,
					loanTerms: MORTGAGE_TERMS,
				},
			]);
		},
	);
});
