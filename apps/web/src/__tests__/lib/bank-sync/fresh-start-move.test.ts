import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { BankAccountLinkService } from "@/lib/bank-sync/account-link-service";
import { listBankConnections } from "@/lib/bank-sync/bank-connection-service";
import { listPendingTransactions } from "@/lib/bank-sync/pending-transactions";
import { createVault, type Vault } from "@/lib/crypto/vault";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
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
const ACCESS_URL = "https://u:p@bridge.example.com/sf";

describe("Fresh Start and Bank Connections", () => {
	let db: ReturnType<typeof createTestDb>;
	let vault: Vault;
	let bank: ReturnType<typeof fakeProvider>;
	let now: Date;
	let links: BankAccountLinkService;
	let accounts: AccountService;
	let ledger: TransactionService;
	let budgets: BudgetService;
	let sourceId: string;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		budgets = new BudgetService(db, { now: () => now });
		sourceId = budgets.create("owner", { name: "Budget A" }).id;
		vault = createVault({ key: KEY });
		db.insert(schema.bankConnection)
			.values({
				id: "connection",
				budgetId: sourceId,
				provider: "simplefin",
				displayName: "SimpleFIN (bridge.example.com)",
				encryptedCredentials: vault.seal(ACCESS_URL),
				externalAccounts: [
					{
						externalAccountId: "ACT-1",
						name: "Everyday Checking",
						institution: "First Bank",
						currency: "USD",
						balance: 100_000,
						balanceDate: "2025-11-25",
					},
					{
						externalAccountId: "ACT-2",
						name: "Old Savings",
						institution: "First Bank",
						currency: "USD",
						balance: 0,
						balanceDate: "2025-11-25",
					},
				],
			})
			.run();
		bank = fakeProvider({
			accounts: [
				providerAccount({ externalAccountId: "ACT-1", balance: 100_000 }),
				providerAccount({ externalAccountId: "ACT-2", name: "Old Savings" }),
			],
			transactions: [
				providerTransaction({
					externalTransactionId: "TRN-1",
					date: "2025-11-10",
					amount: -20_000,
				}),
				providerTransaction({
					externalTransactionId: "TRN-2",
					date: "2025-11-20",
					amount: 5_000,
				}),
			],
		});
		now = new Date("2025-11-25T12:00:00Z");
		links = new BankAccountLinkService(db, {
			vault: () => vault,
			resolveProvider: () => bank.provider,
			now: () => now,
		});
		accounts = new AccountService(db);
		ledger = new TransactionService(db);
	});

	const rowsIn = (budgetId: string, accountId: string) =>
		ledger.list(budgetId, { accountId }).transactions;
	/** Sync Now through the connection's (current) Budget, until it ends. */
	const syncNow = async (budgetId: string) =>
		(await links.syncNow(budgetId, "connection", "owner")).completion;

	async function linkChecking() {
		const { links: created } = await links.link(
			sourceId,
			"connection",
			"owner",
			{
				links: [
					{
						externalAccountId: "ACT-1",
						target: { kind: "new", name: "Checking", type: "checking" },
						syncStartDate: "2025-11-01",
					},
				],
			},
		);
		return created[0].accountId;
	}

	/** The bank posts a new row and reports the new balance. */
	function bankPosts(row: Parameters<typeof providerTransaction>[0]) {
		const posted = providerTransaction(row);
		bank.state.transactions.push(posted);
		bank.state.accounts = bank.state.accounts.map((account) =>
			account.externalAccountId === posted.externalAccountId
				? { ...account, balance: account.balance + posted.amount }
				: account,
		);
	}

	it("moves the connection and its link to the copied Checking, so only the new Budget syncs", async () => {
		const sourceChecking = await linkChecking();

		const fresh = budgets.freshStart("owner", sourceId, {
			name: "Budget B",
			month: "2025-12",
			moveBankConnections: true,
		});

		expect(links.list(sourceId)).toEqual([]);
		expect(listBankConnections(db, sourceId)).toEqual([]);
		const [moved] = links.list(fresh.id);
		const freshChecking = accounts
			.list(fresh.id)
			.find((account) => account.name === "Checking");
		expect(moved).toMatchObject({
			bankConnectionId: "connection",
			accountId: freshChecking?.id,
			externalAccountId: "ACT-1",
		});

		now = new Date("2025-12-03T12:00:00Z");
		bankPosts({
			externalTransactionId: "TRN-3",
			date: "2025-12-02",
			amount: -3_000,
			originalStatement: "COFFEE",
		});
		await syncNow(fresh.id);

		const freshRows = rowsIn(fresh.id, moved.accountId);
		expect(freshRows.map((row) => [row.entryKind, row.amount])).toEqual(
			expect.arrayContaining([
				["opening", 100_000],
				["normal", -3_000],
			]),
		);
		expect(freshRows).toHaveLength(2);
		expect(accounts.getById(fresh.id, moved.accountId).clearedBalance).toBe(
			97_000,
		);
		expect(rowsIn(sourceId, sourceChecking)).toHaveLength(3);
		expect(accounts.getById(sourceId, sourceChecking).clearedBalance).toBe(
			100_000,
		);
	});

	it("keeps the credentials and sync state, and never imports rows the Starting Balance already holds", async () => {
		await linkChecking();
		const stateBeforeMove = bank.requests.length;

		// Starting before the latest synced rows: they are in the Starting Balance.
		const fresh = budgets.freshStart("owner", sourceId, {
			name: "Budget B",
			month: "2025-11",
			moveBankConnections: true,
		});
		const [moved] = links.list(fresh.id);
		expect(moved.syncStartDate).toBe("2025-11-21");

		now = new Date("2025-12-03T12:00:00Z");
		bankPosts({
			externalTransactionId: "TRN-3",
			date: "2025-12-02",
			amount: -3_000,
		});
		const run = await syncNow(fresh.id);

		expect(run?.status).toBe("synced");
		expect(bank.credentialsSeen.at(-1)).toBe(ACCESS_URL);
		expect(bank.requests[stateBeforeMove].syncState).toEqual({
			fetched: stateBeforeMove,
		});
		const rows = rowsIn(fresh.id, moved.accountId);
		expect(rows.map((row) => [row.date, row.entryKind, row.amount])).toEqual(
			expect.arrayContaining([
				["2025-11-01", "opening", 100_000],
				["2025-12-02", "normal", -3_000],
			]),
		);
		expect(rows).toHaveLength(2);
		expect(accounts.getById(fresh.id, moved.accountId).clearedBalance).toBe(
			97_000,
		);

		// A repeat sync, after the Sync Now cooldown, stays idempotent.
		now = new Date("2025-12-03T12:10:00Z");
		await syncNow(fresh.id);
		expect(rowsIn(fresh.id, moved.accountId)).toHaveLength(2);
	});

	it("drops links whose account was not copied", async () => {
		const sourceChecking = await linkChecking();
		const { links: savings } = await links.link(
			sourceId,
			"connection",
			"owner",
			{
				links: [
					{
						externalAccountId: "ACT-2",
						target: { kind: "new", name: "Old Savings", type: "savings" },
						syncStartDate: "2025-11-01",
					},
				],
			},
		);
		accounts.update(sourceId, savings[0].accountId, { closed: true });

		const fresh = budgets.freshStart("owner", sourceId, {
			name: "Budget B",
			month: "2025-12",
			moveBankConnections: true,
		});

		expect(links.list(sourceId)).toEqual([]);
		const moved = links.list(fresh.id);
		expect(moved).toHaveLength(1);
		expect(moved[0]).toMatchObject({
			externalAccountId: "ACT-1",
			accountName: "Checking",
		});
		expect(moved[0].accountId).not.toBe(sourceChecking);
	});

	it("removes the moved connection's Pending Transactions, so the old Budget cannot enter them", async () => {
		const sourceChecking = await linkChecking();
		now = new Date("2025-11-26T12:00:00Z");
		bank.state.transactions.push(
			providerTransaction({
				externalTransactionId: "PENDING-1",
				date: "2025-11-26",
				amount: -1_500,
				pending: true,
			}),
		);
		await syncNow(sourceId);
		expect(
			listPendingTransactions(db, sourceId, { accountId: sourceChecking, now }),
		).toHaveLength(1);

		budgets.freshStart("owner", sourceId, {
			name: "Budget B",
			month: "2025-12",
			moveBankConnections: true,
		});

		expect(listPendingTransactions(db, sourceId, { now })).toEqual([]);
		expect(db.select().from(schema.pendingTransaction).all()).toEqual([]);
	});

	it("refuses to move the connections while a sync is running, and moves nothing", async () => {
		const sourceChecking = await linkChecking();
		let release = () => {};
		bank.state.holdUntil = new Promise<void>((resolve) => {
			release = resolve;
		});
		now = new Date("2025-11-26T12:00:00Z");
		const running = syncNow(sourceId);

		expect(() =>
			budgets.freshStart("owner", sourceId, {
				name: "Budget B",
				month: "2025-12",
				moveBankConnections: true,
			}),
		).toThrowError(expect.objectContaining({ status: 409 }));
		release();
		await running;

		expect(budgets.listForUser("owner").map((row) => row.name)).toEqual([
			"Budget A",
		]);
		expect(links.list(sourceId)).toMatchObject([
			{ bankConnectionId: "connection", accountId: sourceChecking },
		]);
	});

	it("a sync whose fetch began before the move writes nothing, and the next sync imports into the new Budget", async () => {
		const sourceChecking = await linkChecking();
		bankPosts({
			externalTransactionId: "TRN-3",
			date: "2025-12-02",
			amount: -3_000,
		});
		let release = () => {};
		bank.state.holdUntil = new Promise<void>((resolve) => {
			release = resolve;
		});
		now = new Date("2025-12-03T12:00:00Z");
		const running = syncNow(sourceId);
		// The fetch outlives its lease, so Fresh Start is allowed to move.
		now = new Date("2025-12-03T12:16:00Z");
		const fresh = budgets.freshStart("owner", sourceId, {
			name: "Budget B",
			month: "2025-12",
			moveBankConnections: true,
		});
		const [moved] = links.list(fresh.id);
		bank.state.holdUntil = null;
		release();
		const stale = await running;

		expect(stale?.status).toBe("failed");
		expect(rowsIn(sourceId, sourceChecking)).toHaveLength(3);
		expect(rowsIn(fresh.id, moved.accountId)).toEqual([
			expect.objectContaining({ entryKind: "opening" }),
		]);

		now = new Date("2025-12-03T12:30:00Z");
		await syncNow(fresh.id);

		expect(
			rowsIn(fresh.id, moved.accountId).map((row) => [
				row.entryKind,
				row.externalTransactionId,
			]),
		).toEqual(
			expect.arrayContaining([
				["opening", null],
				["normal", "TRN-3"],
			]),
		);
		expect(rowsIn(sourceId, sourceChecking)).toHaveLength(3);
	});

	it("leaves the copies unlinked by default, and the old Budget keeps syncing", async () => {
		const sourceChecking = await linkChecking();

		const fresh = budgets.freshStart("owner", sourceId, {
			name: "Budget B",
			month: "2025-12",
		});

		expect(links.list(fresh.id)).toEqual([]);
		expect(listBankConnections(db, fresh.id)).toEqual([]);
		expect(links.list(sourceId)).toMatchObject([
			{ bankConnectionId: "connection", accountId: sourceChecking },
		]);

		now = new Date("2025-12-03T12:00:00Z");
		bankPosts({
			externalTransactionId: "TRN-3",
			date: "2025-12-02",
			amount: -3_000,
		});
		await syncNow(sourceId);

		expect(accounts.getById(sourceId, sourceChecking).clearedBalance).toBe(
			97_000,
		);
		const freshChecking = accounts
			.list(fresh.id)
			.find((account) => account.name === "Checking");
		expect(freshChecking?.clearedBalance).toBe(100_000);
	});
});
