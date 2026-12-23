import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { BankAccountLinkService } from "@/lib/bank-sync/account-link-service";
import type { BudgetMode, Day, SyncMode } from "@/lib/contracts/common";
import type {
	CreateAccountInput,
	UpdateAccountInput,
} from "@/lib/contracts/ledger";
import { reportFiltersInput } from "@/lib/contracts/report-filters";
import { monthsReportPeriod } from "@/lib/contracts/report-period";
import { createVault } from "@/lib/crypto/vault";
import { amortizeLoan } from "@/lib/planning/loan-planner";
import { AccountService } from "@/lib/services/account-service";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { BudgetService } from "@/lib/services/budget-service";
import { catchUpDuePostings } from "@/lib/services/due-postings";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { RecurringDetectionService } from "@/lib/services/recurring-detection-service";
import { ReportService } from "@/lib/services/report-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { testConfig } from "../test-config";
import { createTestDb } from "../test-utils";
import { fakeProvider, providerAccount } from "./bank-sync/fake-provider";

// Syncs drain the Attachment deletion queue, which reads the instance config.
vi.mock("@/server/config", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/server/config")>()),
	getConfig: () => testConfig(),
}));

const VAULT_KEY = "q6iY8wF0r5bJ1m4v2Zs7Tn9cXeL3dKpQhRjUoGaWbEY=";
const TERMS = {
	aprBasisPoints: 600,
	minimumPayment: 40_000,
	monthlyEscrowFees: 5_000,
	paymentDueDay: 15,
};

describe("Loan Account auto-interest", () => {
	let db: ReturnType<typeof createTestDb>;
	let accounts: AccountService;
	let budgets: BudgetService;
	let ledger: TransactionService;
	let budgetId: string;

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		on("2026-01-15");
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		accounts = new AccountService(db);
		budgets = new BudgetService(db);
		ledger = new TransactionService(db);
		budgetId = createBudget("forecast");
	});
	afterEach(() => vi.useRealTimers());

	/** Moves the clock to noon on `day`. */
	const on = (day: Day) => vi.setSystemTime(new Date(`${day}T12:00:00Z`));

	const createBudget = (mode: BudgetMode) =>
		budgets.create("owner", { name: "Household", mode }).id;

	/** $12,000.00 owed at 6.00% APR with $50.00 escrow, due on the 15th. */
	const openLoan = (overrides: Partial<CreateAccountInput> = {}) =>
		accounts.create(budgetId, {
			name: "Car",
			type: "loan_auto",
			openingBalance: -1_200_000,
			openingDate: "2025-11-01",
			loanTerms: TERMS,
			...overrides,
		}).id;

	const edit = (accountId: string, input: UpdateAccountInput) =>
		accounts.update(budgetId, accountId, input);

	const pay = (accountId: string, date: Day, amount: number) =>
		ledger.create(budgetId, { accountId, date, amount });

	/** The interest rows in the ledger as it stands, without catching up. */
	const ledgerRows = (accountId: string, budget = budgetId) =>
		ledger
			.list(budget, { accountId })
			.transactions.filter(
				({ payeeName }) => payeeName === "Loan Interest and Fees",
			)
			.sort((a, b) => a.date.localeCompare(b.date));
	/** Catches up, as an in-app load does, and returns the posted rows. */
	const postedRows = (accountId: string, budget = budgetId) => {
		catchUpDuePostings(db, budget);
		return ledgerRows(accountId, budget);
	};
	const postings = (accountId: string, budget = budgetId) =>
		postedRows(accountId, budget).map(({ date, amount }) => [date, amount]);
	const postedDates = (accountId: string, budget = budgetId) =>
		postedRows(accountId, budget).map(({ date }) => date);

	it("worked example: posts each missed month on that due date's balance", () => {
		const loan = openLoan();
		pay(loan, "2026-02-20", 100_000);
		pay(loan, "2026-05-01", 50_000);
		expect(postings(loan)).toEqual([]);

		on("2026-03-20");

		const posted = [
			["2026-02-15", -11_000],
			["2026-03-15", -10_555],
		];
		expect(postings(loan)).toEqual(posted);
		expect(postings(loan)).toEqual(posted);
	});

	it("never posts again for a posting the user edits or deletes", () => {
		const loan = openLoan();
		on("2026-03-20");
		const [february, march] = postedRows(loan);

		ledger.update(budgetId, february.id, {
			date: "2026-02-18",
			amount: -9_000,
		});
		ledger.delete(budgetId, march.id);

		expect(postings(loan)).toEqual([["2026-02-18", -9_000]]);
		on("2026-04-15");
		// 0.5% of $12,000.00 + $90.00, and escrow.
		expect(postings(loan)).toEqual([
			["2026-02-18", -9_000],
			["2026-04-15", -11_045],
		]);
	});

	it("posts on the last day of a month shorter than the due day", () => {
		const loan = openLoan({ loanTerms: { ...TERMS, paymentDueDay: 31 } });

		on("2026-02-27");
		expect(postedDates(loan)).toEqual(["2026-01-31"]);
		on("2026-04-30");
		expect(postedDates(loan)).toEqual([
			"2026-01-31",
			"2026-02-28",
			"2026-03-31",
			"2026-04-30",
		]);
	});

	it("posts nothing for a month with no debt, then resumes without back-filling it", () => {
		const loan = openLoan();
		pay(loan, "2026-02-10", 1_200_000);
		pay(loan, "2026-03-20", -100_000);

		on("2026-03-16");
		expect(postings(loan)).toEqual([]);
		on("2026-04-15");
		expect(postings(loan)).toEqual([["2026-04-15", -5_500]]);
	});

	it.each([
		["interest alone", { monthlyEscrowFees: 0 }, -6_000, "Monthly interest"],
		["escrow alone", { aprBasisPoints: 0 }, -5_000, "Monthly escrow and fees"],
		["both", {}, -11_000, "Monthly interest, escrow and fees"],
	])("names what a posting of %s covers", (_, terms, amount, memo) => {
		const loan = openLoan({ loanTerms: { ...TERMS, ...terms } });

		on("2026-02-15");

		expect(postedRows(loan)).toMatchObject([
			{ amount, memo, entryKind: "normal", cleared: false },
		]);
	});

	it("posts nothing for a loan with no interest, escrow or fees", () => {
		const loan = openLoan({ loanTerms: undefined });

		on("2026-06-15");

		expect(postings(loan)).toEqual([]);
	});

	it("uses the Budget's timezone for the day a loan is added and is due", () => {
		budgetId = budgets.create("owner", {
			name: "Honolulu",
			mode: "forecast",
			timezone: "Pacific/Honolulu",
		}).id;
		// Still January 14 there.
		vi.setSystemTime(new Date("2026-01-15T05:00:00Z"));
		const loan = openLoan();

		expect(postings(loan)).toEqual([]);
		on("2026-01-15");
		expect(postedDates(loan)).toEqual(["2026-01-15"]);
	});

	it("counts a Scheduled Transaction payment that posts in the same catch-up", () => {
		const loan = openLoan();
		new ScheduledTransactionService(db).create(budgetId, {
			accountId: loan,
			frequency: "monthly",
			nextDate: "2026-02-15",
			amount: 200_000,
		});

		on("2026-03-15");
		edit(loan, { name: "Renamed" });

		expect(postings(loan)).toEqual([
			["2026-02-15", -10_000],
			// $12,000.00 - $4,000.00 + $100.00.
			["2026-03-15", -9_050],
		]);
	});

	it("worked example: the Loan Planner starts from the balance with today's interest", async () => {
		const loan = openLoan();
		on("2026-02-15");

		catchUpDuePostings(db, budgetId);
		const account = (await accounts.loadAll(budgetId)).find(
			({ id }) => id === loan,
		);
		const { schedule } = amortizeLoan(
			{ id: loan, debtBalance: -(account?.workingBalance ?? 0), ...TERMS },
			"2026-02",
		);

		// $12,000.00 plus today's $60.00 interest and $50.00 escrow, then 0.5%.
		expect(account?.workingBalance).toBe(-1_211_000);
		expect(schedule[0]).toMatchObject({
			month: "2026-03",
			interest: 6_055,
			endingBalance: 1_182_055,
		});
	});

	describe("changing the due day", () => {
		it.each([
			// This month's new due date has passed, or is today: next month.
			["2026-03-10", 5, ["2026-02-15", "2026-04-05"]],
			["2026-03-10", 10, ["2026-02-15", "2026-04-10"]],
			// It is still ahead: this month.
			["2026-03-10", 25, ["2026-02-15", "2026-03-25", "2026-04-25"]],
			// This month already posted: never twice.
			["2026-03-16", 25, ["2026-02-15", "2026-03-15", "2026-04-25"]],
			["2026-03-15", 20, ["2026-02-15", "2026-03-15", "2026-04-20"]],
		] as const)("on %s to the %i posts %j", (day, paymentDueDay, dates) => {
			const loan = openLoan();
			on(day);

			edit(loan, { loanTerms: { paymentDueDay } });

			expect(postedDates(loan)).toEqual(dates.filter((date) => date <= day));
			on("2026-04-30");
			expect(postedDates(loan)).toEqual(dates);
		});

		it("posts this month for a new loan moved off a due day that had passed", () => {
			on("2026-01-10");
			const loan = openLoan({ loanTerms: { ...TERMS, paymentDueDay: 1 } });

			edit(loan, { loanTerms: { paymentDueDay: 25 } });

			on("2026-01-25");
			expect(postedDates(loan)).toEqual(["2026-01-25"]);
		});

		it("posts this month after a due day is corrected back before it arrives", () => {
			const loan = openLoan();
			on("2026-03-10");

			edit(loan, { loanTerms: { paymentDueDay: 5 } });
			edit(loan, { loanTerms: { paymentDueDay: 15 } });

			on("2026-03-15");
			expect(postedDates(loan)).toEqual(["2026-02-15", "2026-03-15"]);
		});

		it("posts what was already due on the old terms first", () => {
			const loan = openLoan();
			on("2026-02-20");

			edit(loan, { loanTerms: { aprBasisPoints: 1_200, paymentDueDay: 1 } });

			expect(postings(loan)).toEqual([["2026-02-15", -11_000]]);
			on("2026-03-01");
			expect(postings(loan)).toEqual([
				["2026-02-15", -11_000],
				["2026-03-01", -17_110],
			]);
		});
	});

	describe("turned off or closed", () => {
		it.each([
			[
				"auto-interest off",
				{ autoInterestEnabled: false },
				{ autoInterestEnabled: true },
			],
			["the loan closed", { closed: true }, { closed: false }],
		])(
			"posts nothing with %s, and back-fills nothing afterwards",
			(_, stop, resume) => {
				const loan = openLoan();
				on("2026-02-01");
				edit(loan, stop);

				on("2026-04-15");
				expect(postings(loan)).toEqual([]);
				edit(loan, resume);

				expect(postings(loan)).toEqual([]);
				on("2026-05-15");
				expect(postings(loan)).toEqual([["2026-05-15", -11_000]]);
			},
		);

		it("starts on and reports the toggle, null for other accounts", () => {
			const loan = openLoan();
			const checking = accounts.create(budgetId, {
				name: "Checking",
				type: "checking",
			});

			expect(accounts.getById(budgetId, loan).autoInterestEnabled).toBe(true);
			expect(checking.autoInterestEnabled).toBeNull();
			expect(
				edit(loan, { autoInterestEnabled: false }).autoInterestEnabled,
			).toBe(false);
			expect(edit(loan, { name: "Renamed" }).autoInterestEnabled).toBe(false);
		});

		it("refuses the toggle for a Viewer and on other accounts", () => {
			const loan = openLoan();
			const { id: checking } = accounts.create(budgetId, {
				name: "Checking",
				type: "checking",
			});

			expect(() =>
				accounts.update(
					budgetId,
					loan,
					{ autoInterestEnabled: false },
					"viewer",
				),
			).toThrow(expect.objectContaining({ status: 403 }));
			expect(() => edit(checking, { autoInterestEnabled: true })).toThrow(
				expect.objectContaining({ status: 422 }),
			);
			expect(accounts.getById(budgetId, loan).autoInterestEnabled).toBe(true);
		});
	});

	it.each([
		[true, "needs_review"],
		[false, "reviewed"],
	])(
		"with autoFlagScheduled %s, a posting lands as %s",
		(autoFlagScheduled, reviewStatus) => {
			db.update(schema.budget).set({ autoFlagScheduled }).run();
			const loan = openLoan();

			on("2026-02-15");

			expect(postedRows(loan)).toMatchObject([{ reviewStatus }]);
		},
	);

	it("never affects Activity, Actual, spending reports or detected recurring patterns", async () => {
		const zeroBased = createBudget("zero_based");
		const observe = async () => ({
			grid: new BudgetGridService(db).getGridData(zeroBased, "2026-04"),
			forecast: new ForecastPlanningService(db).getMonth(budgetId, "2026-04"),
			spending: await Promise.all(
				[zeroBased, budgetId].map((id) =>
					new ReportService(db).getIncomeExpense(
						id,
						monthsReportPeriod("2026-01", "2026-05"),
						reportFiltersInput.parse({}),
					),
				),
			),
			detected: [zeroBased, budgetId].map((id) => {
				catchUpDuePostings(db, id);
				return new RecurringDetectionService(db).detect(id);
			}),
		});
		const loans = [zeroBased, budgetId].map((id) => [
			id,
			accounts.create(id, {
				name: "Car",
				type: "loan_auto",
				openingBalance: -1_200_000,
				openingDate: "2025-11-01",
				loanTerms: TERMS,
			}).id,
		]);
		// Straight to the table: turning it on through the service skips months.
		const setAutoInterest = (autoInterestEnabled: boolean) =>
			db.update(schema.loanAccountProfile).set({ autoInterestEnabled }).run();
		on("2026-05-20");
		setAutoInterest(false);
		const before = await observe();
		setAutoInterest(true);

		for (const [id, loan] of loans)
			expect(postedDates(loan, id)).toHaveLength(4);

		expect(await observe()).toEqual(before);
	});

	describe("Bank Connections", () => {
		let links: BankAccountLinkService;
		let bank: ReturnType<typeof fakeProvider>;

		beforeEach(() => {
			const vault = createVault({ key: VAULT_KEY });
			db.insert(schema.bankConnection)
				.values({
					id: "connection",
					budgetId,
					provider: "simplefin",
					displayName: "SimpleFIN",
					encryptedCredentials: vault.seal("https://u:p@bridge.example.com/sf"),
					externalAccounts: [
						{
							externalAccountId: "LOAN",
							name: "Auto Loan",
							institution: "Lender",
							currency: "USD",
							balance: -1_200_000,
							balanceDate: "2026-01-15",
						},
					],
				})
				.run();
			bank = fakeProvider({
				accounts: [
					providerAccount({ externalAccountId: "LOAN", balance: -1_200_000 }),
				],
			});
			links = new BankAccountLinkService(db, {
				vault: () => vault,
				resolveProvider: () => bank.provider,
			});
		});

		async function link(syncMode: SyncMode, accountId?: string) {
			const { links: created } = await links.link(
				budgetId,
				"connection",
				"owner",
				{
					links: [
						{
							externalAccountId: "LOAN",
							syncMode,
							target: accountId
								? { kind: "existing", accountId }
								: { kind: "new", name: "Car", type: "loan_auto" },
						},
					],
				},
			);
			return created[0];
		}
		const isOn = (accountId: string, budget = budgetId) =>
			accounts.getById(budget, accountId).autoInterestEnabled;

		it.each([
			["balance_only", "a new"],
			["balance_only", "an existing"],
			["transactions_and_balance", "a new"],
			["transactions_and_balance", "an existing"],
		] as const)(
			"%s: linking %s loan turns it off until the user turns it on",
			async (syncMode, target) => {
				const { accountId } = await link(
					syncMode,
					target === "a new" ? undefined : openLoan(),
				);
				edit(accountId, { loanTerms: TERMS });
				expect(isOn(accountId)).toBe(false);

				on("2026-03-20");
				expect(postings(accountId)).toEqual([]);
				edit(accountId, { autoInterestEnabled: true });
				expect(postings(accountId)).toEqual([]);

				on("2026-04-15");
				expect(postings(accountId)).toEqual([["2026-04-15", -11_000]]);
			},
		);

		it.each(["balance_only", "transactions_and_balance"] as const)(
			"%s: worked example: linking a loan first posts the months already due",
			async (syncMode) => {
				on("2026-01-20");
				const loan = openLoan();
				on("2026-03-20");
				bank.state.accounts = [
					providerAccount({ externalAccountId: "LOAN", balance: -1_222_055 }),
				];

				const { syncStartDate } = await link(syncMode, loan);

				expect(syncStartDate).toBe("2026-03-16");
				expect(
					ledgerRows(loan).map(({ date, amount }) => [date, amount]),
				).toEqual([
					["2026-02-15", -11_000],
					["2026-03-15", -11_055],
				]);
				expect(accounts.getById(budgetId, loan)).toMatchObject({
					autoInterestEnabled: false,
					workingBalance: -1_222_055,
				});
			},
		);

		it("posts this month for a linked loan given a due day and turned on that day", async () => {
			on("2026-01-10");
			const { accountId } = await link("balance_only");

			edit(accountId, { loanTerms: TERMS });
			edit(accountId, {
				loanTerms: { paymentDueDay: 25 },
				autoInterestEnabled: true,
			});

			on("2026-01-25");
			expect(postedDates(accountId)).toEqual(["2026-01-25"]);
		});

		it.each([true, false])(
			"changing the Sync Mode leaves the toggle at %s",
			async (autoInterestEnabled) => {
				const { id, accountId } = await link("balance_only");
				edit(accountId, { autoInterestEnabled });

				for (const syncMode of [
					"transactions_and_balance",
					"balance_only",
				] as const) {
					links.setSyncMode(budgetId, "connection", id, "owner", { syncMode });
					expect(isOn(accountId)).toBe(autoInterestEnabled);
				}
			},
		);

		it("keeps it off for a linked account that becomes a loan", async () => {
			const { id } = accounts.create(budgetId, {
				name: "Debt",
				type: "other_liability",
			});
			db.insert(schema.bankAccountLink)
				.values({
					id: "link",
					bankConnectionId: "connection",
					accountId: id,
					externalAccountId: "LOAN",
					syncStartDate: "2026-01-15",
				})
				.run();

			expect(edit(id, { type: "loan_auto" }).autoInterestEnabled).toBe(false);
		});

		it.each([
			[false, true],
			[true, false],
		])(
			"Fresh Start with moveBankConnections %s copies a linked loan with it %s",
			async (moveBankConnections, expected) => {
				await link("balance_only", openLoan());

				const { id } = budgets.freshStart("owner", budgetId, {
					name: "Next",
					month: "2026-01",
					moveBankConnections,
				});

				expect(accounts.list(id)).toMatchObject([
					{ autoInterestEnabled: expected },
				]);
			},
		);
	});

	it("worked example: Fresh Start first posts the interest already due", () => {
		on("2026-01-20");
		const loan = openLoan();
		on("2026-03-20");

		const { id } = budgets.freshStart("owner", budgetId, {
			name: "Next",
			month: "2026-03",
		});

		const [copy] = accounts.list(id);
		expect(copy.workingBalance).toBe(-1_222_055);
		expect(ledgerRows(loan).map(({ date }) => date)).toEqual([
			"2026-02-15",
			"2026-03-15",
		]);
		on("2026-04-15");
		expect(postedDates(copy.id, id)).toEqual(["2026-04-15"]);
	});

	it.each([true, false])(
		"Fresh Start carries a manual loan's toggle over at %s, starting after the day of the copy",
		(autoInterestEnabled) => {
			const loan = openLoan();
			edit(loan, { autoInterestEnabled });
			on("2026-03-15");
			const posted = autoInterestEnabled ? ["2026-02-15", "2026-03-15"] : [];
			expect(postedDates(loan)).toEqual(posted);

			const { id } = budgets.freshStart("owner", budgetId, {
				name: "Next",
				month: "2026-01",
			});

			const [copy] = accounts.list(id);
			expect(copy).toMatchObject({ autoInterestEnabled });
			expect(postings(copy.id, id)).toEqual([]);
			on("2026-04-15");
			expect(postedDates(copy.id, id)).toEqual(
				autoInterestEnabled ? ["2026-04-15"] : [],
			);
		},
	);
});
