import { describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { MigrationImportService } from "@/lib/migration/migration-import-service";
import { createTestDb } from "../test-utils";

const input = (contents: string[]) => ({
	source: "monarch" as const,
	bundle: {
		transactionsFiles: contents.map((csv, index) => ({
			fileName: `transactions-${index + 1}.csv`,
			contents: csv,
		})),
	},
});

const preview = (...contents: string[]) =>
	new MigrationImportService(createTestDb()).preview(input(contents));

/** The `importId` of every transaction a Commit of these files writes. */
async function committedImportIds(...contents: string[]) {
	const db = createTestDb();
	const now = new Date();
	db.insert(schema.user)
		.values({
			id: "importer",
			name: "Importer",
			email: "importer@example.com",
			emailVerified: false,
			createdAt: now,
			updatedAt: now,
		})
		.run();
	await new MigrationImportService(db).commit("importer", {
		...input(contents),
		name: "Imported",
	});
	return db
		.select()
		.from(schema.transaction)
		.all()
		.map(({ importId }) => importId)
		.sort();
}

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

	// Files are read in reverse text order, so the second header makes the file
	// without the `Id` column the one read first.
	it.each([
		["first", `${ORIGINAL},Owner,Reviewed,Id`],
		["last", "Date,Id,Merchant,Category,Account,Original Statement,Amount"],
	])(
		"imports a row once when only one export has its Id, with that export read %s",
		async (_, header) => {
			const row: Record<string, string> = { ...ROW, Id: "123" };
			const older = `${ORIGINAL}\n${ORIGINAL.split(",")
				.map((column) => row[column])
				.join(",")}\n`;
			const newer = `${header}\n${header
				.split(",")
				.map((column) => row[column])
				.join(",")}\n`;

			const result = await preview(older, newer);

			expect(result.accounts).toMatchObject([
				{ balance: -1234, transactionCount: 1 },
			]);
			expect(await preview(newer, older)).toEqual(result);
			expect(await committedImportIds(older, newer)).toEqual(["monarch:123"]);
			expect(await committedImportIds(newer, older)).toEqual(["monarch:123"]);
		},
	);

	const PURCHASE = "2026-08-01,Cafe,Checking,-4.00";
	const withoutIds = (rows: number) =>
		["Date,Merchant,Account,Amount", ...Array(rows).fill(PURCHASE)].join("\n");
	const withIds = (...ids: string[]) =>
		[
			"Date,Merchant,Account,Amount,Id",
			...ids.map((id) => `${PURCHASE},${id}`),
		].join("\n");
	const HASH = expect.stringMatching(/^monarch:hash:/);
	/** The same purchase under each `[Category, Id]`. */
	const listed = (...rows: [category: string, id: string][]) =>
		[
			"Date,Merchant,Account,Amount,Category,Id",
			...rows.map(([category, id]) => `${PURCHASE},${category},${id}`),
		].join("\n");
	const listedWithoutIds = (...categories: string[]) =>
		[
			"Date,Merchant,Account,Amount,Category",
			...categories.map((category) => `${PURCHASE},${category}`),
		].join("\n");

	it.each([
		[
			"more repeats without an Id than with one",
			[withoutIds(3), withIds("1", "2")],
			["monarch:1", "monarch:2", HASH],
		],
		[
			"more repeats with an Id than without one",
			[withoutIds(1), withIds("1", "2")],
			["monarch:1", "monarch:2"],
		],
		[
			"Ids split across files",
			[withoutIds(2), withIds("1"), withIds("2")],
			["monarch:1", "monarch:2"],
		],
		[
			"a blank Id beside the same purchase with one",
			[withIds("1", "")],
			["monarch:1", HASH],
		],
		[
			"a blank Id that a second export repeats without the column",
			[withIds("1", ""), withoutIds(2)],
			["monarch:1", HASH],
		],
		[
			"an Id that two files repeat",
			[withIds("1"), `${withIds("1")}\n`, withoutIds(2)],
			["monarch:1", HASH],
		],
		// Files are read in reverse text order, so the Category names decide
		// which version of the `Id` is read first.
		...["Shopping", "Bills"].map((before): [string, string[], unknown[]] => [
			`an Id recategorized from ${before}`,
			[
				listed([before, "1"]),
				listed(["Dining", "1"]),
				listedWithoutIds("Dining"),
			],
			["monarch:1"],
		]),
		[
			"a blank Id under the other Category of its file's Id",
			[listed(["Dining", "1"]), listed(["Coffee", "1"], ["Dining", ""])],
			["monarch:1", HASH],
		],
		[
			"a blank Id that another export repeats beside a recategorized Id",
			[
				listed(["Dining", "1"]),
				listed(["Coffee", "1"], ["Coffee", ""]),
				listedWithoutIds("Coffee"),
			],
			["monarch:1", HASH],
		],
		[
			"one of two Ids recategorized",
			[
				listed(["Dining", "1"], ["Dining", "2"]),
				listed(["Shopping", "1"]),
				listedWithoutIds("Dining", "Shopping"),
			],
			["monarch:1", "monarch:2"],
		],
	])("matches rows by count with %s", async (_, files, importIds) => {
		for (const ordered of [files, [...files].reverse()]) {
			expect((await preview(...ordered)).accounts).toMatchObject([
				{ transactionCount: importIds.length },
			]);
			expect(await committedImportIds(...ordered)).toEqual(importIds);
		}
	});
});
