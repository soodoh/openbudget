import { describe, expect, it } from "vitest";
import {
	buildEffectiveCsvColumnMap,
	detectCsvColumns,
	extractCsvHeaders,
	inferCsvAmountMode,
	isCsvColumnMappingCustomized,
} from "@/lib/csv-import";

describe("detectCsvColumns", () => {
	it("detects the YNAB Register CSV preset and maps Date, Payee, Memo, Outflow, and Inflow in split mode", () => {
		const columns = [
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
		];

		expect(detectCsvColumns(columns)).toEqual({
			preset: "YNAB Register CSV",
			amountMode: "split",
			columnMap: {
				date: "Date",
				payee: "Payee",
				memo: "Memo",
				outflow: "Outflow",
				inflow: "Inflow",
			},
		});
	});

	it("recognizes YNAB Register CSV header variants and extracts quoted BOM headers cleanly", () => {
		const rawYnabHeaderOnly =
			'\uFEFF"Account","Flag","Date","Payee","Category Group/Category","Memo","Outflow","Inflow","Cleared"';
		const extracted = extractCsvHeaders(rawYnabHeaderOnly);

		expect(extracted).toEqual([
			"Account",
			"Flag",
			"Date",
			"Payee",
			"Category Group/Category",
			"Memo",
			"Outflow",
			"Inflow",
			"Cleared",
		]);
		expect(detectCsvColumns(extracted).preset).toBe("YNAB Register CSV");

		// Variant with split Category Group + Category without combined column
		expect(
			detectCsvColumns([
				"account",
				"flag",
				"date",
				"payee",
				"category group",
				"category",
				"memo",
				"outflow",
				"inflow",
				"cleared",
			]),
		).toEqual({
			preset: "YNAB Register CSV",
			amountMode: "split",
			columnMap: {
				date: "date",
				payee: "payee",
				memo: "memo",
				outflow: "outflow",
				inflow: "inflow",
			},
		});
	});

	it("detects Monarch Money Transactions CSV headers without optional Owner/Hidden/Id", () => {
		const columns = extractCsvHeaders(
			"Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags\n2026-03-10,Blue Bottle,Coffee Shops,Checking,SQ *BLUE BOTTLE 042,Morning latte,-6.50,coffee",
		);

		expect(detectCsvColumns(columns)).toEqual({
			preset: "Monarch Money",
			amountMode: "single",
			columnMap: {
				date: "Date",
				payee: "Merchant",
				originalStatement: "Original Statement",
				memo: "Notes",
				amount: "Amount",
			},
		});
	});

	it("detects Monarch Money Transactions CSV headers with Owner, Hidden, and Id", () => {
		const columns = [
			"Date",
			"Merchant",
			"Category",
			"Account",
			"Original Statement",
			"Notes",
			"Amount",
			"Tags",
			"Owner",
			"Hidden",
			"Id",
		];

		expect(detectCsvColumns(columns)).toEqual({
			preset: "Monarch Money",
			amountMode: "single",
			columnMap: {
				date: "Date",
				payee: "Merchant",
				originalStatement: "Original Statement",
				memo: "Notes",
				amount: "Amount",
				importId: "Id",
			},
		});
	});

	it("preserves original header casing when recognizing reordered or differently cased Monarch headers", () => {
		const columns = [
			"ID",
			"date",
			"amount",
			"merchant",
			"original_statement",
			"notes",
			"category",
			"account",
			"tags",
		];

		expect(detectCsvColumns(columns)).toEqual({
			preset: "Monarch Money",
			amountMode: "single",
			columnMap: {
				date: "date",
				payee: "merchant",
				originalStatement: "original_statement",
				memo: "notes",
				amount: "amount",
				importId: "ID",
			},
		});
	});

	it("leaves preset null for generic single-amount and split Inflow/Outflow bank CSVs", () => {
		expect(
			detectCsvColumns(["Posting Date", "Description", "Memo", "Amount"]),
		).toEqual({
			preset: null,
			amountMode: "single",
			columnMap: {
				date: "Posting Date",
				payee: "Description",
				memo: "Memo",
				amount: "Amount",
			},
		});

		expect(
			detectCsvColumns(["Date", "Payee", "Memo", "Outflow", "Inflow"]),
		).toEqual({
			preset: null,
			amountMode: "split",
			columnMap: {
				date: "Date",
				payee: "Payee",
				memo: "Memo",
				outflow: "Outflow",
				inflow: "Inflow",
			},
		});

		expect(
			detectCsvColumns([
				"Transaction Date",
				"Merchant",
				"Debit Amount",
				"Credit Amount",
				"FITID",
			]),
		).toEqual({
			preset: null,
			amountMode: "split",
			columnMap: {
				date: "Transaction Date",
				payee: "Merchant",
				outflow: "Debit Amount",
				inflow: "Credit Amount",
				importId: "FITID",
			},
		});

		// Leaves date empty when no date-like header is present (matching origin/main without colliding with column 0)
		expect(detectCsvColumns(["Posted", "Description", "Amount"])).toEqual({
			preset: null,
			amountMode: "single",
			columnMap: {
				date: "Posted",
				payee: "Description",
				amount: "Amount",
			},
		});
		expect(
			detectCsvColumns(["Buchungstag", "Name", "Amount"]).columnMap.date,
		).toBe("");
		expect(detectCsvColumns(["Payee", "Amount"])).toEqual({
			preset: null,
			amountMode: "single",
			columnMap: {
				date: "",
				payee: "Payee",
				amount: "Amount",
			},
		});
		expect(detectCsvColumns(["Account", "Payee", "Amount"])).toEqual({
			preset: null,
			amountMode: "single",
			columnMap: {
				date: "",
				payee: "Payee",
				amount: "Amount",
			},
		});

		expect(inferCsvAmountMode({ date: "Date", outflow: "Debit" })).toBe(
			"split",
		);
		expect(inferCsvAmountMode({ date: "Date", amount: "Amount" })).toBe(
			"single",
		);
	});

	it("tracks whether an effective CSV column mapping customizes a detected preset", () => {
		const detection = detectCsvColumns([
			"Account",
			"Flag",
			"Date",
			"Payee",
			"Category Group/Category",
			"Memo",
			"Outflow",
			"Inflow",
			"Cleared",
		]);

		expect(
			isCsvColumnMappingCustomized(
				detection,
				detection.columnMap,
				detection.amountMode,
			),
		).toBe(false);
		expect(
			isCsvColumnMappingCustomized(
				detection,
				{ ...detection.columnMap, memo: "Cleared" },
				"split",
			),
		).toBe(true);
		expect(
			buildEffectiveCsvColumnMap(
				{
					date: "Date",
					amount: "Amount",
					outflow: "Outflow",
					originalStatement: "Original Statement",
				},
				"single",
			),
		).toEqual({
			date: "Date",
			amount: "Amount",
			originalStatement: "Original Statement",
		});
	});
});
