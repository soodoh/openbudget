import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { BankAccountLinkService } from "@/lib/bank-sync/account-link-service";
import { syncConnection } from "@/lib/bank-sync/sync-scheduler";
import { createVault, type Vault } from "@/lib/crypto/vault";
import { AccountService } from "@/lib/services/account-service";
import { ImportService } from "@/lib/services/import-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { testConfig } from "../../test-config";
import { createTestDb } from "../../test-utils";
import {
	fakeProvider,
	providerAccount,
	providerTransaction,
} from "./fake-provider";

// Syncs drain the Attachment deletion queue, which reads the instance config.
vi.mock("@/server/config", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/server/config")>()),
	getConfig: () => testConfig(),
}));

const KEY = "q6iY8wF0r5bJ1m4v2Zs7Tn9cXeL3dKpQhRjUoGaWbEY=";
const NOW = new Date("2025-12-05T12:00:00Z");

describe("Bank Sync tombstones and rows already imported from files", () => {
	let db: ReturnType<typeof createTestDb>;
	let vault: Vault;
	let bank: ReturnType<typeof fakeProvider>;
	let links: BankAccountLinkService;
	let ledger: TransactionService;
	let accountId: string;

	beforeEach(async () => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(schema.budget)
			.values({ id: "budget", name: "Household", createdBy: "owner" })
			.run();
		vault = createVault({ key: KEY });
		db.insert(schema.bankConnection)
			.values({
				id: "connection",
				budgetId: "budget",
				provider: "simplefin",
				displayName: "SimpleFIN (bridge.example.com)",
				encryptedCredentials: vault.seal("https://u:p@bridge.example.com/sf"),
				externalAccounts: [
					{
						externalAccountId: "ACT-1",
						name: "Everyday Checking",
						institution: "First Bank",
						currency: "USD",
						balance: 0,
						balanceDate: "2025-12-01",
					},
				],
			})
			.run();
		bank = fakeProvider({ accounts: [providerAccount()] });
		links = new BankAccountLinkService(db, {
			vault: () => vault,
			resolveProvider: () => bank.provider,
			now: () => NOW,
		});
		ledger = new TransactionService(db);
		accountId = new AccountService(db).create(
			"budget",
			{
				name: "Checking",
				type: "checking",
				openingBalance: 100_000,
				openingDate: "2025-11-01",
			},
			"owner",
		).id;
		await links.link("budget", "connection", "owner", {
			links: [
				{
					externalAccountId: "ACT-1",
					target: { kind: "existing", accountId },
					syncStartDate: "2025-11-15",
				},
			],
		});
	});

	const rows = () =>
		ledger
			.list("budget", { accountId })
			.transactions.filter((row) => row.entryKind === "normal");
	const byId = (id: string) => rows().find((row) => row.id === id);
	const sync = () =>
		syncConnection(db, "connection", {
			clock: () => NOW,
			deps: { vault: () => vault, resolveProvider: () => bank.provider },
		});
	const posted = (overrides: Parameters<typeof providerTransaction>[0]) =>
		bank.state.transactions.push(providerTransaction(overrides));
	const importCsv = (...lines: string[]) =>
		new ImportService(db).commit("budget", {
			accountId,
			fileType: "csv",
			contents: ["Date,Payee,Amount", ...lines].join("\n"),
		});
	const importOfx = (row: {
		fitId: string;
		date: string;
		amount: string;
		name: string;
	}) =>
		new ImportService(db).commit("budget", {
			accountId,
			fileType: "ofx",
			contents: `OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><DTPOSTED>${row.date}<TRNAMT>${row.amount}<FITID>${row.fitId}<NAME>${row.name}</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`,
		});
	const imported = () => rows().filter((row) => row.importId !== null);

	describe("deleted synced rows", () => {
		it("are not imported again when a later sync covers the same window", async () => {
			posted({ externalTransactionId: "TRN-DEL", date: "2025-12-01" });
			posted({ externalTransactionId: "TRN-KEEP", date: "2025-12-02" });
			await sync();
			const synced = rows().find(
				(row) => row.externalTransactionId === "TRN-DEL",
			);

			ledger.delete("budget", synced?.id ?? "", "owner");
			await sync();

			expect(rows().map((row) => row.externalTransactionId)).toEqual([
				"TRN-KEEP",
			]);
		});

		it("include matched rows: deleting one keeps its provider id from coming back or matching another entry", async () => {
			const entered = ledger.create(
				"budget",
				{ accountId, date: "2025-12-01", amount: -700 },
				"owner",
			);
			posted({
				externalTransactionId: "TRN-MATCHED",
				date: "2025-12-02",
				amount: -700,
			});
			await sync();
			expect(byId(entered.id)).toMatchObject({ matchState: "matched" });

			ledger.bulkAction(
				"budget",
				{ transactionIds: [entered.id], action: "delete" },
				"editor",
			);
			const another = ledger.create(
				"budget",
				{ accountId, date: "2025-12-03", amount: -700 },
				"owner",
			);
			await sync();

			expect(rows().map((row) => row.id)).toEqual([another.id]);
			expect(byId(another.id)).toMatchObject({
				matchState: "none",
				externalTransactionId: null,
			});
		});

		it("are removed when their account is deleted", async () => {
			posted({ externalTransactionId: "TRN-GONE", date: "2025-12-01" });
			await sync();
			ledger.delete("budget", rows()[0].id, "owner");
			const tombstones = () =>
				db.select().from(schema.syncedTransactionTombstone).all();
			expect(tombstones()).toEqual([
				expect.objectContaining({
					accountId,
					provider: "simplefin",
					externalTransactionId: "TRN-GONE",
				}),
			]);

			// Only an account without transactions can be deleted.
			for (const row of ledger.list("budget", { accountId }).transactions)
				ledger.delete("budget", row.id, "owner");
			new AccountService(db).delete("budget", accountId, "owner");

			expect(tombstones()).toEqual([]);
		});

		it("include rows that joined a file import", async () => {
			importCsv("2025-12-02,CORNER MARKET,-12.00");
			posted({
				externalTransactionId: "TRN-FILE",
				date: "2025-12-02",
				amount: -1_200,
				originalStatement: "CORNER MARKET",
			});
			await sync();
			const [fileRow] = imported();
			expect(fileRow.externalTransactionId).toBe("TRN-FILE");

			ledger.delete("budget", fileRow.id, "owner");
			await sync();

			expect(rows()).toEqual([]);
		});
	});

	describe("rows already imported from a CSV or OFX file", () => {
		it("worked example: the posted row joins the CSV row, and the manual entry stays unmatched", async () => {
			importCsv("2025-12-02,AMAZON MKTPLACE,-23.45");
			const [csvRow] = imported();
			ledger.bulkAction(
				"budget",
				{ transactionIds: [csvRow.id], action: "set_cleared", cleared: true },
				"owner",
			);
			const manual = ledger.create(
				"budget",
				{ accountId, date: "2025-12-02", amount: -2_345 },
				"owner",
			);
			posted({
				externalTransactionId: "TRN-AMZ",
				date: "2025-12-02",
				amount: -2_345,
				originalStatement: "Amazon Mktplace*AB12",
			});

			await sync();

			expect(rows()).toHaveLength(2);
			expect(byId(csvRow.id)).toMatchObject({
				date: "2025-12-02",
				amount: -2_345,
				cleared: true,
				externalTransactionId: "TRN-AMZ",
				bankConnectionId: "connection",
				matchState: "none",
			});
			expect(byId(manual.id)).toMatchObject({
				cleared: false,
				matchState: "none",
				externalTransactionId: null,
			});

			await sync();

			expect(rows()).toHaveLength(2);
			expect(byId(manual.id)).toMatchObject({ matchState: "none" });
		});

		it("ignores case, punctuation and trailing reference codes, and compares Payees too", async () => {
			importOfx({
				fitId: "FIT-1",
				date: "20251203",
				amount: "-4.50",
				name: "Joe's Coffee, Inc.",
			});
			importCsv("2025-12-04,Corner Market,-12.00");
			posted({
				externalTransactionId: "TRN-JOE",
				date: "2025-12-03",
				amount: -450,
				originalStatement: "JOES COFFEE INC #4471 12/03",
			});
			posted({
				externalTransactionId: "TRN-CORNER",
				date: "2025-12-04",
				amount: -1_200,
				originalStatement: "POS DEBIT 0099812",
				payeeName: "CORNER MARKET",
			});

			await sync();

			expect(rows()).toHaveLength(2);
			expect(
				Object.fromEntries(
					imported().map((row) => [row.date, row.externalTransactionId]),
				),
			).toEqual({ "2025-12-03": "TRN-JOE", "2025-12-04": "TRN-CORNER" });
		});

		it("never treats rows with a different amount or date as already imported", async () => {
			importCsv(
				"2025-12-03,CORNER MARKET,-10.00",
				"2025-12-03,CORNER MARKET,-12.00",
			);
			posted({
				externalTransactionId: "TRN-AMOUNT",
				date: "2025-12-03",
				amount: -1_001,
				originalStatement: "CORNER MARKET",
			});
			posted({
				externalTransactionId: "TRN-DATE",
				date: "2025-12-04",
				amount: -1_200,
				originalStatement: "CORNER MARKET",
			});

			await sync();

			expect(imported().map((row) => row.externalTransactionId)).toEqual([
				null,
				null,
			]);
			expect(
				rows()
					.filter((row) => row.importId === null)
					.map((row) => [row.externalTransactionId, row.date, row.amount]),
			).toEqual(
				expect.arrayContaining([
					["TRN-AMOUNT", "2025-12-03", -1_001],
					["TRN-DATE", "2025-12-04", -1_200],
				]),
			);
			expect(rows()).toHaveLength(4);
		});

		it("treats a reconciled CSV row as already present without writing to it, and imports a second identical posting", async () => {
			importCsv("2025-12-02,AMAZON MKTPLACE,-23.45");
			const [csvRow] = imported();
			ledger.bulkAction(
				"budget",
				{ transactionIds: [csvRow.id], action: "set_cleared", cleared: true },
				"owner",
			);
			const accounts = new AccountService(db);
			accounts.reconcile("budget", {
				accountId,
				date: "2025-12-02",
				statementBalance: accounts.getById("budget", accountId).clearedBalance,
			});
			const reconciled = byId(csvRow.id);
			expect(reconciled).toMatchObject({ reconciled: true });
			posted({
				externalTransactionId: "TRN-AMZ-1",
				date: "2025-12-02",
				amount: -2_345,
				originalStatement: "AMAZON MKTPLACE",
			});

			await sync();
			await sync();

			expect(rows()).toHaveLength(1);
			expect(byId(csvRow.id)).toEqual(reconciled);

			posted({
				externalTransactionId: "TRN-AMZ-2",
				date: "2025-12-02",
				amount: -2_345,
				originalStatement: "AMAZON MKTPLACE",
			});
			await sync();
			await sync();

			expect(byId(csvRow.id)).toEqual(reconciled);
			expect(
				rows()
					.filter((row) => row.id !== csvRow.id)
					.map((row) => row.externalTransactionId),
			).toEqual(["TRN-AMZ-2"]);
		});
	});
});
