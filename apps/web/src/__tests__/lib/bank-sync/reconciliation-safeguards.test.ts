import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { BankAccountLinkService } from "@/lib/bank-sync/account-link-service";
import { isImmutableToSync } from "@/lib/bank-sync/reconciliation";
import { syncConnection } from "@/lib/bank-sync/sync-scheduler";
import { createVault, type Vault } from "@/lib/crypto/vault";
import { AccountService } from "@/lib/services/account-service";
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

describe("Bank Sync reconciliation safeguards", () => {
	let db: ReturnType<typeof createTestDb>;
	let vault: Vault;
	let bank: ReturnType<typeof fakeProvider>;
	let links: BankAccountLinkService;
	let ledger: TransactionService;
	let accounts: AccountService;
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
		accounts = new AccountService(db);
		accountId = accounts.create(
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
	const sync = () =>
		syncConnection(db, "connection", {
			clock: () => NOW,
			deps: { vault: () => vault, resolveProvider: () => bank.provider },
		});
	const posted = (overrides: Parameters<typeof providerTransaction>[0]) =>
		bank.state.transactions.push(providerTransaction(overrides));
	/** Reconciles every cleared row through `date` at the current balance. */
	const reconcileThrough = (date: string) =>
		accounts.reconcile("budget", {
			accountId,
			date,
			statementBalance: accounts.getById("budget", accountId).clearedBalance,
		});

	it("worked example: a match still resolves, an unmatched row more than 3 days before the reconciliation is skipped, a later one is imported", async () => {
		ledger.create(
			"budget",
			{ accountId, date: "2025-11-30", amount: -1_000, cleared: true },
			"owner",
		);
		reconcileThrough("2025-11-30");
		const manual = ledger.create(
			"budget",
			{ accountId, date: "2025-11-25", amount: -4_000 },
			"owner",
		);
		posted({ externalTransactionId: "A", date: "2025-11-26", amount: -4_000 });
		posted({ externalTransactionId: "B", date: "2025-11-26", amount: -1_500 });
		posted({ externalTransactionId: "C", date: "2025-11-28", amount: -1_500 });

		await sync();

		expect(
			rows().map(({ date, amount, externalTransactionId, matchState }) => ({
				date,
				amount,
				externalTransactionId,
				matchState,
			})),
		).toEqual(
			expect.arrayContaining([
				{
					date: "2025-11-25",
					amount: -4_000,
					externalTransactionId: "A",
					matchState: "matched",
				},
				{
					date: "2025-11-28",
					amount: -1_500,
					externalTransactionId: "C",
					matchState: "none",
				},
			]),
		);
		expect(rows().find((row) => row.id === manual.id)?.cleared).toBe(true);
		expect(rows().some((row) => row.externalTransactionId === "B")).toBe(false);
		expect(rows()).toHaveLength(3);
	});
	/** Imports TRN-R (Nov 24, -$40.00), then reconciles through Nov 30. */
	async function reconciledSyncedRow() {
		posted({
			externalTransactionId: "TRN-R",
			date: "2025-11-24",
			amount: -4_000,
		});
		await sync();
		reconcileThrough("2025-11-30");
		const row = rows().find((entry) => entry.externalTransactionId === "TRN-R");
		if (!row) throw new Error("TRN-R was not imported");
		return row;
	}

	it("leaves a reconciled row unchanged when the provider changes its amount, and records a warning on the link", async () => {
		const before = await reconciledSyncedRow();
		bank.state.transactions[0] = {
			...bank.state.transactions[0],
			amount: -4_500,
		};

		await sync();
		await sync();

		expect(rows().find((row) => row.id === before.id)).toEqual(before);
		expect(rows()).toHaveLength(1);
		expect(links.list("budget")[0].warnings).toEqual([
			{
				kind: "reconciled_changed",
				transactionId: before.id,
				externalTransactionId: "TRN-R",
				date: "2025-11-24",
				amount: -4_000,
				providerDate: "2025-11-24",
				providerAmount: -4_500,
				at: NOW.toISOString(),
			},
		]);
	});

	it("records no warning when the provider reports a reconciled row unchanged", async () => {
		await reconciledSyncedRow();

		await sync();

		expect(links.list("budget")[0].warnings).toEqual([]);
	});

	it("compares a reconciled matched row with the bank's posted date, not the user's", async () => {
		const entered = ledger.create(
			"budget",
			{ accountId, date: "2025-11-22", amount: -4_000 },
			"owner",
		);
		posted({
			externalTransactionId: "TRN-M",
			date: "2025-11-24",
			amount: -4_000,
		});
		await sync();
		reconcileThrough("2025-11-30");
		const before = rows().find((row) => row.id === entered.id);
		expect(before).toMatchObject({ matchState: "matched", reconciled: true });

		await sync();

		expect(rows().find((row) => row.id === entered.id)).toEqual(before);
		expect(links.list("budget")[0].warnings).toEqual([]);
	});

	it("leaves a reconciled row in place when the provider removes it, and records a warning", async () => {
		const before = await reconciledSyncedRow();
		bank.state.transactions = [];
		bank.state.removedExternalTransactionIds = ["TRN-R"];

		await sync();

		expect(rows()).toEqual([before]);
		expect(links.list("budget")[0].warnings).toEqual([
			{
				kind: "reconciled_removed",
				transactionId: before.id,
				externalTransactionId: "TRN-R",
				date: "2025-11-24",
				amount: -4_000,
				at: NOW.toISOString(),
			},
		]);
	});

	it("records no warning for removals of rows that are not reconciled", async () => {
		posted({
			externalTransactionId: "TRN-U",
			date: "2025-11-24",
			amount: -4_000,
		});
		await sync();
		const before = rows();
		bank.state.transactions = [];
		bank.state.removedExternalTransactionIds = ["TRN-U", "TRN-UNKNOWN"];

		await sync();

		expect(rows()).toEqual(before);
		expect(links.list("budget")[0].warnings).toEqual([]);
	});
});

describe("isImmutableToSync", () => {
	const reconciled = {
		reconciled: true,
		bankConnectionId: "connection",
	} as const;

	it("lets sync keep updating its own reconciled Balance Sync Adjustment", () => {
		expect(
			isImmutableToSync({
				...reconciled,
				entryKind: "adjustment",
				externalTransactionId: "balance-sync:2025-12-07",
			}),
		).toBe(false);
	});

	it.each([
		[
			"a reconciled synced row",
			{ entryKind: "normal", externalTransactionId: "TRN-1" },
		],
		[
			"a synced row whose provider id looks like a Balance Sync Adjustment's",
			{ entryKind: "normal", externalTransactionId: "balance-sync:2025-12-07" },
		],
		[
			"the user's Reconciliation Balance Adjustment",
			{ entryKind: "adjustment", externalTransactionId: null },
		],
		[
			"a Starting Balance",
			{ entryKind: "opening", externalTransactionId: null },
		],
	] as const)("keeps %s immutable", (_label, row) => {
		expect(isImmutableToSync({ ...reconciled, ...row })).toBe(true);
	});
});
