import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { MigrationNamedFile } from "@/lib/contracts/migration";
import { generateId } from "@/lib/id";
import {
	MigrationImportError,
	MigrationImportService,
} from "@/lib/migration/migration-import-service";
import { CategoryService } from "@/lib/services/category-service";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb, rowCounts } from "../test-utils";

type Db = ReturnType<typeof createTestDb>;

const TRANSACTIONS = [
	"Date,Merchant,Category,Account,Amount,Id",
	'2026-02-15,Acme,Paycheck,Checking,"$4,000.00",m-1',
	"2026-02-20,Market,Groceries,Checking,-$420.00,m-2",
	"2026-02-22,Sitter,Pet Sitting,Checking,-$60.00,m-3",
].join("\n");

const BUDGET = [
	"Category Group,Category,2026-01,2026-02",
	'Income,Paycheck,"$3,800","$4,000"',
	"Food & Dining,Groceries,$500,$600",
	"Transfers,Credit Card Payment,,$0",
].join("\n");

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

function monarchInput(budget: string | null, transactions = TRANSACTIONS) {
	const budgetFile: MigrationNamedFile | null =
		budget === null ? null : { fileName: "budget.csv", contents: budget };
	return {
		source: "monarch" as const,
		bundle: {
			transactionsFiles: [{ fileName: "tx.csv", contents: transactions }],
			budgetFile,
		},
	};
}

describe("Migration Import: Monarch Money Budget CSV", () => {
	let db: Db;
	let userId: string;
	let service: MigrationImportService;

	beforeEach(() => {
		db = createTestDb();
		userId = insertUser(db);
		service = new MigrationImportService(db);
	});

	async function commit(budget: string | null, transactions?: string) {
		const { id } = await service.commit(userId, {
			...monarchInput(budget, transactions),
			name: "Monarch",
		});
		return id;
	}

	/** Planned per Category name in `month`, as the Forecast grid shows it. */
	function plannedByName(budgetId: string, month: string) {
		return Object.fromEntries(
			new ForecastPlanningService(db)
				.getMonth(budgetId, month)
				.rows.map((row) => [row.name, row.planned]),
		);
	}

	function hierarchy(budgetId: string) {
		return new CategoryService(db)
			.listGroupsWithCategories(budgetId)
			.map((group) => ({
				name: group.name,
				kind: group.kind,
				categories: group.categories.map(({ name }) => name),
			}));
	}

	it("commits the worked example: hierarchy, month/from Planned entries, and Forecast month totals", async () => {
		const preview = await service.preview(monarchInput(BUDGET));
		expect(preview).toMatchObject({
			canCommit: true,
			errors: [],
			counts: { plannedMonths: 2, plannedEntries: 4 },
			categoryGroups: [
				{
					name: "Income",
					kind: "income",
					categories: [{ name: "Paycheck", flexBucket: "flex" }],
				},
				{
					name: "Food & Dining",
					kind: "expense",
					categories: [{ name: "Groceries", flexBucket: "flex" }],
				},
				{
					name: "Expenses",
					kind: "expense",
					categories: [{ name: "Pet Sitting", flexBucket: "flex" }],
				},
			],
		});
		expect(preview.warnings).toEqual([
			{
				code: "monarch_budget_transfers_skipped",
				message: expect.stringContaining("Transfers"),
			},
			{
				code: "monarch_transaction_only_categories",
				message: expect.stringContaining("Pet Sitting"),
			},
		]);

		const budgetId = await commit(BUDGET);

		expect(hierarchy(budgetId)).toEqual([
			{ name: "Income", kind: "income", categories: ["Paycheck"] },
			{ name: "Food & Dining", kind: "expense", categories: ["Groceries"] },
			{ name: "Expenses", kind: "expense", categories: ["Pet Sitting"] },
		]);

		const categoryNames = new Map(
			db
				.select()
				.from(schema.category)
				.all()
				.map(({ id, name }) => [id, name]),
		);
		const entries = db
			.select()
			.from(schema.forecastPlanEntry)
			.all()
			.map(({ categoryId, entryKind, month, amount }) => [
				categoryNames.get(categoryId ?? ""),
				entryKind,
				month,
				amount,
			]);
		expect(entries).toHaveLength(4);
		expect(entries).toEqual(
			expect.arrayContaining([
				["Paycheck", "month", "2026-01", 380_000],
				["Groceries", "month", "2026-01", 50_000],
				["Paycheck", "from", "2026-02", 400_000],
				["Groceries", "from", "2026-02", 60_000],
			]),
		);

		const planning = new ForecastPlanningService(db);
		const february = planning.getMonth(budgetId, "2026-02");
		expect(february.totals).toMatchObject({
			expectedIncome: 400_000,
			plannedExpenses: 60_000,
			leftToBudget: 340_000,
		});
		expect(
			february.rows.find(({ name }) => name === "Groceries"),
		).toMatchObject({ planned: 60_000, actual: 42_000, remaining: 18_000 });
		expect(planning.getMonth(budgetId, "2026-01").totals).toMatchObject({
			expectedIncome: 380_000,
			plannedExpenses: 50_000,
		});
		expect(planning.getMonth(budgetId, "2026-03").totals).toMatchObject({
			expectedIncome: 400_000,
			plannedExpenses: 60_000,
		});
	});

	it("reads every supported month header, in any column order", async () => {
		const budgetId = await commit(
			[
				"\uFEFFGroup,Category,January 2026,2025-12,Feb 2026,2026-03-01,sep 2026",
				'Home,Rent,"$1,100.00",1000,"USD 1,200.50",$1300,$1400',
			].join("\n"),
		);

		expect(plannedByName(budgetId, "2025-11").Rent).toBe(0);
		expect(plannedByName(budgetId, "2025-12").Rent).toBe(100_000);
		expect(plannedByName(budgetId, "2026-01").Rent).toBe(110_000);
		expect(plannedByName(budgetId, "2026-02").Rent).toBe(120_050);
		expect(plannedByName(budgetId, "2026-03").Rent).toBe(130_000);
		// A month the file doesn't have plans nothing before the latest one.
		expect(plannedByName(budgetId, "2026-04").Rent).toBe(0);
		expect(plannedByName(budgetId, "2026-09").Rent).toBe(140_000);
		expect(plannedByName(budgetId, "2027-06").Rent).toBe(140_000);
	});

	it("carries the latest month with amounts forward and leaves blank cells unplanned", async () => {
		const budgetId = await commit(
			[
				"Category Group,Category,2026-01,2026-02,2026-03",
				"Home,Rent,$1000,$1100,",
				"Home,Repairs,$200,,",
				"Home,Garden,$50,$0,",
			].join("\n"),
		);

		expect(plannedByName(budgetId, "2026-01")).toMatchObject({
			Rent: 100_000,
			Repairs: 20_000,
			Garden: 5_000,
		});
		for (const month of ["2026-02", "2026-03", "2026-12"])
			expect(plannedByName(budgetId, month)).toMatchObject({
				Rent: 110_000,
				Repairs: 0,
				Garden: 0,
			});
	});

	it("reconciles Categories by case- and whitespace-insensitive name into their Budget CSV group", async () => {
		const budgetId = await commit(
			[
				"Category Group,Category,2026-02",
				"Other Income,Side  Gig,$100",
				"Everyday,GROCERIES,$600",
				"other income,Refunds,$10",
				"Expenses,Phone,$40",
			].join("\n"),
			[
				"Date,Merchant,Category,Account,Amount,Id",
				"2026-02-01,Client,side gig,Checking,$150.00,m-1",
				"2026-02-02,Market, Groceries ,Checking,-$20.00,m-2",
				"2026-02-03,Bank,Interest,Checking,$1.00,m-3",
				"2026-02-04,Sitter,Pet Sitting,Checking,-$60.00,m-4",
			].join("\n"),
		);

		expect(hierarchy(budgetId)).toEqual([
			{
				name: "Other Income",
				kind: "income",
				categories: ["Side  Gig", "Refunds"],
			},
			{ name: "Everyday", kind: "expense", categories: ["GROCERIES"] },
			{
				name: "Expenses",
				kind: "expense",
				categories: ["Phone", "Interest", "Pet Sitting"],
			},
		]);
		const { rows } = new ForecastPlanningService(db).getMonth(
			budgetId,
			"2026-02",
		);
		expect(rows.find(({ name }) => name === "Side  Gig")?.actual).toBe(15_000);
		expect(rows.find(({ name }) => name === "GROCERIES")?.actual).toBe(2_000);
	});

	it("never turns a Transfers Category into a budget Category, even when transactions use it", async () => {
		const budget = [
			"Category Group,Category,2026-02",
			"Everyday,Groceries,$600",
			"Transfers,Transfer,-$50",
			"Transfers,Balance Adjustments,not budgeted",
		].join("\n");
		const transactions = [
			"Date,Merchant,Category,Account,Amount,Id",
			"2026-02-02,Market,Groceries,Checking,-$20.00,m-1",
			"2026-02-03,Bank,Balance Adjustments,Checking,-$5.00,m-2",
		].join("\n");

		const preview = await service.preview(monarchInput(budget, transactions));
		expect(preview.canCommit).toBe(true);
		expect(preview.warnings.map(({ code }) => code)).toEqual([
			"monarch_budget_transfers_skipped",
			"monarch_budget_transfer_transactions",
		]);

		const budgetId = await commit(budget, transactions);
		expect(hierarchy(budgetId)).toEqual([
			{ name: "Everyday", kind: "expense", categories: ["Groceries"] },
		]);
		const { transactions: rows } = new TransactionService(db).list(budgetId, {
			limit: 10,
		});
		expect(
			rows.find(({ importId }) => importId === "monarch:m-2")?.categoryId,
		).toBeNull();
	});

	it("warns about skipped columns, group totals, and Category names in two groups", async () => {
		const preview = await service.preview(
			monarchInput(
				[
					"Category Group,Category,2026-02,Notes",
					"Kids,,$300,",
					"Kids,Groceries,$100,School lunches",
					"Everyday,Groceries,$600,",
					"Income,Paycheck,$4000,",
					"Pets,Pet Sitting,$60,",
				].join("\n"),
			),
		);

		expect(preview.canCommit).toBe(true);
		expect(preview.counts?.plannedEntries).toBe(4);
		expect(preview.warnings).toEqual([
			{
				code: "monarch_budget_columns_skipped",
				message: expect.stringContaining("Notes"),
			},
			{
				code: "monarch_budget_rows_skipped",
				message: expect.stringMatching(/^1 Budget CSV row /),
			},
			{
				code: "monarch_budget_repeated_categories",
				message: expect.stringContaining("Groceries"),
			},
		]);
	});

	it("keeps the default income and expense groups when no Budget CSV is uploaded", async () => {
		const preview = await service.preview(monarchInput(null));

		expect(preview.warnings).toEqual([]);
		expect(preview.counts).toMatchObject({
			plannedMonths: 0,
			plannedEntries: 0,
		});
		expect(preview.categoryGroups).toMatchObject([
			{ name: "Income", kind: "income", categories: [{ name: "Paycheck" }] },
			{
				name: "Expenses",
				kind: "expense",
				categories: [{ name: "Groceries" }, { name: "Pet Sitting" }],
			},
		]);
	});

	it.each([
		["an empty file", "", "budget.csv: CSV file is empty."],
		[
			"an unterminated quote",
			'Category Group,Category,2026-02\nHome,"Rent,$1',
			"budget.csv: Malformed CSV: unterminated quoted field",
		],
		[
			"missing columns",
			"Name,2026-02\nRent,$1",
			"budget.csv: missing required columns: Category Group, Category.",
		],
		[
			"no month columns",
			"Category Group,Category,Planned,Actual\nHome,Rent,$1,$1",
			"budget.csv: no monthly Planned columns found. Each one needs a month header, such as 2026-01 or Jan 2026.",
		],
		[
			"an impossible month",
			"Category Group,Category,2026-13\nHome,Rent,$1",
			'budget.csv: "2026-13" isn\'t a month header OpenBudget can read. Use one such as 2026-01 or Jan 2026.',
		],
		[
			"a misspelled month",
			"Category Group,Category,Janury 2026\nHome,Rent,$1",
			'budget.csv: "Janury 2026" isn\'t a month header OpenBudget can read. Use one such as 2026-01 or Jan 2026.',
		],
		[
			"one month twice",
			"Category Group,Category,2026-01,Jan 2026\nHome,Rent,$1,$2",
			"budget.csv: more than one column is for 2026-01.",
		],
		[
			"an unreadable amount",
			"Category Group,Category,2026-02\nHome,Rent,lots",
			'budget.csv row 2: invalid 2026-02 amount "lots".',
		],
		[
			"a negative amount",
			"Category Group,Category,Feb 2026\nHome,Rent,($5.00)",
			'budget.csv row 2: Feb 2026 amount "($5.00)" is negative. Planned amounts can\'t be negative.',
		],
		[
			"unquoted thousands separators",
			"Category Group,Category,2026-01,2026-02\nHome,Rent,$3,800,$4,000",
			"budget.csv row 2: has a value outside the named columns. Amounts with commas must be in quotes.",
		],
		[
			"unquoted thousands separators before a blank month",
			"Category Group,Category,2026-01,2026-02\nHome,Rent,$3,800,",
			"budget.csv row 2: has a value outside the named columns. Amounts with commas must be in quotes.",
		],
		[
			"a Category without a group",
			"Category Group,Category,2026-02\n,Rent,$1",
			"budget.csv row 2: missing Category Group.",
		],
		[
			"a repeated Category",
			"Category Group,Category,2026-02\nHome,Rent,$1\nhome,RENT,$2",
			'budget.csv row 3: Category "RENT" is listed twice in Home.',
		],
		[
			"only Transfers",
			"Category Group,Category,2026-02\nTransfers,Transfer,$0",
			"budget.csv: no budget Categories found.",
		],
	])(
		"blocks the import and writes nothing for %s",
		async (_, budget, error) => {
			const before = rowCounts(db);

			const preview = await service.preview(monarchInput(budget));
			expect(preview).toMatchObject({ canCommit: false, errors: [error] });
			await expect(commit(budget)).rejects.toBeInstanceOf(MigrationImportError);

			expect(rowCounts(db)).toEqual(before);
		},
	);
});
