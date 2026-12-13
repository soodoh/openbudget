import { describe, expect, it } from "vitest";
import {
	buildEffectiveCsvColumnMap,
	detectCsvImportColumns,
	extractCsvHeaders,
	isCsvColumnMappingCustomized,
} from "@/lib/csv-import";

describe("detectCsvImportColumns", () => {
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

		expect(detectCsvImportColumns(columns)).toEqual({
			detectedPreset: "ynab_register_csv",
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
		expect(detectCsvImportColumns(extracted).detectedPreset).toBe(
			"ynab_register_csv",
		);

		// Variant with split Category Group + Category without combined column
		expect(
			detectCsvImportColumns([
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
			detectedPreset: "ynab_register_csv",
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

	it("keeps non-YNAB single-amount and custom split CSVs unflagged with identical column mapping", () => {
		expect(
			detectCsvImportColumns(["Transaction Date", "Description", "Amount"]),
		).toEqual({
			detectedPreset: null,
			amountMode: "single",
			columnMap: {
				date: "Transaction Date",
				payee: "Description",
				amount: "Amount",
			},
		});

		expect(
			detectCsvImportColumns(["Date", "Payee", "Memo", "Outflow", "Inflow"]),
		).toEqual({
			detectedPreset: null,
			amountMode: "split",
			columnMap: {
				date: "Date",
				payee: "Payee",
				memo: "Memo",
				outflow: "Outflow",
				inflow: "Inflow",
			},
		});

		// Preserves first-column date fallback for bank CSVs without "date" in header
		expect(detectCsvImportColumns(["Posted", "Description", "Amount"])).toEqual(
			{
				detectedPreset: null,
				amountMode: "single",
				columnMap: {
					date: "Posted",
					payee: "Description",
					amount: "Amount",
				},
			},
		);
		expect(
			detectCsvImportColumns(["Buchungstag", "Name", "Amount"]).columnMap.date,
		).toBe("Buchungstag");
	});

	it("tracks whether an effective CSV column mapping customizes a detected preset", () => {
		const detection = detectCsvImportColumns([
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
				{ date: "Date", amount: "Amount", outflow: "Outflow" },
				"single",
			),
		).toEqual({ date: "Date", amount: "Amount" });
	});
});
