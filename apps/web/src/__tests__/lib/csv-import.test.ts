import { describe, expect, it } from "vitest";
import {
	detectCsvColumns,
	extractCsvHeaders,
	inferCsvAmountMode,
} from "@/lib/csv-import";

describe("detectCsvColumns", () => {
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

		expect(inferCsvAmountMode({ date: "Date", outflow: "Debit" })).toBe(
			"split",
		);
		expect(inferCsvAmountMode({ date: "Date", amount: "Amount" })).toBe(
			"single",
		);
	});
});
