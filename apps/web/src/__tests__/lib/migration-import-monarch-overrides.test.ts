import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { ACCOUNT_TYPES, isLoanAccountType } from "@/lib/contracts/common";
import { DEFAULT_LOAN_TERMS } from "@/lib/contracts/loans";
import type { MonarchImportOverrides } from "@/lib/contracts/migration";
import { generateId } from "@/lib/id";
import { MigrationImportService } from "@/lib/migration/migration-import-service";
import { currentBudgetMonth } from "@/lib/planning/budget-month";
import { AccountService } from "@/lib/services/account-service";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { CategoryService } from "@/lib/services/category-service";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

type Db = ReturnType<typeof createTestDb>;

/** The #368 worked example. */
const TRANSACTIONS = [
	"Date,Merchant,Category,Account,Amount,Id,Tags,Original Statement,Hidden",
	'2026-02-01,Acme,Paycheck,Checking,"$3,000.00",m-1,Work,ACME PAYROLL,',
	"2026-02-05,Market,Groceries,Checking,-$200.00,m-2,,,true",
	"2026-02-10,Chase,Credit Card Payment,Checking,-$400.00,m-3,,,",
	"2026-02-12,Fidelity,Transfer,Checking,-$500.00,m-4,,,",
	"2026-02-11,Payment,Credit Card Payment,Visa,$400.00,m-5,,,",
	"2026-02-12,Deposit,Transfer,Brokerage,$500.00,m-6,,,",
].join("\n");
const BUDGET = [
	"Category Group,Category,2026-02",
	'Income,Paycheck,"$3,000"',
	"Living,Groceries,$600",
].join("\n");
const BALANCES = [
	"Date,Balance,Account",
	'2026-02-15,"$1,900.00",Checking',
].join("\n");

interface Files {
	transactions?: string;
	budget?: string | null;
	balances?: string | null;
}

function monarchInput(
	overrides: MonarchImportOverrides = {},
	{
		transactions = TRANSACTIONS,
		budget = BUDGET,
		balances = BALANCES,
	}: Files = {},
) {
	const file = (fileName: string, contents: string | null) =>
		contents === null ? null : { fileName, contents };
	return {
		source: "monarch" as const,
		bundle: {
			transactionsFiles: [{ fileName: "tx.csv", contents: transactions }],
			budgetFile: file("budget.csv", budget),
			balanceHistoryFile: file("balances.csv", balances),
			overrides,
		},
	};
}

function insertUser(db: Db): string {
	const id = generateId();
	const now = new Date();
	db.insert(schema.user)
		.values({
			id,
			name: "Importer",
			email: `${id}@example.com`,
			emailVerified: false,
			createdAt: now,
			updatedAt: now,
		})
		.run();
	return id;
}

describe("Migration Import: Monarch Money Preview overrides", () => {
	let db: Db;
	let userId: string;
	let service: MigrationImportService;

	beforeEach(() => {
		db = createTestDb();
		userId = insertUser(db);
		service = new MigrationImportService(db);
	});

	type Input = ReturnType<typeof monarchInput>;

	/** The refs a preview gives its accounts, groups and Categories, by name. */
	async function refsOf(input: Input) {
		const { accounts, categoryGroups } = await service.preview(input);
		const byName = (rows: { ref: string; name: string }[]) =>
			Object.fromEntries(rows.map(({ name, ref }) => [name, ref]));
		return {
			account: byName(accounts),
			group: byName(categoryGroups),
			category: byName(categoryGroups.flatMap(({ categories }) => categories)),
		};
	}

	async function commit(input: Input) {
		return (await service.commit(userId, { ...input, name: "Monarch" })).id;
	}

	function accountsOf(budgetId: string) {
		return Object.fromEntries(
			new AccountService(db)
				.list(budgetId)
				.map(({ name, type, onBudget, workingBalance }) => [
					name,
					{ type, onBudget, balance: workingBalance },
				]),
		);
	}

	function hierarchy(budgetId: string) {
		return new CategoryService(db)
			.listGroupsWithCategories(budgetId)
			.map((group) => ({
				name: group.name,
				kind: group.kind,
				categories: group.categories.map(({ name, flexBucket }) => [
					name,
					flexBucket,
				]),
			}));
	}

	function transactionsById(budgetId: string) {
		return Object.fromEntries(
			new TransactionService(db)
				.list(budgetId)
				.transactions.map((row) => [row.importId, row]),
		);
	}

	it("converts the worked example to Zero-Based Mode, in Preview and on Commit", async () => {
		const refs = await refsOf(monarchInput());
		const forecast: MonarchImportOverrides = {
			accountTypes: {
				[refs.account.Visa]: "credit_card",
				[refs.account.Brokerage]: "other_asset",
			},
			flexBuckets: { [refs.category.Groceries]: "fixed" },
		};
		expect(await service.preview(monarchInput(forecast))).toMatchObject({
			canCommit: true,
			warnings: [],
			budget: { mode: "forecast" },
			modeSummary: expect.stringContaining("default for Monarch Money"),
			counts: {
				budgetAccounts: 2,
				trackingAccounts: 1,
				transfers: 2,
				plannedEntries: 2,
			},
			categoryGroups: [
				{ name: "Income", kind: "income" },
				{ name: "Living", categories: [{ flexBucket: "fixed" }] },
			],
		});

		const input = monarchInput({ ...forecast, targetMode: "zero_based" });
		const preview = await service.preview(input);
		expect(preview).toMatchObject({
			canCommit: true,
			errors: [],
			budget: { mode: "zero_based", forecastLayout: "flex" },
			modeSummary: expect.stringContaining("chosen in this Preview"),
			counts: {
				budgetAccounts: 2,
				trackingAccounts: 1,
				transfers: 1,
				plannedEntries: 0,
				balanceSnapshots: 1,
				transactions: 6,
			},
			categoryGroups: [
				{
					name: "Living",
					kind: "expense",
					categories: [{ name: "Groceries", flexBucket: "flex" }],
				},
				{
					name: "Credit Card Payments",
					kind: "cc_payment",
					categories: [{ name: "Visa" }],
				},
			],
			transferPairing: {
				paired: [{ fromAccount: "Checking", toAccount: "Visa" }],
				unpaired: [
					{ account: "Checking", amount: -50_000 },
					{ account: "Brokerage", amount: 50_000 },
				],
			},
		});
		expect(preview.warnings.map(({ code }) => code)).toEqual([
			"monarch_zero_based_planned_omitted",
			"monarch_zero_based_income_omitted",
			"monarch_zero_based_transfers_unpaired",
		]);
		expect(preview.accounts.every(({ matches }) => matches)).toBe(true);

		const budgetId = await commit(input);
		const accounts = accountsOf(budgetId);
		expect(accounts).toEqual({
			Checking: { type: "checking", onBudget: true, balance: 190_000 },
			Visa: { type: "credit_card", onBudget: true, balance: 40_000 },
			Brokerage: { type: "other_asset", onBudget: false, balance: 50_000 },
		});
		expect(hierarchy(budgetId)).toEqual([
			{ name: "Living", kind: "expense", categories: [["Groceries", "flex"]] },
			{
				name: "Credit Card Payments",
				kind: "cc_payment",
				categories: [["Visa", "flex"]],
			},
		]);
		expect(
			db
				.select({ card: schema.financialAccount.name })
				.from(schema.category)
				.innerJoin(
					schema.financialAccount,
					eq(schema.financialAccount.id, schema.category.linkedAccountId),
				)
				.all(),
		).toEqual([{ card: "Visa" }]);
		expect(db.select().from(schema.forecastPlanEntry).all()).toEqual([]);
		expect(
			db
				.select({
					date: schema.accountBalanceSnapshot.date,
					balance: schema.accountBalanceSnapshot.balance,
					source: schema.accountBalanceSnapshot.source,
				})
				.from(schema.accountBalanceSnapshot)
				.all(),
		).toEqual([{ date: "2026-02-15", balance: 190_000, source: "migration" }]);

		const rows = transactionsById(budgetId);
		expect(rows["monarch:m-1"]).toMatchObject({
			categoryId: null,
			payeeName: "Acme",
			originalStatement: "ACME PAYROLL",
			tags: [{ name: "Work" }],
		});
		expect(rows["monarch:m-2"]).toMatchObject({
			categoryName: "Groceries",
			isHidden: true,
		});
		expect(rows["monarch:m-3"].transferTransactionId).toBe(
			rows["monarch:m-5"].id,
		);
		for (const id of ["monarch:m-4", "monarch:m-6"])
			expect(rows[id]).toMatchObject({
				transferTransactionId: null,
				categoryId: null,
			});

		// Income less the unpaired transfer: 3,000 - 500. With Groceries at -200
		// and the Visa payment at -400, that is Checking's 1,900.
		expect(
			new BudgetGridService(db).getGridData(budgetId, "2026-02").readyToAssign,
		).toBe(250_000);
	});

	it("commits every account type with its on-budget flag and the previewed balance", async () => {
		const transactions = [
			"Date,Merchant,Category,Account,Amount",
			...ACCOUNT_TYPES.map(
				(type, index) => `2026-02-01,Shop,Misc,${type} account,${index + 1}`,
			),
		].join("\n");
		const files = { transactions, budget: null, balances: null };
		const { account } = await refsOf(monarchInput({}, files));
		const input = monarchInput(
			{
				accountTypes: Object.fromEntries(
					ACCOUNT_TYPES.map((type) => [account[`${type} account`], type]),
				),
			},
			files,
		);
		expect((await service.preview(input)).counts).toMatchObject({
			budgetAccounts: 4,
			trackingAccounts: 5,
			investmentAccounts: 7,
			loanAccounts: 6,
		});

		const budgetId = await commit(input);
		for (const { type, loanTerms } of new AccountService(db).list(budgetId))
			expect(loanTerms).toEqual(
				isLoanAccountType(type) ? DEFAULT_LOAN_TERMS : null,
			);
		expect(accountsOf(budgetId)).toEqual(
			Object.fromEntries(
				ACCOUNT_TYPES.map((type, index) => [
					`${type} account`,
					{
						type,
						onBudget: ["checking", "savings", "cash", "credit_card"].includes(
							type,
						),
						balance: (index + 1) * 100,
					},
				]),
			),
		);
	});

	it.each([
		["Auto Loan", "other_liability"],
		["Home Mortgage", "other_liability"],
		["Fidelity Brokerage", "inv_brokerage"],
		["Acme 401(k)", "inv_401k_403b"],
		["Roth IRA", "inv_ira"],
		["College 529", "inv_529"],
		["Vanguard Investments", "inv_other"],
		["Ira's Checking", "checking"],
		["Sapphire", "checking"],
	])("starts an account named %s as %s", async (name, type) => {
		const { accounts } = await service.preview(
			monarchInput(
				{},
				{
					transactions: `Date,Account,Amount\n2026-02-01,${name},5`,
					budget: null,
					balances: null,
				},
			),
		);
		expect(accounts).toMatchObject([
			{ name, type, onBudget: type === "checking" },
		]);
	});

	it("keeps a cross-boundary transfer paired in Forecast Mode", async () => {
		const { account } = await refsOf(monarchInput());
		const rows = transactionsById(
			await commit(
				monarchInput({ accountTypes: { [account.Brokerage]: "other_asset" } }),
			),
		);
		expect(rows["monarch:m-4"].transferTransactionId).toBe(
			rows["monarch:m-6"].id,
		);
	});

	describe("Category Group kinds and Flex Buckets", () => {
		const budget = [
			"Category Group,Category,2026-02",
			"Side Hustle,Etsy,$800",
			"Bills,Rent,$500",
			"Bills,Insurance,$100",
			"Bills,Fun,$50",
		].join("\n");

		it("commits the chosen kinds and Flex Buckets, moving Planned to Expected Income", async () => {
			const refs = await refsOf(monarchInput({}, { budget }));
			const input = monarchInput(
				{
					groupKinds: { [refs.group["Side Hustle"]]: "income" },
					flexBuckets: {
						[refs.category.Rent]: "fixed",
						[refs.category.Insurance]: "non_monthly",
						// An income Category has no Flex Bucket.
						[refs.category.Etsy]: "fixed",
						gone: "fixed",
					},
				},
				{ budget },
			);
			const expected = [
				{
					name: "Side Hustle",
					kind: "income",
					categories: [["Etsy", "flex"]],
				},
				{
					name: "Bills",
					kind: "expense",
					categories: [
						["Rent", "fixed"],
						["Insurance", "non_monthly"],
						["Fun", "flex"],
					],
				},
			];
			const preview = await service.preview(input);
			expect(
				preview.categoryGroups.slice(0, 2).map((group) => ({
					name: group.name,
					kind: group.kind,
					categories: group.categories.map(({ name, flexBucket }) => [
						name,
						flexBucket,
					]),
				})),
			).toEqual(expected);

			const budgetId = await commit(input);
			expect(hierarchy(budgetId).slice(0, 2)).toEqual(expected);
			expect(
				new ForecastPlanningService(db).getMonth(budgetId, "2026-02").totals,
			).toMatchObject({ expectedIncome: 80_000, plannedExpenses: 65_000 });
			// As in the app, choosing Non-Monthly turns Rollover on.
			expect(
				db
					.select({
						name: schema.category.name,
						startMonth: schema.category.rolloverStartMonth,
						configured: schema.category.rolloverConfigured,
					})
					.from(schema.category)
					.where(eq(schema.category.rolloverEnabled, true))
					.orderBy(asc(schema.category.name))
					.all(),
			).toEqual([
				{
					name: "Insurance",
					startMonth: currentBudgetMonth("UTC"),
					configured: false,
				},
			]);
		});

		it("omits a group the user made income from a Zero-Based Budget", async () => {
			const transactions = [
				"Date,Merchant,Category,Account,Amount,Id",
				"2026-02-03,Etsy,Etsy,Checking,$90.00,m-1",
			].join("\n");
			const files = { transactions, budget, balances: null };
			const refs = await refsOf(monarchInput({}, files));
			const budgetId = await commit(
				monarchInput(
					{
						groupKinds: { [refs.group["Side Hustle"]]: "income" },
						flexBuckets: { [refs.category.Insurance]: "non_monthly" },
						targetMode: "zero_based",
					},
					files,
				),
			);
			// Without credit cards there is no Credit Card Payments group.
			expect(hierarchy(budgetId).map(({ name }) => name)).toEqual(["Bills"]);
			expect(transactionsById(budgetId)["monarch:m-1"].categoryId).toBeNull();
			expect(
				new BudgetGridService(db).getGridData(budgetId, "2026-02")
					.readyToAssign,
			).toBe(9_000);
		});

		it("keeps refs when the Budget CSV's rows move, so overrides still apply", async () => {
			const [header, ...rows] = budget.split("\n");
			const reordered = [header, ...rows.reverse()].join("\n");
			expect(await refsOf(monarchInput({}, { budget: reordered }))).toEqual(
				await refsOf(monarchInput({}, { budget })),
			);
		});
	});

	it("keeps Starting Balances and snapshots in Zero-Based Mode, with a payment Category for a card only the Balance History CSV lists", async () => {
		const files = {
			balances: [
				"Date,Balance,Account",
				'2026-02-15,"$2,500.00",Checking',
				"2026-02-15,-$75.00,Amex",
			].join("\n"),
		};
		const { account } = await refsOf(monarchInput({}, files));
		const budgetId = await commit(
			monarchInput(
				{
					accountTypes: {
						[account.Amex]: "credit_card",
						[account.Visa]: "credit_card",
					},
					currentBalances: { [account.Visa]: -10_000 },
					targetMode: "zero_based",
				},
				files,
			),
		);

		expect(accountsOf(budgetId)).toMatchObject({
			Checking: { balance: 250_000 },
			Amex: { balance: -7_500 },
			Visa: { balance: -10_000 },
		});
		expect(
			db
				.select({
					account: schema.financialAccount.name,
					amount: schema.transaction.amount,
				})
				.from(schema.transaction)
				.innerJoin(
					schema.financialAccount,
					eq(schema.financialAccount.id, schema.transaction.accountId),
				)
				.where(eq(schema.transaction.entryKind, "opening"))
				.orderBy(asc(schema.financialAccount.name))
				.all(),
		).toEqual([
			{ account: "Amex", amount: -7_500 },
			{ account: "Checking", amount: 60_000 },
			{ account: "Visa", amount: -50_000 },
		]);
		expect(db.select().from(schema.accountBalanceSnapshot).all()).toHaveLength(
			2,
		);
		expect(hierarchy(budgetId).at(-1)).toEqual({
			name: "Credit Card Payments",
			kind: "cc_payment",
			categories: [
				["Visa", "flex"],
				["Amex", "flex"],
			],
		});
	});
});
