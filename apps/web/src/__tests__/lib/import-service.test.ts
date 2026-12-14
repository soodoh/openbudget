import { eq, sql } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { CURATED_CURRENCIES, formatCurrency } from "@/lib/currency";
import { generateId } from "@/lib/id";
import {
	ImportService,
	ImportServiceError,
	MAX_IMPORT_BYTES,
	MAX_IMPORT_REQUEST_BYTES,
	MAX_IMPORT_ROWS,
	parseCsv,
	parseImportAmount,
	parseImportDate,
	readBoundedJsonObject,
} from "@/lib/services/import-service";
import { PayeeService } from "@/lib/services/payee-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

describe("ImportService", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let service: ImportService;
	let userId: string;
	let budgetId: string;
	let otherBudgetId: string;
	let accountId: string;
	let closedAccountId: string;
	let otherAccountId: string;
	let groceriesCategoryId: string;

	beforeEach(() => {
		db = createTestDb();
		service = new ImportService(db);

		userId = generateId();
		budgetId = generateId();
		otherBudgetId = generateId();
		accountId = generateId();
		closedAccountId = generateId();
		otherAccountId = generateId();
		const groupId = generateId();
		groceriesCategoryId = generateId();
		const now = new Date();

		db.insert(schema.user)
			.values({
				id: userId,
				name: "Test User",
				email: "import@example.com",
				emailVerified: false,
				createdAt: now,
				updatedAt: now,
			})
			.run();

		db.insert(schema.budget)
			.values([
				{
					id: budgetId,
					name: "Main Budget",
					currency: "USD",
					createdBy: userId,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: otherBudgetId,
					name: "Other Budget",
					currency: "JPY",
					createdBy: userId,
					createdAt: now,
					updatedAt: now,
				},
			])
			.run();

		db.insert(schema.financialAccount)
			.values([
				{
					id: accountId,
					budgetId,
					name: "Checking",
					type: "checking",
					onBudget: true,
					closed: false,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: closedAccountId,
					budgetId,
					name: "Old Checking",
					type: "checking",
					onBudget: true,
					closed: true,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: otherAccountId,
					budgetId: otherBudgetId,
					name: "JPY Account",
					type: "checking",
					onBudget: true,
					closed: false,
					createdAt: now,
					updatedAt: now,
				},
			])
			.run();

		db.insert(schema.categoryGroup)
			.values({
				id: groupId,
				budgetId,
				name: "Everyday",
				sortOrder: 0,
				createdAt: now,
				updatedAt: now,
			})
			.run();

		db.insert(schema.category)
			.values({
				id: groceriesCategoryId,
				groupId,
				name: "Groceries",
				sortOrder: 0,
				createdAt: now,
				updatedAt: now,
			})
			.run();
	});

	describe("saved column mappings CRUD", () => {
		it("creates, lists, and deletes mappings with budgetId isolation", () => {
			const created = service.createMapping(budgetId, {
				name: "Chase CSV",
				fileType: "csv",
				columnMap: {
					date: "Posting Date",
					payee: "Description",
					amount: "Amount",
				},
			});

			expect(created.budgetId).toBe(budgetId);
			expect(created.name).toBe("Chase CSV");
			expect(created.columnMap.date).toBe("Posting Date");

			service.createMapping(otherBudgetId, {
				name: "Other Bank",
				fileType: "csv",
				columnMap: { date: "Date", amount: "Amount" },
			});

			const mainList = service.listMappings(budgetId);
			expect(mainList).toHaveLength(1);
			expect(mainList[0].id).toBe(created.id);

			// Deleting from wrong budget must fail with 404
			expect(() => service.deleteMapping(otherBudgetId, created.id)).toThrow(
				ImportServiceError,
			);
			try {
				service.deleteMapping(otherBudgetId, created.id);
			} catch (err) {
				expect((err as ImportServiceError).status).toBe(404);
			}

			// Deleting from owning budget succeeds
			service.deleteMapping(budgetId, created.id);
			expect(service.listMappings(budgetId)).toHaveLength(0);
		});

		it("persists optional originalStatement in saved CSV mappings and honors explicit columnMap overrides", () => {
			const saved = service.createMapping(budgetId, {
				name: "Custom Bank with Statement",
				fileType: "csv",
				columnMap: {
					date: "Posted",
					payee: "Clean Name",
					originalStatement: "Raw Descriptor",
					memo: "Note",
					amount: "Value",
				},
			});

			expect(saved.columnMap).toEqual({
				date: "Posted",
				payee: "Clean Name",
				originalStatement: "Raw Descriptor",
				memo: "Note",
				amount: "Value",
			});
			expect(service.listMappings(budgetId)[0]?.columnMap).toEqual(
				saved.columnMap,
			);

			const csv = [
				"Posted,Clean Name,Raw Descriptor,Note,Value",
				"2026-03-20,Corner Market,POS DEBIT CORNER MKT 881,Snacks,-14.25",
			].join("\n");

			const preview = service.preview(budgetId, {
				accountId,
				fileType: "csv",
				contents: csv,
				columnMap: saved.columnMap,
			});
			expect(preview.rows[0]).toMatchObject({
				date: "2026-03-20",
				payeeName: "Corner Market",
				originalStatement: "POS DEBIT CORNER MKT 881",
				memo: "Snacks",
				amount: -1425,
				status: "ready",
			});

			expect(
				service.commit(budgetId, {
					accountId,
					fileType: "csv",
					contents: csv,
					columnMap: saved.columnMap,
				}),
			).toEqual({
				importedCount: 1,
				duplicateCount: 0,
				invalidCount: 0,
			});

			expect(new TransactionService(db).list(budgetId).transactions).toEqual([
				expect.objectContaining({
					date: "2026-03-20",
					payeeName: "Corner Market",
					originalStatement: "POS DEBIT CORNER MKT 881",
					memo: "Snacks",
					amount: -1425,
				}),
			]);
		});
	});

	describe("CSV RFC 4180 parsing, date & amount parsing", () => {
		it("handles quoted fields, escaped quotes, embedded commas/newlines, and CRLF", () => {
			const csv = [
				"Date,Payee,Memo,Amount",
				'03/15/2026,"Joe\'s ""Best"", Cafe","Line 1\nLine 2",($12.34)',
				"2026/03/16,Trader Joe's,Groceries,-$45.67",
				'3/5/2026,Employer,Paycheck,"+$2,500.00"',
			].join("\r\n");

			const preview = service.preview(budgetId, {
				accountId,
				fileType: "csv",
				contents: csv,
			});

			expect(preview.columns).toEqual(["Date", "Payee", "Memo", "Amount"]);
			expect(preview.rows).toHaveLength(3);

			expect(preview.rows[0]).toMatchObject({
				rowNumber: 1,
				date: "2026-03-15",
				payeeName: 'Joe\'s "Best", Cafe',
				memo: "Line 1\nLine 2",
				amount: -1234,
				status: "ready",
				error: null,
			});
			expect(preview.rows[1]).toMatchObject({
				rowNumber: 2,
				date: "2026-03-16",
				payeeName: "Trader Joe's",
				amount: -4567,
				status: "ready",
			});
			expect(preview.rows[2]).toMatchObject({
				rowNumber: 3,
				date: "2026-03-05",
				payeeName: "Employer",
				amount: 250000,
				status: "ready",
			});
		});

		it("supports separate Inflow/Outflow (Credit/Debit) columns", () => {
			const csv = [
				"Transaction Date,Merchant,Note,Debit,Credit",
				"2026-03-10,Coffee Shop,Latte,$5.25,",
				'2026-03-11,Client Payment,Invoice #1,,"$1,200.50"',
				"2026-03-12,Refunded Item,,0.00,15.00",
				"2026-03-13,Bad Row,,not-a-number,",
			].join("\n");

			const preview = service.preview(budgetId, {
				accountId,
				fileType: "csv",
				contents: csv,
			});

			expect(preview.rows).toHaveLength(4);
			expect(preview.rows[0]).toMatchObject({
				date: "2026-03-10",
				payeeName: "Coffee Shop",
				memo: "Latte",
				amount: -525,
				status: "ready",
			});
			expect(preview.rows[1]).toMatchObject({
				date: "2026-03-11",
				payeeName: "Client Payment",
				amount: 120050,
				status: "ready",
			});
			expect(preview.rows[2]).toMatchObject({
				date: "2026-03-12",
				amount: 1500,
				status: "ready",
			});
			expect(preview.rows[3]).toMatchObject({
				status: "invalid",
			});
		});

		it("auto-detects YNAB Register CSV with UTF-8 BOM, $0.00 unused Outflow/Inflow cells, YNAB dates, and deduplicates on re-import", () => {
			const ynabCsv = `\uFEFF${[
				'"Account","Flag","Date","Payee","Category Group/Category","Category Group","Category","Memo","Outflow","Inflow","Cleared"',
				'"Checking","","03/15/2026","Trader Joe\'s","Everyday: Groceries","Everyday","Groceries","Weekly shop","$42.50","$0.00","Cleared"',
				'"Checking","Blue","2026-03-16","Employer","Inflow: Ready to Assign","Inflow","Ready to Assign","Paycheck","$0.00","$1,250.00","Reconciled"',
			].join("\r\n")}`;

			const preview1 = service.preview(budgetId, {
				accountId,
				fileType: "csv",
				contents: ynabCsv,
			});

			expect(preview1.detectedPreset).toBe("YNAB Register CSV");
			expect(preview1.columns).toEqual([
				"Account",
				"Flag",
				"Date",
				"Payee",
				"Category Group/Category",
				"Category Group",
				"Category",
				"Memo",
				"Outflow",
				"Inflow",
				"Cleared",
			]);
			expect(preview1.rows).toHaveLength(2);
			expect(preview1.rows[0]).toMatchObject({
				rowNumber: 1,
				date: "2026-03-15",
				payeeName: "Trader Joe's",
				memo: "Weekly shop",
				amount: -4250,
				status: "ready",
				error: null,
			});
			expect(preview1.rows[1]).toMatchObject({
				rowNumber: 2,
				date: "2026-03-16",
				payeeName: "Employer",
				memo: "Paycheck",
				amount: 125000,
				status: "ready",
				error: null,
			});

			const commit1 = service.commit(budgetId, {
				accountId,
				fileType: "csv",
				contents: ynabCsv,
			});
			expect(commit1).toEqual({
				importedCount: 2,
				duplicateCount: 0,
				invalidCount: 0,
			});

			const txs = new TransactionService(db).list(budgetId).transactions;
			expect(txs).toHaveLength(2);
			expect(txs.map((t) => ({ date: t.date, amount: t.amount }))).toEqual(
				expect.arrayContaining([
					{ date: "2026-03-15", amount: -4250 },
					{ date: "2026-03-16", amount: 125000 },
				]),
			);

			// Re-import deduplicates cleanly
			const preview2 = service.preview(budgetId, {
				accountId,
				fileType: "csv",
				contents: ynabCsv,
			});
			expect(preview2.detectedPreset).toBe("YNAB Register CSV");
			expect(preview2.rows.map((r) => r.status)).toEqual([
				"duplicate",
				"duplicate",
			]);

			const commit2 = service.commit(budgetId, {
				accountId,
				fileType: "csv",
				contents: ynabCsv,
			});
			expect(commit2).toEqual({
				importedCount: 0,
				duplicateCount: 2,
				invalidCount: 0,
			});

			// Non-YNAB CSV preview reports detectedPreset: null
			const genericPreview = service.preview(budgetId, {
				accountId,
				fileType: "csv",
				contents: "Date,Payee,Amount\n2026-03-20,Coffee,-4.75",
			});
			expect(genericPreview.detectedPreset).toBeNull();
		});

		it("parses YNAB currency-formatted Outflow/Inflow cells across all supported currencies and honors explicit columnMap overrides", () => {
			// Round-trip formatted positive, negative, and zero amounts across every curated currency
			for (const currency of CURATED_CURRENCIES) {
				expect(
					parseImportAmount(formatCurrency(0, currency), currency),
					`zero for ${currency}`,
				).toBe(0);
				expect(
					parseImportAmount(formatCurrency(12500, currency), currency),
					`positive for ${currency}`,
				).toBe(12500);
				expect(
					parseImportAmount(formatCurrency(-4250, currency), currency),
					`negative for ${currency}`,
				).toBe(-4250);
			}

			// Textual/narrow symbols used in YNAB currency settings (prefix & suffix)
			expect(parseImportAmount("CA$42.50", "CAD")).toBe(4250);
			expect(parseImportAmount("CA$0.00", "CAD")).toBe(0);
			expect(parseImportAmount("R$1,250.00", "BRL")).toBe(125000);
			expect(parseImportAmount("₩12,500", "KRW")).toBe(12500);
			expect(parseImportAmount("42.50 zł", "PLN")).toBe(4250);
			expect(parseImportAmount("1,234.56 kr", "SEK")).toBe(123456);
			expect(parseImportAmount("KD 1.250", "KWD")).toBe(1250);
			expect(parseImportAmount("R 42.50", "ZAR")).toBe(4250);
			expect(parseImportAmount("42.50 TL", "TRY")).toBe(4250);
			expect(parseImportAmount("42,50 грн.", "UAH")).toBe(4250);
			expect(parseImportAmount("Php 42.50", "PHP")).toBe(4250);
			expect(parseImportAmount("Rs. 1,23,456.78", "INR")).toBe(12345678);
			expect(parseImportAmount("RO 1.250", "OMR")).toBe(1250);
			expect(parseImportAmount("CHF 1'250.50", "CHF")).toBe(125050);

			// Locale-formatted comma-decimal and dot/space-grouped 0-decimal YNAB exports
			expect(parseImportAmount("42,50 €", "EUR")).toBe(4250);
			expect(parseImportAmount("0,00 €", "EUR")).toBe(0);
			expect(parseImportAmount("R$ 1.250,00", "BRL")).toBe(125000);
			expect(parseImportAmount("1 250,50 kr", "SEK")).toBe(125050);
			expect(parseImportAmount("R 42,50", "ZAR")).toBe(4250);
			expect(parseImportAmount("R 0,00", "ZAR")).toBe(0);
			expect(parseImportAmount("R 1 250,50", "ZAR")).toBe(125050);
			expect(parseImportAmount("1 250.50", "USD")).toBe(125050);
			expect(parseImportAmount("1 250 €", "EUR")).toBe(125000);
			expect(parseImportAmount("1 250 kr", "SEK")).toBe(125000);
			expect(parseImportAmount("¥1 250", "JPY")).toBe(1250);
			expect(parseImportAmount("$1.250", "CLP")).toBe(1250);
			expect(parseImportAmount("1.250 kr", "ISK")).toBe(1250);
			expect(parseImportAmount("25.000 ₫", "VND")).toBe(25000);
			expect(parseImportAmount("1.500.000", "EUR")).toBe(150000000);
			expect(parseImportAmount("R$ 1.500.000", "BRL")).toBe(150000000);
			expect(parseImportAmount("Rp 1.500.000", "IDR")).toBe(150000000);
			expect(parseImportAmount("1.500.000 Ft", "HUF")).toBe(150000000);
			expect(parseImportAmount("COL$ 1.500.000", "COP")).toBe(150000000);
			expect(parseImportAmount("CHF 1'250,50", "CHF")).toBe(125050);
			expect(parseImportAmount("CHF 42,50", "CHF")).toBe(4250);
			expect(parseImportAmount("1 250,50 $", "CAD")).toBe(125050);
			expect(parseImportAmount("42,50 $", "CAD")).toBe(4250);
			expect(parseImportAmount("0,00 $", "CAD")).toBe(0);

			// Rejects concatenated 3-letter word + scoped symbol, newlines, and tabs inside amounts
			expect(parseImportAmount("BARR100", "ZAR")).toBeNull();
			expect(parseImportAmount("WORKD100", "KWD")).toBeNull();
			expect(parseImportAmount("ZAR R 100", "ZAR")).toBe(10000);
			expect(parseImportAmount("1\n250.00", "USD")).toBeNull();
			expect(parseImportAmount("1\t250", "USD")).toBeNull();
			expect(parseImportAmount("1\n250,50", "EUR")).toBeNull();
			expect(parseImportAmount("1\t250,50", "EUR")).toBeNull();

			// Ambiguous bare textual currency abbreviations must be scoped to their matching currencyCode
			for (const mismatched of [
				"R42.50",
				"100 R",
				"RO 1.250",
				"KD 1.250",
				"BD 1.250",
				"JD 1.250",
				"DH 42.50",
				"SR 42.50",
				"42.50 TL",
				"RM 42.50",
				"Rp 15,000",
				"1,250 Ft",
				"1,234.56 kr",
			]) {
				expect(
					parseImportAmount(mismatched, "USD"),
					`expected "${mismatched}" to be rejected in USD`,
				).toBeNull();
				expect(
					parseImportAmount(mismatched, "EUR"),
					`expected "${mismatched}" to be rejected in EUR`,
				).toBeNull();
			}

			// YNAB Register CSV in CAD with CA$0.00 unused cells + manual columnMap override (Memo -> Category Group/Category)
			const cadBudgetId = generateId();
			const cadAccountId = generateId();
			const now = new Date();
			db.insert(schema.budget)
				.values({
					id: cadBudgetId,
					name: "CAD Budget",
					currency: "CAD",
					createdBy: userId,
					createdAt: now,
					updatedAt: now,
				})
				.run();
			db.insert(schema.financialAccount)
				.values({
					id: cadAccountId,
					budgetId: cadBudgetId,
					name: "Chequing",
					type: "checking",
					onBudget: true,
					closed: false,
					createdAt: now,
					updatedAt: now,
				})
				.run();

			const cadYnabCsv = [
				"Account,Flag,Date,Payee,Category Group/Category,Category Group,Category,Memo,Outflow,Inflow,Cleared",
				'Chequing,,03/15/2026,Tim Hortons,Everyday: Dining Out,Everyday,Dining Out,Morning coffee,"CA$6.75","CA$0.00",Cleared',
			].join("\n");

			const overriddenPreview = service.preview(cadBudgetId, {
				accountId: cadAccountId,
				fileType: "csv",
				contents: cadYnabCsv,
				columnMap: {
					date: "Date",
					payee: "Payee",
					memo: "Category Group/Category",
					outflow: "Outflow",
					inflow: "Inflow",
				},
			});

			expect(overriddenPreview.detectedPreset).toBe("YNAB Register CSV");
			expect(overriddenPreview.rows[0]).toMatchObject({
				date: "2026-03-15",
				payeeName: "Tim Hortons",
				memo: "Everyday: Dining Out",
				amount: -675,
				status: "ready",
			});

			const overriddenCommit = service.commit(cadBudgetId, {
				accountId: cadAccountId,
				fileType: "csv",
				contents: cadYnabCsv,
				columnMap: {
					date: "Date",
					payee: "Payee",
					memo: "Category Group/Category",
					outflow: "Outflow",
					inflow: "Inflow",
				},
			});
			expect(overriddenCommit).toEqual({
				importedCount: 1,
				duplicateCount: 0,
				invalidCount: 0,
			});
			expect(
				new TransactionService(db).list(cadBudgetId).transactions,
			).toMatchObject([
				{
					date: "2026-03-15",
					payeeName: "Tim Hortons",
					memo: "Everyday: Dining Out",
					amount: -675,
				},
			]);
		});

		it("uses budget currency minor-unit exponent (e.g. JPY = 0 decimals)", () => {
			const csv = 'Date,Payee,Amount\n2026-03-15,Ramen Shop,"-¥1,250"\n';
			const preview = service.preview(otherBudgetId, {
				accountId: otherAccountId,
				fileType: "csv",
				contents: csv,
			});
			expect(preview.rows[0].amount).toBe(-1250);
			expect(parseImportAmount("+$2,500.00", "USD")).toBe(250000);
			expect(parseImportAmount("1.250", "KWD")).toBe(1250);
			expect(parseImportAmount("abc123", "USD")).toBeNull();
			expect(parseImportDate("2026-02-30")).toBeNull();
			expect(parseCsv("\uFEFFa,b\n1,2\n")).toEqual([
				["a", "b"],
				["1", "2"],
			]);
		});

		it("rejects malformed CSV quoting with 400 and marks mismatched row widths as invalid", () => {
			const unterminatedCsv = [
				"Date,Payee,Amount",
				'2026-03-01,"Coffee Shop,-5.00',
				"2026-03-02,Bakery,-8.00",
			].join("\n");

			for (const badCsv of [
				unterminatedCsv,
				'Date,Payee,Amount\n2026-03-01,"Coffee"Shop,-5.00',
				'Date,Payee,Amount\n2026-03-01,Joe"s Cafe,-5.00',
			]) {
				try {
					service.preview(budgetId, {
						accountId,
						fileType: "csv",
						contents: badCsv,
					});
					expect.unreachable("Should have thrown 400 for malformed CSV");
				} catch (err) {
					expect(err).toBeInstanceOf(ImportServiceError);
					expect((err as ImportServiceError).status).toBe(400);
				}
			}

			const mismatchedCsv = [
				"Date,Payee,Amount",
				"2026-03-01,Valid Coffee,-5.00",
				"2026-03-02,Extra Col,-8.00,UNEXPECTED",
				"2026-03-03,-4.00",
			].join("\n");

			const preview = service.preview(budgetId, {
				accountId,
				fileType: "csv",
				contents: mismatchedCsv,
			});

			expect(preview.rows).toHaveLength(3);
			expect(preview.rows[0].status).toBe("ready");
			expect(preview.rows[1]).toMatchObject({
				rowNumber: 2,
				status: "invalid",
				date: null,
				amount: null,
				importId: null,
			});
			expect(preview.rows[1].error).toContain("expected 3 columns, found 4");
			expect(preview.rows[2]).toMatchObject({
				rowNumber: 3,
				status: "invalid",
				date: null,
				amount: null,
				importId: null,
			});
			expect(preview.rows[2].error).toContain("expected 3 columns, found 2");

			const commit = service.commit(budgetId, {
				accountId,
				fileType: "csv",
				contents: mismatchedCsv,
			});
			expect(commit).toEqual({
				importedCount: 1,
				duplicateCount: 0,
				invalidCount: 2,
			});
		});

		it("strictly validates amount sign, thousands grouping, and decimals", () => {
			expect(parseImportAmount("1,234.56", "USD")).toBe(123456);
			expect(parseImportAmount("($1,234.56)", "USD")).toBe(-123456);
			expect(parseImportAmount("$-12.34", "USD")).toBe(-1234);
			expect(parseImportAmount("USD -1,234.56", "USD")).toBe(-123456);
			expect(parseImportAmount("12.34 USD", "USD")).toBe(1234);

			// Invalid signs & sign + parentheses combinations
			for (const bad of [
				"--12",
				"++12",
				"+-12",
				"-+12",
				"(-12.34)",
				"(+12.34)",
				"-(12.34)",
				"($-12.34)",
				"-$ -12.34",
				"(12.34",
				"12.34)",
				// Invalid thousands grouping
				"12,34",
				"1,2345",
				"1234,567",
				"1,23.45",
				",123",
				"123,",
				"1,,234",
				// Multiple decimals / spaces inside digits
				"1.2.3",
				"12..34",
				"12 34",
			]) {
				expect(
					parseImportAmount(bad, "USD"),
					`expected ${bad} to be null`,
				).toBeNull();
			}

			const csv = [
				"Date,Payee,Amount",
				"2026-03-01,Bad Double Sign,--12",
				'2026-03-02,Bad Comma,"12,34"',
				"2026-03-03,Bad Parens Sign,(-10.00)",
				'2026-03-04,Good Amount,"1,234.56"',
			].join("\n");

			const preview = service.preview(budgetId, {
				accountId,
				fileType: "csv",
				contents: csv,
			});
			expect(preview.rows[0].status).toBe("invalid");
			expect(preview.rows[1].status).toBe("invalid");
			expect(preview.rows[2].status).toBe("invalid");
			expect(preview.rows[3]).toMatchObject({
				status: "ready",
				amount: 123456,
			});
		});
	});

	describe("identical rows vs re-import duplicates", () => {
		it("avoids pipe-delimiter collisions in fallback importId tuple encoding", () => {
			const csv = [
				"Date,Payee,Memo,Amount",
				"2026-03-10,A|B,C,-5.00",
				"2026-03-10,A,B|C,-5.00",
			].join("\n");

			const preview = service.preview(budgetId, {
				accountId,
				fileType: "csv",
				contents: csv,
			});

			expect(preview.rows).toHaveLength(2);
			expect(preview.rows[0].status).toBe("ready");
			expect(preview.rows[1].status).toBe("ready");
			expect(preview.rows[0].importId).toMatch(/^csv:[0-9a-f]{16}:1$/);
			expect(preview.rows[1].importId).toMatch(/^csv:[0-9a-f]{16}:1$/);
			expect(preview.rows[0].importId).not.toBe(preview.rows[1].importId);

			const commit = service.commit(budgetId, {
				accountId,
				fileType: "csv",
				contents: csv,
			});
			expect(commit).toEqual({
				importedCount: 2,
				duplicateCount: 0,
				invalidCount: 0,
			});
		});
		it("imports two identical CSV rows on first commit and marks both as duplicates on re-import", () => {
			const csv = [
				"Date,Payee,Memo,Amount",
				"2026-03-10,Coffee Shop,Espresso,-4.50",
				"2026-03-10,Coffee Shop,Espresso,-4.50",
			].join("\n");

			const preview1 = service.preview(budgetId, {
				accountId,
				fileType: "csv",
				contents: csv,
			});
			expect(preview1.rows[0].status).toBe("ready");
			expect(preview1.rows[1].status).toBe("ready");
			expect(preview1.rows[0].importId).toMatch(/^csv:[0-9a-f]+:1$/);
			expect(preview1.rows[1].importId).toMatch(/^csv:[0-9a-f]+:2$/);
			expect(preview1.rows[0].importId).not.toBe(preview1.rows[1].importId);

			const commit1 = service.commit(budgetId, {
				accountId,
				fileType: "csv",
				contents: csv,
			});
			expect(commit1).toEqual({
				importedCount: 2,
				duplicateCount: 0,
				invalidCount: 0,
			});

			// Re-importing the exact same file detects both as duplicates
			const preview2 = service.preview(budgetId, {
				accountId,
				fileType: "csv",
				contents: csv,
			});
			expect(preview2.rows[0].status).toBe("duplicate");
			expect(preview2.rows[1].status).toBe("duplicate");

			const commit2 = service.commit(budgetId, {
				accountId,
				fileType: "csv",
				contents: csv,
			});
			expect(commit2).toEqual({
				importedCount: 0,
				duplicateCount: 2,
				invalidCount: 0,
			});

			const txs = db.select().from(schema.transaction).all();
			expect(txs).toHaveLength(2);
		});
	});

	describe("OFX/QFX parsing and FITID idempotency", () => {
		it("parses SGML and XML OFX blocks case-insensitively and enforces FITID idempotency", () => {
			const ofx = `
OFXHEADER:100
<OFX>
  <BANKMSGSRSV1>
    <STMTTRNRS>
      <STMTRS>
        <BANKTRANLIST>
          <STMTTRN>
            <TRNTYPE>DEBIT
            <DTPOSTED>20260315120000[-5:EST]
            <TRNAMT>-42.50
            <FITID>TXN-001
            <NAME>Corner &amp; Market
            <MEMO>Weekly snacks
          </STMTTRN>
          <stmttrn>
            <dtposted>20260316</dtposted>
            <trnamt>100.00</trnamt>
            <fitid>TXN-002</fitid>
            <name>Refund Co</name>
          </stmttrn>
          <STMTTRN>
            <DTPOSTED>20260316</DTPOSTED>
            <TRNAMT>100.00</TRNAMT>
            <FITID>TXN-002</FITID>
            <NAME>Duplicate In Same File</NAME>
          </STMTTRN>
        </BANKTRANLIST>
      </STMTRS>
    </STMTTRNRS>
  </BANKMSGSRSV1>
</OFX>`;

			const preview = service.preview(budgetId, {
				accountId,
				fileType: "ofx",
				contents: ofx,
			});

			expect(preview.rows).toHaveLength(3);
			expect(preview.rows[0]).toMatchObject({
				date: "2026-03-15",
				amount: -4250,
				payeeName: "Corner & Market",
				memo: "Weekly snacks",
				importId: "ofx:TXN-001",
				status: "ready",
			});
			expect(preview.rows[1]).toMatchObject({
				date: "2026-03-16",
				amount: 10000,
				payeeName: "Refund Co",
				importId: "ofx:TXN-002",
				status: "ready",
			});
			expect(preview.rows[2]).toMatchObject({
				importId: "ofx:TXN-002",
				status: "duplicate",
			});

			const commit1 = service.commit(budgetId, {
				accountId,
				fileType: "ofx",
				contents: ofx,
			});
			expect(commit1).toEqual({
				importedCount: 2,
				duplicateCount: 1,
				invalidCount: 0,
			});

			// Second commit is fully idempotent
			const commit2 = service.commit(budgetId, {
				accountId,
				fileType: "ofx",
				contents: ofx,
			});
			expect(commit2).toEqual({
				importedCount: 0,
				duplicateCount: 3,
				invalidCount: 0,
			});
		});

		it("supports multiline OFX XML tag values and single-pass entity decoding", () => {
			const ofx = `<?xml version="1.0" encoding="UTF-8"?>
<OFX>
  <BANKMSGSRSV1>
    <STMTTRNRS>
      <STMTRS>
        <BANKTRANLIST>
          <STMTTRN>
            <DTPOSTED>
              20260320
            </DTPOSTED>
            <TRNAMT>
              -19.95
            </TRNAMT>
            <FITID>XML-MULTI-1</FITID>
            <NAME>Books &amp;lt;More&amp;gt; &#39;Shop&apos;</NAME>
            <MEMO>Line 1
Line 2 &amp;#39;literal&amp;#39;</MEMO>
          </STMTTRN>
        </BANKTRANLIST>
      </STMTRS>
    </STMTTRNRS>
  </BANKMSGSRSV1>
</OFX>`;

			const preview = service.preview(budgetId, {
				accountId,
				fileType: "ofx",
				contents: ofx,
			});

			expect(preview.rows).toHaveLength(1);
			expect(preview.rows[0]).toMatchObject({
				date: "2026-03-20",
				amount: -1995,
				payeeName: "Books &lt;More&gt; 'Shop'",
				memo: "Line 1\nLine 2 &#39;literal&#39;",
				importId: "ofx:XML-MULTI-1",
				status: "ready",
			});
		});
	});

	describe("commit semantics: payees, autoCategoryId, flags", () => {
		it("reuses payees case-insensitively, applies autoCategoryId, and sets needs_review/uncleared/normal for CSV imports", () => {
			const existingPayeeId = generateId();
			db.insert(schema.payee)
				.values({
					id: existingPayeeId,
					budgetId,
					name: "Trader Joe's",
					autoCategoryId: groceriesCategoryId,
					createdAt: new Date(),
					updatedAt: new Date(),
				})
				.run();

			const csv = [
				"Date,Payee,Amount",
				"2026-03-10,trader joe's,-55.00",
				"2026-03-11,New Bakery,-12.00",
				"2026-03-12,NEW BAKERY,-8.00",
				"invalid-date,Ignored,-10.00",
			].join("\n");

			const result = service.commit(budgetId, {
				accountId,
				fileType: "csv",
				contents: csv,
			});

			expect(result).toEqual({
				importedCount: 3,
				duplicateCount: 0,
				invalidCount: 1,
			});

			const payees = db.select().from(schema.payee).all();
			expect(payees).toHaveLength(2); // existing + 1 deduplicated "New Bakery"

			const txs = db.select().from(schema.transaction).all();
			expect(txs).toHaveLength(3);

			const tjTx = txs.find((t) => t.amount === -5500);
			expect(tjTx).toBeDefined();
			expect(tjTx?.payeeId).toBe(existingPayeeId);
			expect(tjTx?.categoryId).toBe(groceriesCategoryId);
			expect(tjTx?.reviewStatus).toBe("needs_review");
			expect(tjTx?.reviewerId).toBeNull();
			expect(tjTx?.reviewNote).toBeNull();
			expect(tjTx?.cleared).toBe(false);
			expect(tjTx?.entryKind).toBe("normal");
			expect(tjTx?.importId).toBeTruthy();

			const bakeryTxs = txs.filter((t) => t.payeeId !== existingPayeeId);
			expect(bakeryTxs).toHaveLength(2);
			expect(bakeryTxs[0].payeeId).toBe(bakeryTxs[1].payeeId);
			expect(bakeryTxs[0].categoryId).toBeNull();
			expect(bakeryTxs[0].reviewStatus).toBe("needs_review");
			expect(bakeryTxs[1].reviewStatus).toBe("needs_review");
		});

		it.each([
			["always", true],
			["auto_learn", true],
			["off", false],
		] as const)(
			"imports a row for a Costco in %s mode with its category applied: %s",
			(mode, categorized) => {
				db.insert(schema.payee)
					.values({
						id: "costco",
						budgetId,
						name: "Costco",
						autoCategoryId: groceriesCategoryId,
						autoCategoryMode: mode,
						createdAt: new Date(),
						updatedAt: new Date(),
					})
					.run();

				service.commit(budgetId, {
					accountId,
					fileType: "csv",
					contents: "Date,Payee,Amount\n2026-03-10,COSTCO,-55.00",
				});

				expect(db.select().from(schema.transaction).all()).toEqual([
					expect.objectContaining({
						payeeId: "costco",
						categoryId: categorized ? groceriesCategoryId : null,
					}),
				]);
			},
		);

		it("creates OFX imported transactions with reviewStatus needs_review", () => {
			const ofx = `
<OFX>
	<BANKMSGSRSV1>
		<STMTTRNRS>
			<STMTRS>
				<BANKTRANLIST>
					<STMTTRN>
						<DTPOSTED>20260320120000</DTPOSTED>
						<TRNAMT>-42.50</TRNAMT>
						<FITID>OFX-REVIEW-1</FITID>
						<NAME>Corner Cafe</NAME>
						<MEMO>Lunch</MEMO>
					</STMTTRN>
				</BANKTRANLIST>
			</STMTRS>
		</STMTTRNRS>
	</BANKMSGSRSV1>
</OFX>`;

			const result = service.commit(budgetId, {
				accountId,
				fileType: "ofx",
				contents: ofx,
			});

			expect(result).toEqual({
				importedCount: 1,
				duplicateCount: 0,
				invalidCount: 0,
			});

			const txs = db.select().from(schema.transaction).all();
			expect(txs).toHaveLength(1);
			expect(txs[0]).toMatchObject({
				amount: -4250,
				date: "2026-03-20",
				reviewStatus: "needs_review",
				reviewerId: null,
				reviewNote: null,
				cleared: false,
				reconciled: false,
				entryKind: "normal",
			});
		});

		it("populates immutable originalStatement on CSV and OFX imports independently of resolved Payee name across both budget modes", () => {
			const existingPayeeId = generateId();
			db.insert(schema.payee)
				.values({
					id: existingPayeeId,
					budgetId,
					name: "Trader Joe's",
					autoCategoryId: groceriesCategoryId,
					createdAt: new Date(),
					updatedAt: new Date(),
				})
				.run();

			// CSV import: case-insensitive match against existing Payee, memo-only fallback, and blank statement
			const csv = [
				"Date,Description,Memo,Amount",
				"2026-03-10,trader joe's,Weekly groceries,-55.00",
				"2026-03-11,,ATM WITHDRAWAL #04,-40.00",
				"2026-03-12,,,-10.00",
			].join("\n");

			const csvPreview = service.preview(budgetId, {
				accountId,
				fileType: "csv",
				contents: csv,
			});
			expect(csvPreview.rows[0].originalStatement).toBe("trader joe's");
			expect(csvPreview.rows[1].originalStatement).toBe("ATM WITHDRAWAL #04");
			expect(csvPreview.rows[2].originalStatement).toBeNull();

			service.commit(budgetId, {
				accountId,
				fileType: "csv",
				contents: csv,
			});

			// OFX import: raw NAME independent of existing Payee casing, plus MEMO fallback when NAME is omitted
			const ofx = `
OFXHEADER:100
<OFX>
  <BANKMSGSRSV1>
    <STMTTRNRS>
      <STMTRS>
        <BANKTRANLIST>
          <STMTTRN>
            <DTPOSTED>20260315
            <TRNAMT>-24.75
            <FITID>OFX-ORIG-1
            <NAME>TRADER JOE&apos;S
            <MEMO>DEBIT CARD PURCHASE
          </STMTTRN>
          <STMTTRN>
            <DTPOSTED>20260316
            <TRNAMT>-100.00
            <FITID>OFX-ORIG-2
            <MEMO>CHECK #1042
          </STMTTRN>
          <STMTTRN>
            <DTPOSTED>20260317
            <TRNAMT>-5.00
            <FITID>OFX-ORIG-3
          </STMTTRN>
        </BANKTRANLIST>
      </STMTRS>
    </STMTTRNRS>
  </BANKMSGSRSV1>
</OFX>`;

			const ofxPreview = service.preview(budgetId, {
				accountId,
				fileType: "ofx",
				contents: ofx,
			});
			expect(ofxPreview.rows[0].originalStatement).toBe("TRADER JOE'S");
			expect(ofxPreview.rows[1].originalStatement).toBe("CHECK #1042");
			expect(ofxPreview.rows[2].originalStatement).toBeNull();

			service.commit(budgetId, {
				accountId,
				fileType: "ofx",
				contents: ofx,
			});

			const txService = new TransactionService(db);
			const payeeService = new PayeeService(db);
			const imported = txService.list(budgetId).transactions;
			const byAmount = new Map(imported.map((t) => [t.amount, t]));

			// CSV matched existing "Trader Joe's" Payee, but preserved raw "trader joe's"
			const csvTj = byAmount.get(-5500);
			if (!csvTj) throw new Error("Expected CSV Trader Joe's transaction");
			expect(csvTj).toMatchObject({
				payeeId: existingPayeeId,
				payeeName: "Trader Joe's",
				originalStatement: "trader joe's",
			});
			expect(byAmount.get(-4000)?.originalStatement).toBe("ATM WITHDRAWAL #04");
			expect(byAmount.get(-1000)?.originalStatement).toBeNull();

			// OFX matched existing "Trader Joe's" Payee, but preserved raw "TRADER JOE'S"
			const ofxTj = byAmount.get(-2475);
			if (!ofxTj) throw new Error("Expected OFX Trader Joe's transaction");
			expect(ofxTj).toMatchObject({
				payeeId: existingPayeeId,
				payeeName: "Trader Joe's",
				originalStatement: "TRADER JOE'S",
			});
			expect(byAmount.get(-10000)?.originalStatement).toBe("CHECK #1042");
			expect(byAmount.get(-500)?.originalStatement).toBeNull();

			// Renaming the Payee entity or changing the transaction's Payee never modifies originalStatement
			payeeService.update(
				budgetId,
				existingPayeeId,
				{ name: "TJ Groceries" },
				"owner",
			);
			const renamedTx = txService.update(budgetId, csvTj.id, {
				payeeName: "Neighborhood Market",
				memo: "Cleaned memo",
			});
			expect(renamedTx).toMatchObject({
				payeeName: "Neighborhood Market",
				memo: "Cleaned memo",
				originalStatement: "trader joe's",
			});
			expect(txService.getById(budgetId, ofxTj.id)).toMatchObject({
				payeeName: "TJ Groceries",
				originalStatement: "TRADER JOE'S",
			});

			// Register search still finds both via originalStatement
			expect(
				txService
					.list(budgetId, { search: "trader joe's" })
					.transactions.map((t) => t.id),
			).toEqual(expect.arrayContaining([csvTj.id, ofxTj.id]));

			// Forecast Mode budget populates originalStatement identically
			const forecastBudgetId = generateId();
			const forecastAccountId = generateId();
			const now = new Date();
			db.insert(schema.budget)
				.values({
					id: forecastBudgetId,
					name: "Forecast Budget",
					currency: "USD",
					mode: "forecast",
					createdBy: userId,
					createdAt: now,
					updatedAt: now,
				})
				.run();
			db.insert(schema.financialAccount)
				.values({
					id: forecastAccountId,
					budgetId: forecastBudgetId,
					name: "Checking",
					type: "checking",
					onBudget: true,
					closed: false,
					createdAt: now,
					updatedAt: now,
				})
				.run();

			service.commit(forecastBudgetId, {
				accountId: forecastAccountId,
				fileType: "csv",
				contents: "Date,Description,Amount\n2026-03-18,AMZN MKTP US*991,-19.99",
			});
			const forecastImported = txService.list(forecastBudgetId).transactions[0];
			expect(forecastImported).toMatchObject({
				payeeName: "AMZN MKTP US*991",
				originalStatement: "AMZN MKTP US*991",
			});
			expect(
				txService.update(forecastBudgetId, forecastImported.id, {
					payeeName: "Amazon",
				}),
			).toMatchObject({
				payeeName: "Amazon",
				originalStatement: "AMZN MKTP US*991",
			});
		});

		it("auto-detects Monarch Transactions CSV (with and without Owner/Hidden/Id), preserves Original Statement verbatim, and skips duplicates on re-import", () => {
			const txService = new TransactionService(db);
			const monarchWithIdCsv = [
				"Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Hidden,Id",
				'2026-03-10,Blue Bottle Coffee,Coffee Shops,Checking,SQ *BLUE BOTTLE COFFEE 042,Morning latte,-6.50,"coffee,work",Shared,False,monarch-tx-101',
				'03/11/2026,Acme Payroll,Paychecks,Checking,ACH CREDIT ACME CORP PAYROLL,March salary,"+$2,500.00",,Alex,False,monarch-tx-102',
				"2026-03-12,Cash Tip,Dining Out,Checking,,Left on table,-5.00,,Shared,False,monarch-tx-103",
			].join("\n");

			const previewWithId = service.preview(budgetId, {
				accountId,
				fileType: "csv",
				contents: monarchWithIdCsv,
			});

			expect(previewWithId.rows).toEqual([
				{
					rowNumber: 1,
					date: "2026-03-10",
					amount: -650,
					payeeName: "Blue Bottle Coffee",
					originalStatement: "SQ *BLUE BOTTLE COFFEE 042",
					memo: "Morning latte",
					importId: "csv:monarch-tx-101",
					status: "ready",
					error: null,
				},
				{
					rowNumber: 2,
					date: "2026-03-11",
					amount: 250000,
					payeeName: "Acme Payroll",
					originalStatement: "ACH CREDIT ACME CORP PAYROLL",
					memo: "March salary",
					importId: "csv:monarch-tx-102",
					status: "ready",
					error: null,
				},
				{
					rowNumber: 3,
					date: "2026-03-12",
					amount: -500,
					payeeName: "Cash Tip",
					originalStatement: "Cash Tip",
					memo: "Left on table",
					importId: "csv:monarch-tx-103",
					status: "ready",
					error: null,
				},
			]);

			expect(
				service.commit(budgetId, {
					accountId,
					fileType: "csv",
					contents: monarchWithIdCsv,
				}),
			).toEqual({
				importedCount: 3,
				duplicateCount: 0,
				invalidCount: 0,
			});

			const committed = txService.list(budgetId).transactions;
			const coffeeTx = committed.find((t) => t.amount === -650);
			const payrollTx = committed.find((t) => t.amount === 250000);
			const tipTx = committed.find((t) => t.amount === -500);

			expect(coffeeTx).toMatchObject({
				date: "2026-03-10",
				payeeName: "Blue Bottle Coffee",
				originalStatement: "SQ *BLUE BOTTLE COFFEE 042",
				memo: "Morning latte",
			});
			expect(payrollTx).toMatchObject({
				date: "2026-03-11",
				payeeName: "Acme Payroll",
				originalStatement: "ACH CREDIT ACME CORP PAYROLL",
				memo: "March salary",
			});
			expect(tipTx).toMatchObject({
				date: "2026-03-12",
				payeeName: "Cash Tip",
				originalStatement: "Cash Tip",
				memo: "Left on table",
			});

			// Renaming the transaction Payee keeps Monarch's Original Statement immutable
			if (!coffeeTx) throw new Error("Expected coffee transaction");
			expect(
				txService.update(budgetId, coffeeTx.id, {
					payeeName: "Blue Bottle",
				}),
			).toMatchObject({
				payeeName: "Blue Bottle",
				originalStatement: "SQ *BLUE BOTTLE COFFEE 042",
			});

			// Re-importing the same Monarch CSV (plus one new incremental row) skips existing Ids
			const incrementalWithIdCsv = [
				monarchWithIdCsv,
				"2026-03-14,Trader Joe's,Groceries,Checking,TRADER JOE'S #124 QPS,Produce,-42.15,groceries,Shared,False,monarch-tx-104",
			].join("\n");

			const rePreviewWithId = service.preview(budgetId, {
				accountId,
				fileType: "csv",
				contents: incrementalWithIdCsv,
			});
			expect(rePreviewWithId.rows.map((r) => r.status)).toEqual([
				"duplicate",
				"duplicate",
				"duplicate",
				"ready",
			]);

			expect(
				service.commit(budgetId, {
					accountId,
					fileType: "csv",
					contents: incrementalWithIdCsv,
				}),
			).toEqual({
				importedCount: 1,
				duplicateCount: 3,
				invalidCount: 0,
			});

			// 8-column Monarch CSV without Owner/Hidden/Id uses deterministic hash fallback for deduplication
			const monarchWithoutIdCsv = [
				"Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags",
				"2026-03-15,Whole Foods,Groceries,Checking,WHOLEFDS MKT #10244,Dinner items,-68.90,food",
			].join("\n");

			const previewWithoutId = service.preview(budgetId, {
				accountId,
				fileType: "csv",
				contents: monarchWithoutIdCsv,
			});
			expect(previewWithoutId.rows).toEqual([
				expect.objectContaining({
					date: "2026-03-15",
					amount: -6890,
					payeeName: "Whole Foods",
					originalStatement: "WHOLEFDS MKT #10244",
					memo: "Dinner items",
					importId: expect.stringMatching(/^csv:[0-9a-f]{16}:1$/),
					status: "ready",
				}),
			]);

			expect(
				service.commit(budgetId, {
					accountId,
					fileType: "csv",
					contents: monarchWithoutIdCsv,
				}),
			).toEqual({
				importedCount: 1,
				duplicateCount: 0,
				invalidCount: 0,
			});

			expect(
				service.commit(budgetId, {
					accountId,
					fileType: "csv",
					contents: monarchWithoutIdCsv,
				}),
			).toEqual({
				importedCount: 0,
				duplicateCount: 1,
				invalidCount: 0,
			});
		});
	});

	describe("validation & error handling", () => {
		it("rejects files exceeding 5MB with 400", () => {
			const oversized = "a".repeat(MAX_IMPORT_BYTES + 1);
			expect(() =>
				service.preview(budgetId, {
					accountId,
					fileType: "csv",
					contents: oversized,
				}),
			).toThrow(ImportServiceError);
			try {
				service.preview(budgetId, {
					accountId,
					fileType: "csv",
					contents: oversized,
				});
			} catch (err) {
				expect((err as ImportServiceError).status).toBe(400);
			}
		});

		it("rejects CSV files with more than 5000 logical data rows including empty rows with 400", () => {
			const lines = ["Date,Payee,Amount"];
			for (let i = 0; i < MAX_IMPORT_ROWS + 1; i++) {
				lines.push("2026-03-01,Test,-1.00");
			}
			const contents = lines.join("\n");

			try {
				service.preview(budgetId, {
					accountId,
					fileType: "csv",
					contents,
				});
				expect.unreachable("Should have thrown 400");
			} catch (err) {
				expect(err).toBeInstanceOf(ImportServiceError);
				expect((err as ImportServiceError).status).toBe(400);
			}

			// Blank/empty rows must count toward the 5000-row cap and fail fast
			const blankLinesCsv = `Date,Payee,Amount\n${"\n".repeat(MAX_IMPORT_ROWS + 1)}`;
			try {
				service.preview(budgetId, {
					accountId,
					fileType: "csv",
					contents: blankLinesCsv,
				});
				expect.unreachable("Should have thrown 400 for >5000 blank rows");
			} catch (err) {
				expect(err).toBeInstanceOf(ImportServiceError);
				expect((err as ImportServiceError).status).toBe(400);
			}

			// OFX > 5000 STMTTRN blocks must also fail fast with 400
			const ofxBlocks =
				"<STMTTRN><DTPOSTED>20260301<TRNAMT>-1.00</STMTTRN>".repeat(
					MAX_IMPORT_ROWS + 1,
				);
			try {
				service.preview(budgetId, {
					accountId,
					fileType: "ofx",
					contents: `<OFX><BANKTRANLIST>${ofxBlocks}</BANKTRANLIST></OFX>`,
				});
				expect.unreachable("Should have thrown 400 for >5000 OFX rows");
			} catch (err) {
				expect(err).toBeInstanceOf(ImportServiceError);
				expect((err as ImportServiceError).status).toBe(400);
			}
		});

		it("enforces bounded JSON request body size and rejects null/non-object JSON payloads", async () => {
			// Oversized Content-Length header rejected with 413 before reading body
			const headerOversizedReq = new Request("http://localhost/preview", {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"Content-Length": String(MAX_IMPORT_REQUEST_BYTES + 1),
				},
				body: "{}",
			});
			await expect(
				readBoundedJsonObject(headerOversizedReq, MAX_IMPORT_REQUEST_BYTES),
			).rejects.toMatchObject({
				name: "ImportServiceError",
				status: 413,
			});

			// Oversized streamed body without Content-Length rejected with 413
			const chunkedOversizedReq = new Request("http://localhost/preview", {
				method: "POST",
				body: new ReadableStream({
					start(controller) {
						controller.enqueue(new TextEncoder().encode("x".repeat(2048)));
						controller.close();
					},
				}),
			});
			await expect(
				readBoundedJsonObject(chunkedOversizedReq, 1024),
			).rejects.toMatchObject({
				name: "ImportServiceError",
				status: 413,
			});

			// Reject JSON null, arrays, primitives, and malformed JSON with 400
			for (const raw of ["null", "[]", '"hello"', "123", "true", "{not-json"]) {
				const req = new Request("http://localhost/preview", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: raw,
				});
				await expect(readBoundedJsonObject(req)).rejects.toMatchObject({
					name: "ImportServiceError",
					status: 400,
				});
			}

			// Accepts valid plain object
			const validReq = new Request("http://localhost/preview", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ accountId: "acc_1" }),
			});
			await expect(readBoundedJsonObject(validReq)).resolves.toEqual({
				accountId: "acc_1",
			});
		});

		it("rechecks account open/ownership inside immediate commit transaction", () => {
			const originalTx = db.transaction.bind(db);

			// Case 1: account closed concurrently right before tx body executes -> 409
			const closeSpy = vi.spyOn(db, "transaction").mockImplementation(((
				callback: Parameters<typeof db.transaction>[0],
				config?: Parameters<typeof db.transaction>[1],
			) => {
				expect(config).toEqual({ behavior: "immediate" });
				db.update(schema.financialAccount)
					.set({ closed: true })
					.where(eq(schema.financialAccount.id, accountId))
					.run();
				return originalTx(callback, config);
			}) as typeof db.transaction);

			try {
				service.commit(budgetId, {
					accountId,
					fileType: "csv",
					contents: "Date,Payee,Amount\n2026-03-01,Coffee,-5.00",
				});
				expect.unreachable("Should have thrown 409 inside immediate tx");
			} catch (err) {
				expect(err).toBeInstanceOf(ImportServiceError);
				expect((err as ImportServiceError).status).toBe(409);
			} finally {
				closeSpy.mockRestore();
			}

			// Re-open account, then simulate concurrent deletion right before tx body -> 404
			db.update(schema.financialAccount)
				.set({ closed: false })
				.where(eq(schema.financialAccount.id, accountId))
				.run();

			const deleteSpy = vi.spyOn(db, "transaction").mockImplementation(((
				callback: Parameters<typeof db.transaction>[0],
				config?: Parameters<typeof db.transaction>[1],
			) => {
				expect(config).toEqual({ behavior: "immediate" });
				db.delete(schema.financialAccount)
					.where(eq(schema.financialAccount.id, accountId))
					.run();
				return originalTx(callback, config);
			}) as typeof db.transaction);

			try {
				service.commit(budgetId, {
					accountId,
					fileType: "csv",
					contents: "Date,Payee,Amount\n2026-03-01,Coffee,-5.00",
				});
				expect.unreachable("Should have thrown 404 inside immediate tx");
			} catch (err) {
				expect(err).toBeInstanceOf(ImportServiceError);
				expect((err as ImportServiceError).status).toBe(404);
			} finally {
				deleteSpy.mockRestore();
			}

			expect(db.select().from(schema.transaction).all()).toHaveLength(0);
		});

		it("rolls back all inserted payees and transactions on mid-commit DB failure", () => {
			db.run(sql`
				CREATE TRIGGER fail_second_import_tx
				BEFORE INSERT ON "transaction"
				WHEN (SELECT COUNT(*) FROM "transaction") >= 1
				BEGIN
					SELECT RAISE(ABORT, 'simulated mid-commit failure');
				END
			`);

			const csv = [
				"Date,Payee,Amount",
				"2026-03-01,Atomic Payee One,-10.00",
				"2026-03-02,Atomic Payee Two,-20.00",
			].join("\n");

			expect(() =>
				service.commit(budgetId, {
					accountId,
					fileType: "csv",
					contents: csv,
				}),
			).toThrow(/simulated mid-commit failure/);

			// Full rollback: neither first transaction nor first newly created payee persisted
			expect(db.select().from(schema.transaction).all()).toHaveLength(0);
			expect(db.select().from(schema.payee).all()).toHaveLength(0);
		});

		it("rejects commit into a closed account with 409", () => {
			try {
				service.commit(budgetId, {
					accountId: closedAccountId,
					fileType: "csv",
					contents: "Date,Payee,Amount\n2026-03-01,Coffee,-5.00",
				});
				expect.unreachable("Should have thrown 409");
			} catch (err) {
				expect(err).toBeInstanceOf(ImportServiceError);
				expect((err as ImportServiceError).status).toBe(409);
			}
		});

		it("rejects cross-budget accountId with 404 on preview and commit", () => {
			for (const fn of [
				() =>
					service.preview(budgetId, {
						accountId: otherAccountId,
						fileType: "csv",
						contents: "Date,Amount\n2026-03-01,-5.00",
					}),
				() =>
					service.commit(budgetId, {
						accountId: otherAccountId,
						fileType: "csv",
						contents: "Date,Amount\n2026-03-01,-5.00",
					}),
			]) {
				try {
					fn();
					expect.unreachable("Should have thrown 404");
				} catch (err) {
					expect(err).toBeInstanceOf(ImportServiceError);
					expect((err as ImportServiceError).status).toBe(404);
				}
			}
		});
	});
});
