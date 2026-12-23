import { describe, expect, it } from "vitest";
import { MigrationImportService } from "@/lib/migration/migration-import-service";
import { createTestDb } from "../test-utils";

const preview = (...contents: string[]) =>
	new MigrationImportService(createTestDb()).preview({
		source: "monarch",
		bundle: {
			transactionsFiles: contents.map((csv, index) => ({
				fileName: `transactions-${index + 1}.csv`,
				contents: csv,
			})),
		},
	});

const ORIGINAL =
	"Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags";

const ROW: Record<string, string> = {
	Date: "2026-09-01",
	Merchant: "Greenfield Market",
	Category: "Groceries",
	Account: "Checking (...1234)",
	"Original Statement": "GREENFIELD MKT",
	Notes: "",
	Amount: "-12.34",
	Tags: "Weekly",
	Owner: "Sam",
	Reviewed: "Needs Review",
	"Reviewed At": "2026-09-02",
	"Reviewed By": "Sam",
	Pending: "false",
	Id: "234567890123456001",
	"Business Entity": "Northwind Studio",
};

describe("Monarch Transactions CSV exports", () => {
	it.each([
		ORIGINAL,
		`${ORIGINAL},Owner`,
		`${ORIGINAL},Owner,Reviewed,Id`,
		`${ORIGINAL},Owner,Reviewed,Reviewed At,Reviewed By,Pending,Id`,
		`${ORIGINAL},Owner,Business Entity,Reviewed,Id`,
	])("previews the header %s without errors", async (header) => {
		const row = header.split(",").map((column) => ROW[column]);
		const result = await preview(`${header}\n${row.join(",")}\n`);

		expect(result.errors).toEqual([]);
		expect(result.canCommit).toBe(true);
		expect(result.accounts).toMatchObject([
			{ name: "Checking (...1234)", balance: -1234, transactionCount: 1 },
		]);
		expect(result.tags.map(({ name }) => name)).toEqual(["Weekly"]);
	});

	it("previews overlapping files the same way in either order", async () => {
		const header = "Date,Merchant,Category,Account,Amount,Tags,Id";
		// The row both files hold was recategorized between the two downloads.
		const older = [
			header,
			"2026-08-02,Cafe,Coffee,Checking,-4.00,Morning,2",
			"2026-08-01,Market,Shopping,Savings,-9.00,Weekly,1",
		].join("\n");
		const newer = [
			header,
			"2026-09-01,Utility,Bills,Card,-30.00,Home,3",
			"2026-08-02,Cafe,Dining,Checking,-4.00,Morning,2",
		].join("\n");

		const result = await preview(older, newer);

		expect(result.errors).toEqual([]);
		expect(result.counts?.transactions).toBe(3);
		// The newer download's Category wins.
		expect(
			result.categoryGroups.flatMap(({ categories }) =>
				categories.map(({ name }) => name),
			),
		).toEqual(["Bills", "Dining", "Shopping"]);
		expect(await preview(newer, older)).toEqual(result);
	});
});
