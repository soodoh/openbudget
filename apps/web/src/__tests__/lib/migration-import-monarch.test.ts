import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { TAG_COLORS } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import {
	MigrationImportError,
	MigrationImportService,
} from "@/lib/migration/migration-import-service";
import { AccountService } from "@/lib/services/account-service";
import { CategoryService } from "@/lib/services/category-service";
import { ForecastActualService } from "@/lib/services/forecast-actual-service";
import { TagService } from "@/lib/services/tag-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb, rowCounts } from "../test-utils";

type Db = ReturnType<typeof createTestDb>;

function insertUser(db: Db, name: string): string {
	const id = generateId();
	const now = new Date();
	db.insert(schema.user)
		.values({
			id,
			name,
			email: `${id}@example.com`,
			emailVerified: false,
			createdAt: now,
			updatedAt: now,
		})
		.run();
	return id;
}

describe("Migration Import: Monarch Money multi-file Transactions CSV", () => {
	let db: Db;
	let userId: string;
	let service: MigrationImportService;

	beforeEach(() => {
		db = createTestDb();
		userId = insertUser(db, "Importer");
		service = new MigrationImportService(db);
	});

	it("parses RFC 4180 CSV with UTF-8 BOM, maps all ledger fields, deduplicates Payees/Tags, and commits a Forecast Mode Budget", async () => {
		const csv = [
			"\uFEFFDate,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Hidden,Id",
			'2026-02-01,"Acme, Inc.",Paychecks,Checking,"ACH ACME PAYROLL","Monthly salary, ""net""",3500.00,"Income Tag, Work",,false,m-pay-1',
			'2026-02-05,Blue Bottle,Coffee,Checking,BLUE BOTTLE #42,Client chat,-5.50,"Work, Reimbursable, work",,no,m-coffee-1',
			"2026-02-06,blue bottle,Coffee,Checking,BLUE BOTTLE #43,Hidden row,-6.25,Work,,TRUE,m-coffee-2",
			"2026-02-07,Corner Bakery,Dining,Checking,CORNER BAKERY,Yes hidden,-8.00,,,yes,m-bakery-1",
			"2026-02-08,Market,Groceries,Checking,MARKET 01,One hidden,-12.00,,,1,m-market-1",
		].join("\r\n");

		const preview = await service.preview({
			source: "monarch",
			bundle: {
				transactionsFiles: [{ fileName: "transactions.csv", contents: csv }],
			},
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.errors).toEqual([]);
		expect(preview.budget).toMatchObject({
			mode: "forecast",
			currency: "USD",
		});
		expect(preview.modeSummary).toContain("Forecast Mode");
		expect(preview.counts).toMatchObject({
			accounts: 1,
			categoryGroups: 2,
			categories: 4,
			payees: 4,
			tags: 3,
			transactions: 5,
			transfers: 0,
		});
		expect(preview.categoryGroups).toEqual([
			{
				name: "Income",
				kind: "income",
				categories: [{ name: "Paychecks", flexBucket: "flex" }],
			},
			{
				name: "Expenses",
				kind: "expense",
				categories: [
					{ name: "Coffee", flexBucket: "flex" },
					{ name: "Dining", flexBucket: "flex" },
					{ name: "Groceries", flexBucket: "flex" },
				],
			},
		]);
		expect(preview.tags.map((t) => t.name)).toEqual([
			"Income Tag",
			"Work",
			"Reimbursable",
		]);
		for (const t of preview.tags) {
			expect(TAG_COLORS).toContain(t.color);
		}

		const created = await service.commit(userId, {
			source: "monarch",
			bundle: {
				transactionsFiles: [{ fileName: "transactions.csv", contents: csv }],
			},
			name: "My Monarch Budget",
		});

		expect(created).toMatchObject({
			name: "My Monarch Budget",
			mode: "forecast",
		});

		const accounts = new AccountService(db).list(created.id);
		expect(accounts).toHaveLength(1);
		expect(accounts[0].name).toBe("Checking");
		expect(accounts[0].workingBalance).toBe(350_000 - 550 - 625 - 800 - 1_200);

		const categories = new CategoryService(db).listGroupsWithCategories(
			created.id,
		);
		expect(categories.map((g) => ({ name: g.name, kind: g.kind }))).toEqual([
			{ name: "Income", kind: "income" },
			{ name: "Expenses", kind: "expense" },
		]);

		const tags = new TagService(db).list(created.id);
		expect(tags.map((t) => t.name)).toEqual(
			expect.arrayContaining(["Income Tag", "Work", "Reimbursable"]),
		);
		expect(tags).toHaveLength(3);

		const payees = db
			.select()
			.from(schema.payee)
			.where(eq(schema.payee.budgetId, created.id))
			.all();
		expect(payees.map((p) => p.name)).toEqual([
			"Acme, Inc.",
			"Blue Bottle",
			"Corner Bakery",
			"Market",
		]);

		const txRows = new TransactionService(db).list(created.id).transactions;
		expect(txRows).toHaveLength(5);
		for (const row of txRows) {
			expect(row.reviewStatus).toBe("reviewed");
			expect(row.cleared).toBe(true);
			expect(row.entryKind).toBe("normal");
		}

		const pay = txRows.find((r) => r.importId === "monarch:m-pay-1");
		expect(pay).toMatchObject({
			amount: 350_000,
			originalStatement: "ACH ACME PAYROLL",
			memo: 'Monthly salary, "net"',
			isHidden: false,
		});

		const coffee1 = txRows.find((r) => r.importId === "monarch:m-coffee-1");
		expect(coffee1).toMatchObject({
			amount: -550,
			payeeName: "Blue Bottle",
			originalStatement: "BLUE BOTTLE #42",
			memo: "Client chat",
			isHidden: false,
		});
		expect(coffee1?.tags.map((t) => t.name).sort()).toEqual([
			"Reimbursable",
			"Work",
		]);

		const coffee2 = txRows.find((r) => r.importId === "monarch:m-coffee-2");
		expect(coffee2).toMatchObject({
			payeeName: "Blue Bottle",
			isHidden: true,
		});
		const bakery = txRows.find((r) => r.importId === "monarch:m-bakery-1");
		expect(bakery?.isHidden).toBe(true);
		const market = txRows.find((r) => r.importId === "monarch:m-market-1");
		expect(market?.isHidden).toBe(true);
	});

	it("deduplicates overlapping multi-file exports via Id and content-hash fallback while preserving genuine same-day duplicates", async () => {
		const fileA = [
			"Date,Merchant,Category,Account,Original Statement,Notes,Amount,Id",
			"2026-02-28,Blue Bottle,Coffee,Checking,BLUE BOTTLE #42,Client chat,-5.50,m-1",
			"2026-02-28,Subway,Transit,Checking,,, -2.90,",
			"2026-02-28,Subway,Transit,Checking,,, -2.90,",
		].join("\n");
		const fileB = [
			"Date,Merchant,Category,Account,Original Statement,Notes,Amount,Id",
			"2026-02-28,Blue Bottle,Coffee,Checking,BLUE BOTTLE #42,Client chat,-5.50,m-1",
			"2026-02-28,Subway,Transit,Checking,,, -2.90,",
			"2026-02-28,Subway,Transit,Checking,,, -2.90,",
			"2026-03-01,Trader Joe's,Groceries,Checking,TRADER JOES #10,,-42.15,",
		].join("\n");

		const preview = await service.preview({
			source: "monarch",
			bundle: {
				transactionsFiles: [
					{ fileName: "2026-01-02.csv", contents: fileA },
					{ fileName: "2026-02-03.csv", contents: fileB },
				],
			},
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.counts?.transactions).toBe(4);
		expect(preview.accounts).toMatchObject([
			{
				name: "Checking",
				transactionCount: 4,
				balance: -(550 + 290 + 290 + 4_215),
			},
		]);

		const created = await service.commit(userId, {
			source: "monarch",
			bundle: {
				transactionsFiles: [
					{ fileName: "2026-01-02.csv", contents: fileA },
					{ fileName: "2026-02-03.csv", contents: fileB },
				],
			},
			name: "Merged",
		});

		const rows = new TransactionService(db).list(created.id).transactions;
		expect(rows).toHaveLength(4);
		const subways = rows.filter((r) => r.payeeName === "Subway");
		expect(subways).toHaveLength(2);
		expect(subways[0].importId).not.toBe(subways[1].importId);
		expect(subways[0].importId).toMatch(/^monarch:hash:/);
		expect(subways[1].importId).toMatch(/^monarch:hash:/);
	});

	it("returns blocking errors on empty, malformed, missing-column, or bad-row CSVs and commits nothing", async () => {
		const before = rowCounts(db);

		const cases = [
			{
				label: "empty CSV",
				csv: "   \n  ",
				expectedError: /empty/i,
			},
			{
				label: "malformed quotes",
				csv: 'Date,Account,Amount\n2026-02-01,Checking,"-5.00',
				expectedError: /malformed csv/i,
			},
			{
				label: "missing required column",
				csv: "Date,Merchant,Amount\n2026-02-01,Cafe,-5.00",
				expectedError: /missing required column.*Account/i,
			},
			{
				label: "invalid date",
				csv: "Date,Account,Amount\n2026-02-30,Checking,-5.00",
				expectedError: /invalid Date/i,
			},
			{
				label: "invalid amount",
				csv: "Date,Account,Amount\n2026-02-01,Checking,not-a-number",
				expectedError: /invalid Amount/i,
			},
		];

		for (const { label, csv, expectedError } of cases) {
			const input = {
				source: "monarch" as const,
				bundle: {
					transactionsFiles: [{ fileName: `${label}.csv`, contents: csv }],
				},
			};
			const preview = await service.preview(input);
			expect(preview.canCommit, label).toBe(false);
			expect(preview.errors[0], label).toMatch(expectedError);
			await expect(
				service.commit(userId, { ...input, name: "Should Fail" }),
			).rejects.toThrow(MigrationImportError);
		}

		expect(rowCounts(db)).toEqual(before);
	});

	it("keeps Forecast Mode Actual accurate for imported income and expenses", async () => {
		const csv = [
			"Date,Merchant,Category,Account,Amount,Id",
			"2026-02-01,Employer,Paychecks,Checking,4000.00,m-inc",
			"2026-02-10,Grocery Co,Groceries,Checking,-125.50,m-exp",
		].join("\n");

		const created = await service.commit(userId, {
			source: "monarch",
			bundle: {
				transactionsFiles: [{ fileName: "feb.csv", contents: csv }],
			},
			name: "Forecast Check",
		});

		const actuals = new ForecastActualService(db).getMonthlyActuals(
			created.id,
			"2026-02",
			"2026-02",
		);
		expect(actuals.months[0]).toMatchObject({
			totalIncomeActual: 400_000,
			totalExpenseActual: 12_550,
		});
		expect(
			actuals.months[0]?.categories.find((c) => c.categoryName === "Paychecks")
				?.actual,
		).toBe(400_000);
		expect(
			actuals.months[0]?.categories.find((c) => c.categoryName === "Groceries")
				?.actual,
		).toBe(12_550);
	});

	it("surfaces Owner -> Member Attribution preview summary with a non-blocking warning when household owners appear", async () => {
		const csv = [
			"Date,Merchant,Category,Account,Amount,Owner,Id",
			"2026-02-01,Cafe,Coffee,Checking,-5.00,Alex,m-1",
			"2026-02-02,Market,Groceries,Checking,-40.00,alex,m-2",
			"2026-02-03,Gas,Auto,Checking,-30.00,Jordan,m-3",
			"2026-02-04,Utility,Bills,Checking,-80.00,,m-4",
		].join("\n");

		const preview = await service.preview({
			source: "monarch",
			bundle: {
				transactionsFiles: [{ fileName: "owners.csv", contents: csv }],
			},
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.memberAttribution).toEqual([
			{
				sourceOwner: "Alex",
				label: "Alex",
				rowCount: 2,
				mappedTo: "Shared (importing user)",
			},
			{
				sourceOwner: "Jordan",
				label: "Jordan",
				rowCount: 1,
				mappedTo: "Shared (importing user)",
			},
			{
				sourceOwner: null,
				label: "Unassigned",
				rowCount: 1,
				mappedTo: "Shared (importing user)",
			},
		]);
		expect(preview.warnings).toContainEqual(
			expect.objectContaining({
				code: "monarch_owner_attribution_shared",
				message: expect.stringMatching(/Alex.*Jordan/i),
			}),
		);
	});

	it("pairs reciprocal Transfer and Credit Card Payment rows within ±3 days with deterministic tie-breaking and warns on unpaired rows", async () => {
		const csv = [
			"Date,Merchant,Category,Account,Amount,Id",
			// Closest-date tie-break: 2026-03-01 outflow matches 2026-03-01 (dist 0) over 2026-02-27 (dist 2)
			"2026-02-27,Early In,Transfer,Savings,100.00,in-early",
			"2026-03-01,Out,Transfer,Checking,-100.00,out-main",
			"2026-03-01,Same Day In,Transfer,Savings,100.00,in-same-day",
			// Equal-distance tie-break: 2026-03-10 outflow with +50 on 03-09 (dist 1, earlier) vs 03-11 (dist 1, later)
			"2026-03-09,Earlier Match,credit card payment,Card,50.00,cc-earlier",
			"2026-03-10,Card Pay,transfer,Checking,-50.00,cc-out",
			"2026-03-11,Later Match,Credit Card Payment,Card,50.00,cc-later",
			// Out-of-window (4 days apart) -> must NOT pair
			"2026-03-20,Far Out,Transfer,Checking,-75.00,far-out",
			"2026-03-24,Far In,Transfer,Savings,75.00,far-in",
			// Same account opposite sign -> must NOT pair
			"2026-03-25,Self Out,Transfer,Checking,-20.00,self-out",
			"2026-03-25,Self In,Transfer,Checking,20.00,self-in",
			// Zero-amount transfer row -> not a pairing candidate
			"2026-03-26,Zero,Transfer,Checking,0.00,zero-tx",
		].join("\n");

		const preview = await service.preview({
			source: "monarch",
			bundle: {
				transactionsFiles: [{ fileName: "transfers.csv", contents: csv }],
			},
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.counts?.transfers).toBe(2);
		expect(preview.transferPairing?.paired).toEqual([
			{
				fromAccount: "Checking",
				toAccount: "Savings",
				outflowDate: "2026-03-01",
				inflowDate: "2026-03-01",
				amount: 10_000,
				dayDistance: 0,
				categoryLabel: "Transfer",
			},
			{
				fromAccount: "Checking",
				toAccount: "Card",
				outflowDate: "2026-03-10",
				inflowDate: "2026-03-09",
				amount: 5_000,
				dayDistance: 1,
				categoryLabel: "transfer",
			},
		]);
		// 6 unpaired non-zero transfer rows: in-early, cc-later, far-out, far-in, self-out, self-in
		expect(preview.transferPairing?.unpaired).toHaveLength(6);
		expect(preview.warnings).toContainEqual(
			expect.objectContaining({
				code: "monarch_unpaired_transfers",
				message: expect.stringMatching(/6/),
			}),
		);

		const created = await service.commit(userId, {
			source: "monarch",
			bundle: {
				transactionsFiles: [{ fileName: "transfers.csv", contents: csv }],
			},
			name: "Transfers Check",
		});

		const rows = new TransactionService(db).list(created.id, {
			limit: 50,
		}).transactions;
		const byImportId = new Map(rows.map((r) => [r.importId, r]));

		const outMain = byImportId.get("monarch:out-main");
		const inSameDay = byImportId.get("monarch:in-same-day");
		expect(outMain?.transferTransactionId).toBe(inSameDay?.id);
		expect(inSameDay?.transferTransactionId).toBe(outMain?.id);
		expect(outMain?.categoryId).toBeNull();
		expect(inSameDay?.categoryId).toBeNull();

		const ccOut = byImportId.get("monarch:cc-out");
		const ccEarlier = byImportId.get("monarch:cc-earlier");
		expect(ccOut?.transferTransactionId).toBe(ccEarlier?.id);
		expect(ccEarlier?.transferTransactionId).toBe(ccOut?.id);
		expect(
			byImportId.get("monarch:cc-later")?.transferTransactionId,
		).toBeNull();
		expect(byImportId.get("monarch:far-out")?.transferTransactionId).toBeNull();
		expect(
			byImportId.get("monarch:self-out")?.transferTransactionId,
		).toBeNull();
	});

	it("passes the #358 worked acceptance example end-to-end across Preview, Commit, and Forecast Mode Actual", async () => {
		const fileA = [
			"Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Hidden,Id",
			'2026-02-28,Blue Bottle,Coffee,Checking,BLUE BOTTLE #42,Client chat,-5.50,"Work, Reimbursable",Alex,false,m-1',
			"2026-02-28,Subway,Transit,Checking,,,-2.90,,,,",
			"2026-02-28,Subway,Transit,Checking,,,-2.90,,,,",
			"2026-02-27,Chase Payment,Credit Card Payment,Checking,,,-250.00,,,,m-tx-out",
		].join("\n");

		const fileB = [
			"Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Hidden,Id",
			'2026-02-28,Blue Bottle,Coffee,Checking,BLUE BOTTLE #42,Client chat,-5.50,"Work, Reimbursable",Alex,false,m-1',
			"2026-02-28,Subway,Transit,Checking,,,-2.90,,,,",
			"2026-02-28,Subway,Transit,Checking,,,-2.90,,,,",
			"2026-03-01,Payment Thank You,Credit Card Payment,Sapphire,,,250.00,,,,m-tx-in",
			"2026-03-05,,Transfer,Checking,,,-100.00,,,,m-orphan",
		].join("\n");

		const input = {
			source: "monarch" as const,
			bundle: {
				transactionsFiles: [
					{ fileName: "2026-01-2026-02.csv", contents: fileA },
					{ fileName: "2026-02-2026-03.csv", contents: fileB },
				],
			},
		};

		const preview = await service.preview(input);
		expect(preview.canCommit).toBe(true);
		expect(preview.errors).toEqual([]);
		expect(preview.budget?.mode).toBe("forecast");
		// 6 ledger rows = 1 Blue Bottle + 2 Subway + 2 reciprocal transfer legs (1 transfer pair) + 1 orphan
		expect(preview.counts).toMatchObject({
			accounts: 2,
			tags: 2,
			transactions: 6,
			transfers: 1,
		});
		expect(preview.memberAttribution).toContainEqual({
			sourceOwner: "Alex",
			label: "Alex",
			rowCount: 1,
			mappedTo: "Shared (importing user)",
		});
		expect(preview.transferPairing).toEqual({
			paired: [
				{
					fromAccount: "Checking",
					toAccount: "Sapphire",
					outflowDate: "2026-02-27",
					inflowDate: "2026-03-01",
					amount: 25_000,
					dayDistance: 2,
					categoryLabel: "Credit Card Payment",
				},
			],
			unpaired: [
				{
					account: "Checking",
					date: "2026-03-05",
					amount: -10_000,
					payee: null,
					categoryLabel: "Transfer",
				},
			],
		});
		expect(preview.warnings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ code: "monarch_owner_attribution_shared" }),
				expect.objectContaining({ code: "monarch_unpaired_transfers" }),
			]),
		);

		const created = await service.commit(userId, {
			...input,
			name: "Monarch Worked Example",
		});
		expect(created.mode).toBe("forecast");

		const txRows = new TransactionService(db).list(created.id).transactions;
		expect(txRows).toHaveLength(6);

		const blueBottle = txRows.find((t) => t.importId === "monarch:m-1");
		expect(blueBottle).toMatchObject({
			payeeName: "Blue Bottle",
			originalStatement: "BLUE BOTTLE #42",
			memo: "Client chat",
			amount: -550,
			reviewStatus: "reviewed",
			cleared: true,
			isHidden: false,
		});
		expect(blueBottle?.tags.map((t) => t.name).sort()).toEqual([
			"Reimbursable",
			"Work",
		]);

		const subways = txRows.filter((t) => t.payeeName === "Subway");
		expect(subways).toHaveLength(2);
		expect(subways.map((t) => t.amount)).toEqual([-290, -290]);

		const txOut = txRows.find((t) => t.importId === "monarch:m-tx-out");
		const txIn = txRows.find((t) => t.importId === "monarch:m-tx-in");
		expect(txOut?.transferTransactionId).toBe(txIn?.id);
		expect(txIn?.transferTransactionId).toBe(txOut?.id);
		expect(txOut?.categoryId).toBeNull();
		expect(txIn?.categoryId).toBeNull();

		const orphan = txRows.find((t) => t.importId === "monarch:m-orphan");
		expect(orphan).toMatchObject({
			amount: -10_000,
			transferTransactionId: null,
			categoryId: null,
		});

		// Verify paired Credit Card Payment is excluded from Forecast Mode Actual spending
		const febActuals = new ForecastActualService(db).getMonthlyActuals(
			created.id,
			"2026-02",
			"2026-03",
		);
		expect(febActuals.months[0]).toMatchObject({
			month: "2026-02",
			totalIncomeActual: 0,
			totalExpenseActual: 550 + 290 + 290,
		});
		expect(febActuals.months[1]).toMatchObject({
			month: "2026-03",
			totalIncomeActual: 0,
			// Only the unpaired -100.00 Transfer row (uncategorized); +250.00 paired leg excluded
			totalExpenseActual: 10_000,
		});
	});

	it("emits non-blocking warnings when optional Monarch bundle slots are populated while keeping null/empty slots silent", async () => {
		const csv = [
			"Date,Merchant,Category,Account,Amount,Id",
			"2026-02-01,Cafe,Coffee,Checking,-5.50,m-1",
		].join("\n");

		const silentPreview = await service.preview({
			source: "monarch",
			bundle: {
				transactionsFiles: [{ fileName: "tx.csv", contents: csv }],
				balanceHistoryFile: null,
				budgetFile: null,
				overrides: {},
			},
		});
		expect(silentPreview.canCommit).toBe(true);
		expect(silentPreview.warnings).toEqual([]);

		const populatedPreview = await service.preview({
			source: "monarch",
			bundle: {
				transactionsFiles: [{ fileName: "tx.csv", contents: csv }],
				balanceHistoryFile: { fileName: "balances.csv", contents: "Date\n" },
				budgetFile: { fileName: "budget.csv", contents: "Category\n" },
				overrides: { mode: "zero_based" },
			},
		});
		expect(populatedPreview.canCommit).toBe(true);
		expect(populatedPreview.warnings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					code: "monarch_balance_history_not_yet_imported",
					message: expect.stringContaining("balances.csv"),
				}),
				expect.objectContaining({
					code: "monarch_budget_csv_not_yet_imported",
					message: expect.stringContaining("budget.csv"),
				}),
				expect.objectContaining({
					code: "monarch_overrides_not_yet_applied",
				}),
			]),
		);
	});

	it("collapses repeated internal whitespace consistently across accounts, categories, tags, owners, and fallback dedup keys", async () => {
		const fileA = [
			"Date,Merchant,Category,Account,Amount,Tags,Owner",
			'2026-02-10,Cafe,Coffee  Shop,Checking  Main,-5.50,"Client  Work",Alex  Smith',
		].join("\n");
		const fileB = [
			"Date,Merchant,Category,Account,Amount,Tags,Owner",
			'2026-02-10,Cafe,Coffee Shop,Checking Main,-5.50,"Client Work",Alex Smith',
			'2026-02-11,Bakery,Coffee Shop,Checking Main,-8.00,"Client Work",Alex Smith',
		].join("\n");

		const preview = await service.preview({
			source: "monarch",
			bundle: {
				transactionsFiles: [
					{ fileName: "a.csv", contents: fileA },
					{ fileName: "b.csv", contents: fileB },
				],
			},
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.counts).toMatchObject({
			accounts: 1,
			categories: 1,
			tags: 1,
			transactions: 2,
		});
		expect(preview.memberAttribution).toEqual([
			{
				sourceOwner: "Alex  Smith",
				label: "Alex  Smith",
				rowCount: 2,
				mappedTo: "Shared (importing user)",
			},
		]);
	});
});
