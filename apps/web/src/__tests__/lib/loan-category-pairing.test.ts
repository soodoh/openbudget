import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { handleApiV1Request } from "@/lib/api-v1/dispatch";
import { API_V1_ENDPOINTS } from "@/lib/api-v1/registry";
import type { BudgetMode } from "@/lib/contracts/common";
import type { CreateAccountInput } from "@/lib/contracts/ledger";
import type { UpsertTargetInput } from "@/lib/contracts/planning";
import { AccountService } from "@/lib/services/account-service";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { PersonalAccessTokenService } from "@/lib/services/personal-access-token-service";
import { TargetService } from "@/lib/services/target-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { testConfig } from "../test-config";
import { createTestDb, rowCounts } from "../test-utils";

// The `/api/v1` account reads refresh FX rates, which reads the instance config.
vi.mock("@/server/config", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/server/config")>()),
	getConfig: () => testConfig(),
}));

const CAR_TERMS = {
	aprBasisPoints: 600,
	minimumPayment: 40_000,
	monthlyEscrowFees: 0,
	paymentDueDay: 15,
};

const monthly = (amount: number, dayOfMonth: number | null = null) =>
	({
		cadence: "monthly",
		rolloverBehavior: "set_aside",
		amount,
		dayOfMonth,
	}) as const;
const YEARLY: UpsertTargetInput = {
	cadence: "yearly",
	rolloverBehavior: "set_aside",
	amount: 90_000,
	targetDate: "2030-06-01",
};

describe("pairing a Loan Account with a Category", () => {
	let db: ReturnType<typeof createTestDb>;
	let accounts: AccountService;
	let budgets: BudgetService;
	let categories: CategoryService;
	let targets: TargetService;
	let budgetId: string;
	let groupId: string;
	let carPayment: string;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		accounts = new AccountService(db);
		budgets = new BudgetService(db);
		categories = new CategoryService(db);
		targets = new TargetService(db);
		budgetId = createBudget("zero_based");
		groupId = categories.createGroup(budgetId, { name: "Debt" }).id;
		carPayment = createCategory("Car Payment");
	});

	const createBudget = (mode: BudgetMode) =>
		budgets.create("owner", { name: "Household", mode }).id;
	const createCategory = (name: string) =>
		categories.createCategory(budgetId, groupId, { name }).id;
	const createLoan = (input: Partial<CreateAccountInput> = {}) =>
		accounts.create(budgetId, {
			name: "Car Loan",
			type: "loan_auto",
			openingBalance: -1_200_000,
			openingDate: "2026-01-01",
			loanTerms: CAR_TERMS,
			...input,
		}).id;
	const pairedCategoryOf = (accountId: string) =>
		accounts.getById(budgetId, accountId).pairedCategoryId;
	const saveTarget = (categoryId: string, input: UpsertTargetInput) =>
		targets.upsert(budgetId, categoryId, input, "owner");
	/** A Category's Target as cadence, behavior, amount and due day, or null. */
	const targetOf = (categoryId: string, inBudget = budgetId) => {
		const found = targets
			.list(inBudget)
			.find((target) => target.categoryId === categoryId);
		return found
			? [found.cadence, found.rolloverBehavior, found.amount, found.dayOfMonth]
			: null;
	};
	const setAside = (amount: number, day = 15) => [
		"monthly",
		"set_aside",
		amount,
		day,
	];
	const categoryNamed = (inBudget: string, name: string) =>
		categories
			.listCategories(inBudget)
			.find((category) => category.name === name)?.id ?? "";

	const refusal = (status: number, message: string) =>
		expect.objectContaining({
			status,
			message: expect.stringContaining(message),
		}) as unknown as Error;
	/** Asserts `attempt` is refused without writing a row. */
	const expectRefused = (attempt: () => unknown, expected: Error) => {
		const before = rowCounts(db);
		expect(attempt).toThrow(expected);
		expect(rowCounts(db)).toEqual(before);
	};

	it("worked example: keeps the Target in step with the loan, and carries both through Fresh Start", () => {
		const loan = createLoan();
		saveTarget(carPayment, monthly(45_000));

		accounts.update(budgetId, loan, { pairing: { categoryId: carPayment } });
		expect(pairedCategoryOf(loan)).toBe(carPayment);
		expect(targetOf(carPayment)).toEqual(setAside(45_000));

		accounts.update(budgetId, loan, { loanTerms: { minimumPayment: 50_000 } });
		expect(targetOf(carPayment)).toEqual(setAside(50_000));

		accounts.update(budgetId, loan, { loanTerms: { minimumPayment: 30_000 } });
		expect(targetOf(carPayment)).toEqual(setAside(50_000));

		expect(() => saveTarget(carPayment, monthly(25_000))).toThrow(
			refusal(422, '"Car Loan"'),
		);
		expect(targetOf(carPayment)).toEqual(setAside(50_000));

		const same = budgets.freshStart("owner", budgetId, {
			name: "Next year",
			month: "2027-01",
		}).id;
		const [copy] = accounts.list(same);
		const copiedCategory = categoryNamed(same, "Car Payment");
		expect(copy).toMatchObject({
			name: "Car Loan",
			pairedCategoryId: copiedCategory,
			loanTerms: { ...CAR_TERMS, minimumPayment: 30_000 },
		});
		expect(targetOf(copiedCategory, same)).toEqual(setAside(50_000));

		const forecast = budgets.freshStart("owner", budgetId, {
			name: "Forecast",
			month: "2027-01",
			mode: "forecast",
		}).id;
		expect(accounts.list(forecast)[0]).toMatchObject({
			pairedCategoryId: null,
			loanTerms: { ...CAR_TERMS, minimumPayment: 30_000 },
		});
		expect(categoryNamed(forecast, "Car Payment")).not.toBe("");
		expect(targets.list(forecast)).toEqual([]);
		expect(pairedCategoryOf(loan)).toBe(carPayment);
	});

	it("lowers the paired Category's Available and the debt by a categorized transfer", () => {
		const checking = accounts.create(budgetId, {
			name: "Checking",
			type: "checking",
			openingBalance: 500_000,
			openingDate: "2026-05-01",
		}).id;
		const loan = createLoan({ pairing: { categoryId: carPayment } });
		const available = () =>
			new BudgetGridService(db)
				.getGridData(budgetId, "2026-05")
				.groups.flatMap((group) => group.categories)
				.find(({ id }) => id === carPayment)?.available;
		const debt = () => accounts.getById(budgetId, loan).workingBalance;
		const before = { available: available() ?? 0, debt: debt() };

		new TransactionService(db).create(budgetId, {
			accountId: checking,
			transferAccountId: loan,
			date: "2026-05-15",
			amount: -50_000,
			categoryId: carPayment,
		});

		expect(available()).toBe(before.available - 50_000);
		expect(debt()).toBe(before.debt + 50_000);
	});

	describe("choosing a Category and amount", () => {
		it("sets aside the minimum payment by default, in a Category created for the loan", () => {
			const loan = createLoan({
				pairing: { newCategory: { groupId, name: " Auto loan " } },
			});

			const created = categoryNamed(budgetId, "Auto loan");
			expect(pairedCategoryOf(loan)).toBe(created);
			expect(targetOf(created)).toEqual(setAside(40_000));
		});

		it("saves a chosen amount, but not below the minimum or a higher monthly Target", () => {
			const loan = createLoan({
				pairing: { categoryId: carPayment, targetAmount: 60_000 },
			});
			expect(targetOf(carPayment)).toEqual(setAside(60_000));

			const other = createCategory("Other");
			saveTarget(other, monthly(70_000, 3));
			expectRefused(
				() =>
					accounts.update(budgetId, loan, {
						pairing: { categoryId: other, targetAmount: 39_999 },
					}),
				refusal(422, "minimum payment"),
			);
			accounts.update(budgetId, loan, {
				pairing: { categoryId: other, targetAmount: 50_000 },
			});
			expect(targetOf(other)).toEqual(setAside(70_000));
			// The Category it left keeps its Target as an ordinary one.
			expect(targetOf(carPayment)).toEqual(setAside(60_000));
			targets.delete(budgetId, carPayment, "owner");

			// Lowering it for the Category it already has is the user's choice.
			accounts.update(budgetId, loan, {
				pairing: { categoryId: other, targetAmount: 50_000 },
			});
			expect(targetOf(other)).toEqual(setAside(50_000));
		});

		it.each<[string, UpsertTargetInput]>([
			["yearly", YEARLY],
			[
				"weekly",
				{
					cadence: "weekly",
					rolloverBehavior: "set_aside",
					amount: 90_000,
					dayOfWeek: 1,
				},
			],
			["Legacy Dated", { type: "debt_payoff", amount: 90_000 }],
		])("replaces a %s Target with the minimum payment", (_cadence, input) => {
			saveTarget(carPayment, input);

			createLoan({ pairing: { categoryId: carPayment } });

			expect(targetOf(carPayment)).toEqual(setAside(40_000));
			expect(targets.list(budgetId)[0]).toMatchObject({
				targetDate: null,
				startMonth: null,
				legacyType: null,
			});
		});

		it("needs an amount for a loan without a minimum payment", () => {
			const loan = createLoan({ loanTerms: { paymentDueDay: 20 } });
			saveTarget(carPayment, monthly(45_000));

			for (const targetAmount of [undefined, 0])
				expectRefused(
					() =>
						accounts.update(budgetId, loan, {
							pairing: { categoryId: carPayment, targetAmount },
						}),
					refusal(422, "enter a Target amount"),
				);
			accounts.update(budgetId, loan, {
				pairing: { categoryId: carPayment, targetAmount: 50_000 },
			});

			expect(targetOf(carPayment)).toEqual(setAside(50_000, 20));
		});
	});

	describe("refusals", () => {
		it("pairs a Category with only one loan", () => {
			createLoan({ pairing: { categoryId: carPayment } });
			const conflict = refusal(409, 'already paired with the loan "Car Loan"');

			expectRefused(
				() => createLoan({ name: "Van", pairing: { categoryId: carPayment } }),
				conflict,
			);
			const van = createLoan({ name: "Van" });
			expectRefused(
				() =>
					accounts.update(budgetId, van, {
						pairing: { categoryId: carPayment },
					}),
				conflict,
			);
		});

		it("refuses income and Credit Card Payment Categories", () => {
			accounts.create(budgetId, { name: "Visa", type: "credit_card" });
			const visa = categoryNamed(budgetId, "Visa");
			// The app no longer adds income groups here, but older Budgets have them.
			db.insert(schema.categoryGroup)
				.values({ id: "income", budgetId, name: "Income", kind: "income" })
				.run();
			db.insert(schema.category)
				.values({ id: "salary", groupId: "income", name: "Salary" })
				.run();

			expectRefused(
				() => createLoan({ pairing: { categoryId: visa } }),
				refusal(422, "Credit Card Payment Category"),
			);
			expectRefused(
				() => createLoan({ pairing: { categoryId: "salary" } }),
				refusal(422, "Only an expense Category"),
			);
		});

		it("refuses Forecast Mode, a missing Category and another Budget's", () => {
			const elsewhere = createBudget("zero_based");
			const foreignGroup = categories.createGroup(elsewhere, { name: "Debt" });
			const foreign = categories.createCategory(elsewhere, foreignGroup.id, {
				name: "Car",
			}).id;
			for (const categoryId of ["nope", foreign])
				expectRefused(
					() => createLoan({ pairing: { categoryId } }),
					refusal(404, "Category not found"),
				);

			budgetId = createBudget("forecast");
			groupId = categories.createGroup(budgetId, { name: "Debt" }).id;
			const categoryId = createCategory("Car Payment");
			for (const pairing of [
				{ categoryId },
				{ newCategory: { groupId, name: "Car" } },
			])
				expectRefused(
					() => createLoan({ pairing }),
					refusal(422, "only available in Zero-Based Mode"),
				);
		});

		it("refuses an account that isn't an open loan", () => {
			expectRefused(
				() =>
					accounts.create(budgetId, {
						name: "Checking",
						type: "checking",
						pairing: { categoryId: carPayment },
					}),
				refusal(422, "Only a Loan Account"),
			);
			const loan = createLoan();
			expectRefused(
				() =>
					accounts.update(budgetId, loan, {
						closed: true,
						pairing: { categoryId: carPayment },
					}),
				refusal(422, "closed loan"),
			);
			expect(accounts.getById(budgetId, loan).closed).toBe(false);
		});

		it("saves none of a loan's edits when the pairing is refused", () => {
			createLoan({ pairing: { categoryId: carPayment } });
			const van = createLoan({ name: "Van" });
			const before = accounts.getById(budgetId, van);

			expectRefused(
				() =>
					accounts.update(budgetId, van, {
						name: "Truck",
						loanTerms: { minimumPayment: 90_000 },
						pairing: {
							newCategory: { groupId, name: "Truck payment" },
							targetAmount: 1,
						},
					}),
				refusal(422, "minimum payment"),
			);

			expect(accounts.getById(budgetId, van)).toEqual(before);
		});

		it("refuses a Viewer pairing or unpairing", () => {
			const loan = createLoan({ pairing: { categoryId: carPayment } });

			for (const pairing of [null, { categoryId: carPayment }])
				expect(() =>
					accounts.update(budgetId, loan, { pairing }, "viewer"),
				).toThrow(refusal(403, "Forbidden"));
			expect(pairedCategoryOf(loan)).toBe(carPayment);
		});
	});

	describe("the Target while paired", () => {
		beforeEach(() => {
			createLoan({ pairing: { categoryId: carPayment } });
		});

		it("can be raised, taking the loan's due day when none is given", () => {
			saveTarget(carPayment, monthly(55_000));
			expect(targetOf(carPayment)).toEqual(setAside(55_000));
			saveTarget(carPayment, { type: "monthly_funding", amount: 40_000 });
			expect(targetOf(carPayment)).toEqual(setAside(40_000));
		});

		it.each<[string, UpsertTargetInput]>([
			["below the minimum", monthly(39_999)],
			["with another cadence", YEARLY],
			["with a legacy type", { type: "debt_payoff", amount: 90_000 }],
			[
				"that refills instead of setting aside",
				{ ...monthly(50_000), rolloverBehavior: "refill_up_to" },
			],
			["due on another day", monthly(50_000, 3)],
		])("refuses one %s, naming the loan", (_case, input) => {
			expect(() => saveTarget(carPayment, input)).toThrow(
				refusal(422, '"Car Loan"'),
			);
			expect(targetOf(carPayment)).toEqual(setAside(40_000));
		});

		it("can't be deleted", () => {
			expect(() => targets.delete(budgetId, carPayment, "owner")).toThrow(
				refusal(422, '"Car Loan"'),
			);
			expect(targetOf(carPayment)).toEqual(setAside(40_000));
		});

		it("is held to the same rules by /api/v1", async () => {
			const { secret } = new PersonalAccessTokenService(db).create("owner", {
				name: "Token",
				capability: "read_write",
				scopeMode: "all_budgets",
				expiry: "never",
			});
			const [{ id }] = targets.list(budgetId);
			const patch = async (body: unknown) => {
				const response = await handleApiV1Request(
					db,
					API_V1_ENDPOINTS,
					new Request(
						`http://localhost/api/v1/budgets/${budgetId}/targets/${id}`,
						{
							method: "PATCH",
							headers: { authorization: `Bearer ${secret}` },
							body: JSON.stringify(body),
						},
					),
				);
				return { status: response.status, text: await response.text() };
			};

			for (const body of [
				{ amount: 25_000 },
				{ cadence: "yearly", target_date: "2030-06-01" },
			]) {
				const refused = await patch(body);
				expect(refused.status).toBe(422);
				expect(refused.text).toContain("Car Loan");
			}
			expect(targetOf(carPayment)).toEqual(setAside(40_000));
			expect((await patch({ amount: 42_000 })).status).toBe(200);
			expect(targetOf(carPayment)).toEqual(setAside(42_000));
		});
	});

	it("moves the Target's due day with the loan's", () => {
		const loan = createLoan({ pairing: { categoryId: carPayment } });

		accounts.update(budgetId, loan, { loanTerms: { paymentDueDay: 31 } });

		expect(targetOf(carPayment)).toEqual(setAside(40_000, 31));
	});

	describe("unpairing", () => {
		it.each([
			["unpairing", { pairing: null }],
			["closing", { closed: true }],
		])("leaves an ordinary Category and Target after %s", (_how, change) => {
			const loan = createLoan({ pairing: { categoryId: carPayment } });

			accounts.update(budgetId, loan, change);

			expect(pairedCategoryOf(loan)).toBeNull();
			expect(targetOf(carPayment)).toEqual(setAside(40_000));
			accounts.update(budgetId, loan, {
				closed: false,
				loanTerms: { minimumPayment: 80_000 },
			});
			expect(pairedCategoryOf(loan)).toBeNull();
			expect(targetOf(carPayment)).toEqual(setAside(40_000));
			targets.delete(budgetId, carPayment, "owner");
			expect(targetOf(carPayment)).toBeNull();
		});

		it("leaves them when the account stops being a loan, or is deleted", () => {
			const pairing = { categoryId: carPayment };
			const retyped = createLoan({ openingBalance: 0, pairing });
			accounts.update(budgetId, retyped, { type: "other_liability" });
			expect(pairedCategoryOf(retyped)).toBeNull();
			saveTarget(carPayment, monthly(10_000));

			const deleted = createLoan({ openingBalance: 0, pairing });
			accounts.delete(budgetId, deleted);

			expect(targetOf(carPayment)).toEqual(setAside(40_000));
			targets.delete(budgetId, carPayment, "owner");
			expect(targetOf(carPayment)).toBeNull();
		});
	});

	describe("deleting the paired Category", () => {
		let loan: string;
		beforeEach(() => {
			loan = createLoan({
				pairing: { categoryId: carPayment, targetAmount: 50_000 },
			});
		});

		it("unpairs the loan, on its own or with its Category Group", () => {
			categories.deleteCategory(budgetId, carPayment);
			expect(pairedCategoryOf(loan)).toBeNull();

			const categoryId = createCategory("Another");
			accounts.update(budgetId, loan, { pairing: { categoryId } });
			categories.deleteGroup(budgetId, groupId);
			expect(pairedCategoryOf(loan)).toBeNull();
		});

		it.each<[string, UpsertTargetInput | null, number]>([
			["no Target", null, 50_000],
			["a lower monthly Target", monthly(20_000, 1), 50_000],
			["a higher monthly Target", monthly(65_000, 1), 65_000],
			["another kind of Target", YEARLY, 50_000],
		])(
			"moves the pairing to a replacement with %s",
			(_case, existing, amount) => {
				const replacement = createCategory("Replacement");
				if (existing) saveTarget(replacement, existing);

				categories.deleteCategory(budgetId, carPayment, replacement);

				expect(pairedCategoryOf(loan)).toBe(replacement);
				expect(targetOf(replacement)).toEqual(setAside(amount));
			},
		);

		it("unpairs the loan when the replacement is paired or can't be", () => {
			accounts.create(budgetId, { name: "Visa", type: "credit_card" });
			const visa = categoryNamed(budgetId, "Visa");
			const vanPayment = createCategory("Van Payment");
			const van = createLoan({
				name: "Van",
				pairing: { categoryId: vanPayment },
			});

			categories.deleteCategory(budgetId, carPayment, vanPayment);

			expect(pairedCategoryOf(loan)).toBeNull();
			expect(pairedCategoryOf(van)).toBe(vanPayment);
			expect(targetOf(vanPayment)).toEqual(setAside(40_000));

			categories.deleteCategory(budgetId, vanPayment, visa);

			expect(pairedCategoryOf(van)).toBeNull();
			expect(targetOf(visa)).toBeNull();
		});
	});
});
