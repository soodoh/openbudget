import { eq, inArray } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import {
	MigrationImportError,
	MigrationImportService,
} from "@/lib/migration/migration-import-service";
import { AccountService } from "@/lib/services/account-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb, rowCounts } from "../test-utils";
import { buildZipArchive } from "./zip-fixture";

type Db = BunSQLiteDatabase<typeof schema> & {
	$client: { query(sql: string): { all(): unknown[] } };
};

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

describe("YNAB Export ZIP Migration Import", () => {
	let db: Db;
	let userId: string;
	let service: MigrationImportService;

	beforeEach(() => {
		db = createTestDb();
		userId = insertUser(db);
		service = new MigrationImportService(db);
	});

	it("worked acceptance example: reconstructs split transaction, split transfer, CC payment link, Flag -> Tag, and commits atomically", async () => {
		const planCsv = [
			"Month,Category Group/Category,Category Group,Category,Assigned,Activity,Available",
			'Mar 2026,"Credit Card Payments: Visa",Credit Card Payments,Visa,"$100.00","$0.00","$100.00"',
			'Mar 2026,"Bills: Rent",Bills,Rent,"$1,200.00","-$1,200.00","$0.00"',
		].join("\n");

		const registerTsv = [
			"Account\tFlag\tDate\tPayee\tCategory\tMemo\tOutflow\tInflow\tCleared",
			"Checking\tRed\t2026-03-05\tLandlord & Card\tBills: Rent\tSplit (1/2) March rent\t$1,200.00\t$0.00\tCleared",
			"Checking\tRed\t2026-03-05\tTransfer : Visa\t\tSplit (2/2) Card payment\t$100.00\t$0.00\tCleared",
			"Visa\t\t2026-03-05\tTransfer : Checking\t\tCard payment\t$0.00\t$100.00\tReconciled",
		].join("\n");

		const zip = buildZipArchive([
			{ name: "Household as of 2026-03-15 - Plan.csv", content: planCsv },
			{
				name: "Household as of 2026-03-15 - Register.tsv",
				content: registerTsv,
			},
		]);

		const preview = await service.preview({
			source: "ynab",
			ynabZip: {
				fileName: "Household as of 2026-03-15.zip",
				zipBase64: zip.toString("base64"),
			},
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.errors).toEqual([]);
		expect(preview.warnings).toEqual([]);
		expect(preview.budget).toMatchObject({
			name: "Household",
			currency: "USD",
			mode: "zero_based",
		});
		expect(preview.counts).toMatchObject({
			accounts: 2,
			budgetAccounts: 2,
			trackingAccounts: 0,
			investmentAccounts: 0,
			splits: 2,
			transfers: 1,
			tags: 1,
			assignedMonths: 1,
		});
		expect(preview.accounts).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					name: "Checking",
					type: "checking",
					onBudget: true,
					balance: -130_000,
					matches: true,
				}),
				expect.objectContaining({
					name: "Visa",
					type: "credit_card",
					onBudget: true,
					balance: 10_000,
					matches: true,
				}),
			]),
		);
		expect(preview.flagTagMappings).toEqual([
			{
				flagColor: "red",
				flagName: null,
				tagName: "Red",
				tagColor: "red",
				transactionCount: 1,
			},
		]);

		const committed = await service.commit(userId, {
			source: "ynab",
			ynabZip: {
				fileName: "Household as of 2026-03-15.zip",
				zipBase64: zip.toString("base64"),
			},
			name: "Household Migrated",
		});

		expect(committed.mode).toBe("zero_based");
		expect(committed.name).toBe("Household Migrated");

		const accountService = new AccountService(db);
		const accounts = accountService.list(committed.id);
		const checking = accounts.find((a) => a.name === "Checking");
		const visa = accounts.find((a) => a.name === "Visa");
		expect(checking).toMatchObject({
			type: "checking",
			onBudget: true,
			workingBalance: -130_000,
		});
		expect(visa).toMatchObject({
			type: "credit_card",
			onBudget: true,
			workingBalance: 10_000,
		});
		if (!checking || !visa) throw new Error("Expected Checking and Visa");

		// 1:1 linked Credit Card Payment Category
		const groups = db
			.select()
			.from(schema.categoryGroup)
			.where(eq(schema.categoryGroup.budgetId, committed.id))
			.all();
		const categories = db
			.select()
			.from(schema.category)
			.where(
				inArray(
					schema.category.groupId,
					groups.map((g) => g.id),
				),
			)
			.all();
		const visaCcCat = categories.find((c) => c.linkedAccountId === visa.id);
		const rentCat = categories.find((c) => c.name === "Rent");
		expect(visaCcCat).toBeDefined();
		expect(visaCcCat?.name).toBe("Visa");
		expect(rentCat).toBeDefined();

		// Monthly Assigned persisted
		const monthlyBudgets = db
			.select()
			.from(schema.monthlyBudget)
			.where(
				inArray(
					schema.monthlyBudget.categoryId,
					categories.map((c) => c.id),
				),
			)
			.all();
		expect(monthlyBudgets).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					categoryId: visaCcCat?.id,
					month: "2026-03",
					assigned: 10_000,
				}),
				expect.objectContaining({
					categoryId: rentCat?.id,
					month: "2026-03",
					assigned: 120_000,
				}),
			]),
		);

		// Transactions & split transfer links
		const txService = new TransactionService(db);
		const checkingTxs = txService.list(committed.id, {
			accountId: checking.id,
		}).transactions;
		const visaTxs = txService.list(committed.id, {
			accountId: visa.id,
		}).transactions;
		expect(checkingTxs).toHaveLength(1);
		expect(visaTxs).toHaveLength(1);

		const parent = checkingTxs[0];
		const counterpart = visaTxs[0];
		expect(parent).toMatchObject({
			date: "2026-03-05",
			amount: -130_000,
			reviewStatus: "reviewed",
			cleared: true,
			reconciled: false,
		});
		expect(parent.tags).toEqual([
			expect.objectContaining({ name: "Red", color: "red" }),
		]);
		expect(parent.splits).toHaveLength(2);
		expect(parent.splits).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					amount: -120_000,
					categoryId: rentCat?.id,
					memo: "March rent",
					transferTransactionId: null,
				}),
				expect.objectContaining({
					amount: -10_000,
					categoryId: null,
					memo: "Card payment",
					transferTransactionId: counterpart.id,
				}),
			]),
		);
		expect(counterpart).toMatchObject({
			date: "2026-03-05",
			amount: 10_000,
			reviewStatus: "reviewed",
			cleared: true,
			reconciled: true,
			transferTransactionId: parent.id,
			memo: "Card payment",
		});
	});

	it("supports legacy *Budget*.csv with Budgeted header, UTF-8 BOM, STORE entries, hidden categories, opening/adjustment entries, and closed/tracking/credit-card inference", async () => {
		const budgetCsv =
			"\uFEFF" +
			[
				"Month,Category Group/Category,Category Group,Category,Budgeted,Activity,Available",
				'2026-01,"Credit Card Payments: Sapphire",Credit Card Payments,Sapphire,"$50.00","$0.00","$50.00"',
				'2026-01,"Hidden Categories: Credit Card Payments: Old Card",Hidden Categories,"Credit Card Payments: Old Card","$0.00","$0.00","$0.00"',
				'2026-01,"Everyday: Groceries",Everyday,Groceries,"$400.00","-$100.00","$300.00"',
				'2026-01,"Investing: Retirement",Investing,Retirement,"$200.00","-$200.00","$0.00"',
				'2026-01,"Hidden Categories: Old Group: Legacy Gym",Hidden Categories,"Old Group: Legacy Gym","$0.00","$0.00","$0.00"',
				'2026-02,"Everyday: Groceries",Everyday,Groceries,"$450.00","$0.00","$450.00"',
			].join("\r\n");

		const registerCsv =
			"\uFEFF" +
			[
				"Account,Flag,Date,Payee,Category Group/Category,Category Group,Category,Memo,Outflow,Inflow,Cleared",
				'Checking,,01/01/2026,Starting Balance,"Inflow: Ready to Assign",Inflow,Ready to Assign,Initial cash,$0.00,"$2,000.00",Reconciled',
				'Checking,Blue,01/05/2026,Trader Joe\'s,"Everyday: Groceries",Everyday,Groceries,"Weekly shop, produce",$100.00,$0.00,Uncleared',
				'Checking,,01/06/2026,Reconciliation Balance Adjustment,,,,"Fix penny",$0.00,$1.00,Reconciled',
				'Checking,,01/10/2026,Transfer : 401k,"Investing: Retirement",Investing,Retirement,Monthly contrib,$200.00,$0.00,Cleared',
				"401k,,01/10/2026,Transfer : Checking,,,,Monthly contrib,$0.00,$200.00,Cleared",
				'401k,,01/01/2026,Starting Balance,,,,Initial balance,$0.00,"$10,000.00",Reconciled',
				'Auto Loan,,01/01/2026,Starting Balance,,,,Loan principal,"$15,000.00",$0.00,Reconciled',
				'Sapphire,Tax Deductible,01/08/2026,Cloud Host,"Old Group: Legacy Gym",Old Group,Legacy Gym,Annual renewal,$50.00,$0.00,Cleared',
				"Old Card,,01/01/2026,Starting Balance,,,,Closed balance,$0.00,$0.00,Reconciled",
			].join("\r\n");

		const zip = buildZipArchive([
			{ name: "__MACOSX/._My Budget - Budget.csv", content: "macOS junk" },
			{
				name: "My Budget as of 2026-02-01/My Budget as of 2026-02-01 - Budget.csv",
				content: budgetCsv,
				method: "store",
			},
			{
				name: "My Budget as of 2026-02-01/My Budget as of 2026-02-01 - Register.csv",
				content: registerCsv,
				method: "store",
			},
		]);

		const preview = await service.preview({
			source: "ynab",
			ynabZip: {
				fileName: "My Budget as of 2026-02-01.zip",
				zipBase64: zip.toString("base64"),
			},
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.errors).toEqual([]);
		expect(preview.warnings).toEqual([]);
		expect(preview.budget).toMatchObject({
			name: "My Budget",
			currency: "USD",
			mode: "zero_based",
		});
		expect(preview.counts).toMatchObject({
			accounts: 5,
			budgetAccounts: 3,
			trackingAccounts: 2,
			investmentAccounts: 0,
			closedAccounts: 1,
			transfers: 1,
			tags: 2,
			assignedMonths: 2,
		});
		expect(preview.accounts).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					name: "Checking",
					type: "checking",
					onBudget: true,
					closed: false,
					balance: 170_100,
				}),
				expect.objectContaining({
					name: "401k",
					type: "other_asset",
					onBudget: false,
					closed: false,
					balance: 1_020_000,
				}),
				expect.objectContaining({
					name: "Auto Loan",
					type: "other_liability",
					onBudget: false,
					closed: false,
					balance: -1_500_000,
				}),
				expect.objectContaining({
					name: "Sapphire",
					type: "credit_card",
					onBudget: true,
					closed: false,
					balance: -5_000,
				}),
				expect.objectContaining({
					name: "Old Card",
					type: "credit_card",
					onBudget: true,
					closed: true,
					balance: 0,
				}),
			]),
		);
		expect(preview.flagTagMappings).toEqual(
			expect.arrayContaining([
				{
					flagColor: "blue",
					flagName: null,
					tagName: "Blue",
					tagColor: "blue",
					transactionCount: 1,
				},
				{
					flagColor: "slate",
					flagName: "Tax Deductible",
					tagName: "Tax Deductible",
					tagColor: "slate",
					transactionCount: 1,
				},
			]),
		);

		const committed = await service.commit(userId, {
			source: "ynab",
			ynabZip: {
				fileName: "My Budget as of 2026-02-01.zip",
				zipBase64: zip.toString("base64"),
			},
			name: "My Budget Imported",
		});

		const accounts = new AccountService(db).list(committed.id);
		const checking = accounts.find((a) => a.name === "Checking");
		const retirement = accounts.find((a) => a.name === "401k");
		const sapphire = accounts.find((a) => a.name === "Sapphire");
		if (!checking || !retirement || !sapphire) {
			throw new Error("Expected Checking, 401k, and Sapphire");
		}

		const txService = new TransactionService(db);
		const checkingTxs = txService.list(committed.id, {
			accountId: checking.id,
		}).transactions;
		const opening = checkingTxs.find((tx) => tx.entryKind === "opening");
		const adjustment = checkingTxs.find((tx) => tx.entryKind === "adjustment");
		const uncleared = checkingTxs.find((tx) => !tx.cleared);
		const transferOut = checkingTxs.find(
			(tx) => tx.transferTransactionId !== null,
		);
		expect(opening).toMatchObject({
			amount: 200_000,
			categoryId: null,
			reviewStatus: "reviewed",
			reconciled: true,
		});
		expect(adjustment).toMatchObject({
			amount: 100,
			reviewStatus: "reviewed",
			reconciled: true,
		});
		expect(uncleared).toMatchObject({
			amount: -10_000,
			cleared: false,
			reconciled: false,
			reviewStatus: "reviewed",
		});
		// Budget -> Tracking transfer keeps the budget category on Checking, null on 401k
		expect(transferOut?.categoryId).not.toBeNull();
		const retirementTxs = txService.list(committed.id, {
			accountId: retirement.id,
		}).transactions;
		const transferIn = retirementTxs.find(
			(tx) => tx.transferTransactionId === transferOut?.id,
		);
		expect(transferIn).toMatchObject({
			amount: 20_000,
			categoryId: null,
			reviewStatus: "reviewed",
		});

		// Hidden category alias resolution: Sapphire purchase linked to hidden category
		const groups = db
			.select()
			.from(schema.categoryGroup)
			.where(eq(schema.categoryGroup.budgetId, committed.id))
			.all();
		const hiddenCats = db
			.select()
			.from(schema.category)
			.where(
				inArray(
					schema.category.groupId,
					groups.map((g) => g.id),
				),
			)
			.all()
			.filter((c) => c.isHidden);
		const legacyGym = hiddenCats.find(
			(c) => c.name === "Old Group: Legacy Gym",
		);
		expect(legacyGym).toBeDefined();
		const sapphireTxs = txService.list(committed.id, {
			accountId: sapphire.id,
		}).transactions;
		expect(sapphireTxs[0]?.categoryId).toBe(legacyGym?.id);
	});

	it("pairs regular transfers without double-counting (including duplicate same-day amounts) and warns on orphan transfer legs", async () => {
		const planCsv = [
			"Month,Category Group/Category,Category Group,Category,Assigned,Activity,Available",
			'Mar 2026,"Bills: Utilities",Bills,Utilities,"$100.00","$0.00","$100.00"',
		].join("\n");

		const registerCsv = [
			"Account,Flag,Date,Payee,Category Group/Category,Category Group,Category,Memo,Outflow,Inflow,Cleared",
			'Checking,,2026-03-01,Starting Balance,"Inflow: Ready to Assign",Inflow,Ready to Assign,,$0.00,"$1,000.00",Reconciled',
			'Savings,,2026-03-01,Starting Balance,"Inflow: Ready to Assign",Inflow,Ready to Assign,,$0.00,"$500.00",Reconciled',
			"Checking,,2026-03-02,Transfer : Savings,,,,First transfer,$50.00,$0.00,Cleared",
			"Savings,,2026-03-02,Transfer : Checking,,,,First transfer,$0.00,$50.00,Cleared",
			"Checking,,2026-03-02,Transfer : Savings,,,,Second transfer,$50.00,$0.00,Cleared",
			"Savings,,2026-03-02,Transfer : Checking,,,,Second transfer,$0.00,$50.00,Cleared",
			"Checking,,2026-03-03,Transfer : Deleted Account,,,,Orphan leg,$25.00,$0.00,Cleared",
		].join("\n");

		const zip = buildZipArchive([
			{ name: "Plan.csv", content: planCsv },
			{ name: "Register.csv", content: registerCsv },
		]);

		const preview = await service.preview({
			source: "ynab",
			ynabZip: { zipBase64: zip.toString("base64") },
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.errors).toEqual([]);
		expect(preview.warnings).toEqual([
			expect.objectContaining({
				code: "ynab_orphaned_transfers_unlinked",
				message: expect.stringContaining("1 transfer row"),
			}),
		]);
		expect(preview.counts).toMatchObject({
			transfers: 2,
			transactions: 7,
		});
		expect(preview.accounts).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ name: "Checking", balance: 87_500 }),
				expect.objectContaining({ name: "Savings", balance: 60_000 }),
			]),
		);

		const committed = await service.commit(userId, {
			source: "ynab",
			ynabZip: { zipBase64: zip.toString("base64") },
			name: "Transfers Check",
		});
		const accounts = new AccountService(db).list(committed.id);
		expect(accounts.find((a) => a.name === "Checking")?.workingBalance).toBe(
			87_500,
		);
		expect(accounts.find((a) => a.name === "Savings")?.workingBalance).toBe(
			60_000,
		);
	});

	it("infers non-USD currencies (EUR with comma decimals and DMY dates) and safely falls back to USD", async () => {
		const eurPlan = [
			"Month,Category Group,Category,Assigned",
			'Mar 2026,Living,Rent,"€1.200,50"',
		].join("\n");
		const eurRegister = [
			"Account,Flag,Date,Payee,Category Group,Category,Memo,Outflow,Inflow,Cleared",
			'Giro,,25/03/2026,Landlord,Living,Rent,Miete,"€1.200,50","€0,00",Cleared',
		].join("\n");
		const eurZip = buildZipArchive([
			{ name: "Euro - Plan.csv", content: eurPlan },
			{ name: "Euro - Register.csv", content: eurRegister },
		]);

		const eurPreview = await service.preview({
			source: "ynab",
			ynabZip: { zipBase64: eurZip.toString("base64") },
		});
		expect(eurPreview.canCommit).toBe(true);
		expect(eurPreview.budget?.currency).toBe("EUR");
		expect(eurPreview.accounts[0]?.balance).toBe(-120_050);

		// Fallback to USD when amounts carry no currency symbol
		const plainPlan = [
			"Month,Category Group,Category,Assigned",
			"2026-03,Bills,Internet,60.00",
		].join("\n");
		const plainRegister = [
			"Account,Date,Payee,Category Group,Category,Outflow,Inflow,Cleared",
			"Main,2026-03-10,ISP,Bills,Internet,60.00,0.00,Cleared",
		].join("\n");
		const plainZip = buildZipArchive([
			{ name: "Plain - Plan.csv", content: plainPlan },
			{ name: "Plain - Register.csv", content: plainRegister },
		]);

		const plainPreview = await service.preview({
			source: "ynab",
			ynabZip: { zipBase64: plainZip.toString("base64") },
		});
		expect(plainPreview.canCommit).toBe(true);
		expect(plainPreview.budget?.currency).toBe("USD");
		expect(plainPreview.accounts[0]?.balance).toBe(-6_000);
	});

	it("safely rejects corrupted archives, zip-slip paths, encrypted entries, oversized payloads, missing files, and malformed CSV/TSV without writing partial data", async () => {
		const beforeCounts = rowCounts(db);

		const expectBlocked = async (
			zipBase64: string,
			expectedPattern: RegExp,
		) => {
			const preview = await service.preview({
				source: "ynab",
				ynabZip: { fileName: "bad.zip", zipBase64 },
			});
			expect(preview.canCommit).toBe(false);
			expect(preview.errors.join("\n")).toMatch(expectedPattern);

			await expect(
				service.commit(userId, {
					source: "ynab",
					ynabZip: { fileName: "bad.zip", zipBase64 },
					name: "Should Not Commit",
				}),
			).rejects.toThrow(MigrationImportError);
			expect(rowCounts(db)).toEqual(beforeCounts);
		};

		// 1. Corrupted / non-ZIP bytes & invalid base64
		await expectBlocked("not!!!valid***base64", /valid base64/i);
		await expectBlocked(
			Buffer.from("this is not a zip file at all").toString("base64"),
			/valid ZIP archive/i,
		);

		// 2. CRC-32 checksum corruption
		const badCrcZip = buildZipArchive([
			{
				name: "Plan.csv",
				content: "Month,Category Group,Category,Assigned\n",
				overrideCrc32: 0xdeadbeef,
			},
			{
				name: "Register.csv",
				content: "Account,Date,Outflow,Inflow\n",
			},
		]);
		await expectBlocked(badCrcZip.toString("base64"), /CRC-32/i);

		// 3. Zip-slip traversal & absolute paths
		const zipSlip = buildZipArchive([
			{ name: "../evil.csv", content: "Month,Category,Assigned\n" },
			{ name: "Plan.csv", content: "Month,Category,Assigned\n" },
			{ name: "Register.csv", content: "Account,Date,Outflow,Inflow\n" },
		]);
		await expectBlocked(zipSlip.toString("base64"), /path traversal/i);

		const absPathZip = buildZipArchive([
			{ name: "/etc/passwd", content: "root:x:0:0" },
		]);
		await expectBlocked(absPathZip.toString("base64"), /absolute path/i);

		// 4. Encrypted entry
		const encryptedZip = buildZipArchive([
			{
				name: "Plan.csv",
				content: "Month,Category,Assigned\n",
				flags: 0x0001,
			},
		]);
		await expectBlocked(encryptedZip.toString("base64"), /Encrypted/i);

		// 5. Oversized decompressed payload (real deflate bomb with lying header declaring 100 bytes)
		const bombRaw = Buffer.alloc(34 * 1024 * 1024, 65);
		const bombZip = buildZipArchive([
			{
				name: "Plan.csv",
				content: bombRaw,
				method: "deflate",
				overrideUncompressedSize: 100,
			},
			{ name: "Register.csv", content: "Account,Date,Outflow,Inflow\n" },
		]);
		await expectBlocked(bombZip.toString("base64"), /decompressed size limit/i);

		// 6. Missing Plan or Register file
		const missingPlan = buildZipArchive([
			{ name: "Register.csv", content: "Account,Date,Outflow,Inflow\n" },
		]);
		await expectBlocked(missingPlan.toString("base64"), /missing a YNAB Plan/i);

		const missingRegister = buildZipArchive([
			{ name: "Plan.csv", content: "Month,Category,Assigned\n" },
		]);
		await expectBlocked(
			missingRegister.toString("base64"),
			/missing a YNAB Register/i,
		);

		// 7. Malformed CSV syntax (unterminated quote)
		const malformedCsv = buildZipArchive([
			{
				name: "Plan.csv",
				content:
					'Month,Category Group,Category,Assigned\nMar 2026,"Bills,Rent,$100.00',
			},
			{ name: "Register.csv", content: "Account,Date,Outflow,Inflow\n" },
		]);
		await expectBlocked(
			malformedCsv.toString("base64"),
			/malformed CSV\/TSV syntax/i,
		);

		// 8. Missing required headers (including Plan with Category Group but missing Category)
		const missingHeaders = buildZipArchive([
			{ name: "Plan.csv", content: "Foo,Bar\n1,2\n" },
			{ name: "Register.csv", content: "Account,Date,Outflow,Inflow\n" },
		]);
		await expectBlocked(missingHeaders.toString("base64"), /required "Month"/i);

		const groupOnlyPlan = buildZipArchive([
			{
				name: "Plan.csv",
				content: "Month,Category Group,Assigned\nMar 2026,Bills,$100.00\n",
			},
			{ name: "Register.csv", content: "Account,Date,Outflow,Inflow\n" },
		]);
		await expectBlocked(
			groupOnlyPlan.toString("base64"),
			/missing category columns/i,
		);
	});

	it("does not let an orphaned Split (N/N) steal a following valid ascending Split (1/N)..(N/N) sequence", async () => {
		const planCsv = [
			"Month,Category Group,Category,Assigned",
			'Mar 2026,Bills,Rent,"$1,000.00"',
			'Mar 2026,Everyday,Groceries,"$200.00"',
		].join("\n");
		const registerCsv = [
			"Account,Flag,Date,Payee,Category Group,Category,Memo,Outflow,Inflow,Cleared",
			"Checking,,2026-03-05,Stray Payee,Everyday,Groceries,Split (2/2) Orphan line,$15.00,$0.00,Cleared",
			"Checking,,2026-03-05,Store,Bills,Rent,Split (1/2) Rent share,$100.00,$0.00,Cleared",
			"Checking,,2026-03-05,Store,Everyday,Groceries,Split (2/2) Grocery share,$25.00,$0.00,Cleared",
		].join("\n");

		const zip = buildZipArchive([
			{ name: "SplitGuard - Plan.csv", content: planCsv },
			{ name: "SplitGuard - Register.csv", content: registerCsv },
		]);

		const preview = await service.preview({
			source: "ynab",
			ynabZip: { zipBase64: zip.toString("base64") },
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.errors).toEqual([]);
		expect(preview.warnings).toEqual([
			expect.objectContaining({
				code: "ynab_incomplete_split_rows",
				message: expect.stringContaining("1 Register row"),
			}),
		]);
		expect(preview.counts).toMatchObject({
			transactions: 2,
			splits: 2,
		});
		expect(preview.accounts[0]?.balance).toBe(-14_000);

		const committed = await service.commit(userId, {
			source: "ynab",
			ynabZip: { zipBase64: zip.toString("base64") },
			name: "Split Guard Commit",
		});
		const checking = new AccountService(db).list(committed.id)[0];
		const txs = new TransactionService(db).list(committed.id, {
			accountId: checking.id,
		}).transactions;
		expect(txs).toHaveLength(2);
		const orphan = txs.find((tx) => tx.splits.length === 0);
		const validSplit = txs.find((tx) => tx.splits.length === 2);
		expect(orphan).toMatchObject({
			amount: -1_500,
			memo: "Split (2/2) Orphan line",
		});
		expect(validSplit).toMatchObject({ amount: -12_500 });
		expect(validSplit?.splits).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ amount: -10_000, memo: "Rent share" }),
				expect.objectContaining({ amount: -2_500, memo: "Grocery share" }),
			]),
		);
	});

	it("detects currencies with Unicode minus (\\u2212) prefixes for both ISO codes and multi-char symbols", async () => {
		const eurPlan = [
			"Month,Category Group,Category,Assigned",
			'Mar 2026,Living,Refunds,"\u2212EUR 100,00"',
		].join("\n");
		const eurRegister = [
			"Account,Date,Payee,Category Group,Category,Outflow,Inflow,Cleared",
			'Giro,2026-03-01,Vendor,Living,Refunds,"\u2212EUR 50,00","",Cleared',
		].join("\n");
		const eurZip = buildZipArchive([
			{ name: "UnicodeMinusEur - Plan.csv", content: eurPlan },
			{ name: "UnicodeMinusEur - Register.csv", content: eurRegister },
		]);

		const eurPreview = await service.preview({
			source: "ynab",
			ynabZip: { zipBase64: eurZip.toString("base64") },
		});
		expect(eurPreview.canCommit).toBe(true);
		expect(eurPreview.budget?.currency).toBe("EUR");
		expect(eurPreview.accounts[0]?.balance).toBe(-5_000);

		const cadPlan = [
			"Month,Category Group,Category,Assigned",
			'Mar 2026,Living,Refunds,"\u2212CA$100.00"',
		].join("\n");
		const cadRegister = [
			"Account,Date,Payee,Category Group,Category,Outflow,Inflow,Cleared",
			'Chequing,2026-03-01,Vendor,Living,Refunds,"\u2212CA$40.00","",Cleared',
		].join("\n");
		const cadZip = buildZipArchive([
			{ name: "UnicodeMinusCad - Plan.csv", content: cadPlan },
			{ name: "UnicodeMinusCad - Register.csv", content: cadRegister },
		]);

		const cadPreview = await service.preview({
			source: "ynab",
			ynabZip: { zipBase64: cadZip.toString("base64") },
		});
		expect(cadPreview.canCommit).toBe(true);
		expect(cadPreview.budget?.currency).toBe("CAD");
		expect(cadPreview.accounts[0]?.balance).toBe(-4_000);
	});

	it("handles negative ISO-prefixed currency, distinct Slate vs custom flags, and signed negative Inflow values", async () => {
		const planCsv = [
			"Month,Category Group,Category,Assigned",
			'Mar 2026,Living,Refunds,"-EUR 100,00"',
		].join("\n");
		const registerCsv = [
			"Account,Flag,Date,Payee,Category Group,Category,Memo,Outflow,Inflow,Cleared",
			'Giro,Slate,2026-03-01,Store A,Living,Refunds,Reversal,"EUR 0,00","-EUR 25,00",Cleared',
			'Giro,Tax Deductible,2026-03-02,Store B,Living,Refunds,Purchase,"EUR 10,00","EUR 0,00",Cleared',
		].join("\n");

		const zip = buildZipArchive([
			{ name: "Edge - Plan.csv", content: planCsv },
			{ name: "Edge - Register.csv", content: registerCsv },
		]);

		const preview = await service.preview({
			source: "ynab",
			ynabZip: { zipBase64: zip.toString("base64") },
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.budget?.currency).toBe("EUR");
		// -25.00 (signed negative inflow) + -10.00 (outflow) = -35.00 EUR
		expect(preview.accounts[0]?.balance).toBe(-3_500);
		expect(preview.counts?.tags).toBe(2);
		expect(preview.flagTagMappings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					tagName: "Slate",
					tagColor: "slate",
					transactionCount: 1,
				}),
				expect.objectContaining({
					tagName: "Tax Deductible",
					tagColor: "slate",
					transactionCount: 1,
				}),
			]),
		);
	});

	it("surfaces a non-blocking warning for ambiguous kr and ¥ symbols, handles decimal ¥ as CNY, and reports currency formatting on unrecognized symbols", async () => {
		// 1. Ambiguous "kr" register -> infers SEK with explicit warning naming DKK/ISK/NOK/SEK
		const krZip = buildZipArchive([
			{
				name: "Nordic - Plan.csv",
				content: [
					"Month,Category Group,Category,Assigned",
					'Mar 2026,Bolig,Leie,"kr 1 200,00"',
				].join("\n"),
			},
			{
				name: "Nordic - Register.csv",
				content: [
					"Account,Date,Payee,Category Group,Category,Outflow,Inflow,Cleared",
					'Brukskonto,2026-03-01,Utleier,Bolig,Leie,"kr 1 200,00","kr 0,00",Cleared',
				].join("\n"),
			},
		]);
		const krPreview = await service.preview({
			source: "ynab",
			ynabZip: { zipBase64: krZip.toString("base64") },
		});
		expect(krPreview.canCommit).toBe(true);
		expect(krPreview.budget?.currency).toBe("SEK");
		expect(krPreview.accounts[0]?.balance).toBe(-120_000);
		expect(krPreview.warnings).toEqual([
			expect.objectContaining({
				code: "ynab_ambiguous_currency_inferred",
				message: expect.stringMatching(/kr.*DKK, ISK, NOK, and SEK.*SEK/),
			}),
		]);

		// 2. Ambiguous bare "¥" with decimals -> infers 2-decimal CNY with warning (preserving cents)
		const cnyZip = buildZipArchive([
			{
				name: "Yuan - Plan.csv",
				content: [
					"Month,Category Group,Category,Assigned",
					'Mar 2026,Living,Rent,"¥1,200.50"',
				].join("\n"),
			},
			{
				name: "Yuan - Register.csv",
				content: [
					"Account,Date,Payee,Category Group,Category,Outflow,Inflow,Cleared",
					'Bank,2026-03-01,Landlord,Living,Rent,"¥1,200.50","¥0.00",Cleared',
				].join("\n"),
			},
		]);
		const cnyPreview = await service.preview({
			source: "ynab",
			ynabZip: { zipBase64: cnyZip.toString("base64") },
		});
		expect(cnyPreview.canCommit).toBe(true);
		expect(cnyPreview.budget?.currency).toBe("CNY");
		expect(cnyPreview.accounts[0]?.balance).toBe(-120_050);
		expect(cnyPreview.warnings).toEqual([
			expect.objectContaining({
				code: "ynab_ambiguous_currency_inferred",
				message: expect.stringMatching(/¥.*CNY and JPY.*CNY/),
			}),
		]);

		// 3. Ambiguous bare "¥" without decimals -> infers 0-decimal JPY with warning
		const jpyZip = buildZipArchive([
			{
				name: "Yen - Plan.csv",
				content: [
					"Month,Category Group,Category,Assigned",
					'Mar 2026,Living,Food,"¥1,500"',
				].join("\n"),
			},
			{
				name: "Yen - Register.csv",
				content: [
					"Account,Date,Payee,Category Group,Category,Outflow,Inflow,Cleared",
					'Cash,2026-03-01,Ramen,Living,Food,"¥1,500","¥0",Cleared',
				].join("\n"),
			},
		]);
		const jpyPreview = await service.preview({
			source: "ynab",
			ynabZip: { zipBase64: jpyZip.toString("base64") },
		});
		expect(jpyPreview.canCommit).toBe(true);
		expect(jpyPreview.budget?.currency).toBe("JPY");
		expect(jpyPreview.accounts[0]?.balance).toBe(-1_500);
		expect(jpyPreview.warnings).toEqual([
			expect.objectContaining({
				code: "ynab_ambiguous_currency_inferred",
				message: expect.stringMatching(/¥.*CNY and JPY.*JPY/),
			}),
		]);

		// 4. Unrecognized bare currency symbol (e.g. ZAR "R 100.00") blocks with an error naming currency formatting
		const zarZip = buildZipArchive([
			{
				name: "Zar - Plan.csv",
				content: [
					"Month,Category Group,Category,Assigned",
					'Mar 2026,Living,Rent,"R 1,200.00"',
				].join("\n"),
			},
			{
				name: "Zar - Register.csv",
				content: [
					"Account,Date,Payee,Category Group,Category,Outflow,Inflow,Cleared",
					'Main,2026-03-01,Landlord,Living,Rent,"R 1,200.00","R 0.00",Cleared',
				].join("\n"),
			},
		]);
		const zarPreview = await service.preview({
			source: "ynab",
			ynabZip: { zipBase64: zarZip.toString("base64") },
		});
		expect(zarPreview.canCommit).toBe(false);
		expect(zarPreview.errors.join("\n")).toMatch(
			/inferred currency USD; check currency formatting/i,
		);
	});
});
