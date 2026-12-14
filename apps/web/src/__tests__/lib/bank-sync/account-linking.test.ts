import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { BankAccountLinkService } from "@/lib/bank-sync/account-link-service";
import {
	BankConnectionService,
	listBankConnections,
} from "@/lib/bank-sync/bank-connection-service";
import { BankSyncProviderError } from "@/lib/bank-sync/types";
import { dayDistance } from "@/lib/contracts/common";
import { createVault, type Vault } from "@/lib/crypto/vault";
import { AccountService } from "@/lib/services/account-service";
import { CategoryService } from "@/lib/services/category-service";
import { ServiceError } from "@/lib/services/payee-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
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
const NOW = new Date("2025-12-01T12:00:00Z");

describe("Bank Account linking, backfill and Sync Now", () => {
	let db: ReturnType<typeof createTestDb>;
	let vault: Vault;
	let bank: ReturnType<typeof fakeProvider>;
	let service: BankAccountLinkService;
	let accounts: AccountService;
	let ledger: TransactionService;

	beforeEach(() => {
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
						balance: 100_000,
						balanceDate: "2025-12-01",
					},
				],
			})
			.run();
		bank = fakeProvider({
			accounts: [providerAccount({ balance: 100_000 })],
		});
		service = new BankAccountLinkService(db, {
			vault: () => vault,
			resolveProvider: () => bank.provider,
			now: () => NOW,
		});
		accounts = new AccountService(db);
		ledger = new TransactionService(db);
	});

	const rowsIn = (accountId: string) =>
		ledger.list("budget", { accountId }).transactions;

	it("Create New sets the Starting Balance so the cleared balance equals the bank's, and Sync Now changes nothing", async () => {
		bank.state.transactions.push(
			providerTransaction({
				externalTransactionId: "TRN-1",
				date: "2025-11-10",
				amount: -20_000,
				originalStatement: "GROCERY MART",
			}),
			providerTransaction({
				externalTransactionId: "TRN-2",
				date: "2025-11-20",
				amount: 5_000,
				originalStatement: "REFUND",
			}),
		);

		const { links } = await service.link("budget", "connection", "owner", {
			links: [
				{
					externalAccountId: "ACT-1",
					target: { kind: "new", name: "Checking", type: "checking" },
					syncStartDate: "2025-11-01",
				},
			],
		});
		const accountId = links[0].accountId;

		expect(accounts.getById("budget", accountId).clearedBalance).toBe(100_000);
		const opening = rowsIn(accountId).find(
			(row) => row.entryKind === "opening",
		);
		expect(opening).toMatchObject({
			amount: 115_000,
			date: "2025-10-31",
			payeeName: "Starting Balance",
		});
		expect(rowsIn(accountId)).toHaveLength(3);
		expect(links[0]).toMatchObject({
			externalAccountId: "ACT-1",
			syncMode: "transactions_and_balance",
			syncStartDate: "2025-11-01",
			lastSyncedBalance: 100_000,
			lastSyncedBalanceAt: NOW.toISOString(),
		});

		await (await service.syncNow("budget", "connection", "editor")).completion;

		expect(accounts.getById("budget", accountId).clearedBalance).toBe(100_000);
		expect(rowsIn(accountId)).toHaveLength(3);
		expect(listBankConnections(db, "budget")[0].status).toBe("active");
	});

	it("requests a 200-day SimpleFIN backfill in windows of at most 90 days that cover the range with no gaps", async () => {
		const epoch = (date: string) => Date.parse(`${date}T00:00:00Z`) / 1000;
		const toDay = (seconds: number) =>
			new Date(seconds * 1000).toISOString().slice(0, 10);
		const windows: { start: string; endExclusive: string }[] = [];
		const fetch = vi.fn(async (url: string) => {
			const params = new URL(url).searchParams;
			const start = Number(params.get("start-date"));
			const end = Number(params.get("end-date"));
			windows.push({ start: toDay(start), endExclusive: toDay(end) });
			const posted = [epoch("2025-05-16"), epoch("2025-09-01")].filter(
				(at) => at >= start && at < end,
			);
			return Response.json({
				errlist: [],
				connections: [],
				accounts: [
					{
						id: "ACT-1",
						name: "Everyday Checking",
						currency: "USD",
						balance: "1000.00",
						"balance-date": epoch("2025-12-01"),
						transactions: posted.map((at) => ({
							id: `TRN-${at}`,
							posted: at,
							amount: "-10.00",
							description: "CARD PURCHASE",
						})),
					},
				],
			});
		});
		const simplefin = new BankAccountLinkService(db, {
			vault: () => vault,
			providerDeps: {
				fetch,
				lookup: async () => [{ address: "93.184.215.14", family: 4 }],
			},
			now: () => NOW,
		});

		const { links } = await simplefin.link("budget", "connection", "owner", {
			links: [
				{
					externalAccountId: "ACT-1",
					target: { kind: "new", name: "Checking", type: "checking" },
					syncStartDate: "2025-05-16",
				},
			],
		});

		expect(windows).toEqual([
			{ start: "2025-05-16", endExclusive: "2025-08-14" },
			{ start: "2025-08-14", endExclusive: "2025-11-12" },
			{ start: "2025-11-12", endExclusive: "2025-12-02" },
		]);
		for (const window of windows) {
			expect(
				dayDistance(window.start, window.endExclusive),
			).toBeLessThanOrEqual(90);
		}
		const rows = rowsIn(links[0].accountId);
		expect(rows.filter((row) => row.externalTransactionId)).toHaveLength(2);
		expect(accounts.getById("budget", links[0].accountId).clearedBalance).toBe(
			100_000,
		);
	});

	it("Link to Existing defaults the Sync Start Date to the day after the latest transaction, skips earlier rows and keeps the Starting Balance", async () => {
		const existing = accounts.create(
			"budget",
			{
				name: "Checking",
				type: "checking",
				openingBalance: 50_000,
				openingDate: "2025-11-01",
			},
			"owner",
		);
		ledger.create(
			"budget",
			{ accountId: existing.id, date: "2025-11-30", amount: -2_500 },
			"owner",
		);
		const openingBefore = rowsIn(existing.id).find(
			(row) => row.entryKind === "opening",
		);
		bank.state.transactions.push(
			providerTransaction({
				externalTransactionId: "OLD",
				date: "2025-11-30",
				amount: -2_500,
			}),
			providerTransaction({
				externalTransactionId: "NEW",
				date: "2025-12-01",
				amount: -700,
				originalStatement: "BAKERY",
			}),
		);

		const { links } = await service.link("budget", "connection", "owner", {
			links: [
				{
					externalAccountId: "ACT-1",
					target: { kind: "existing", accountId: existing.id },
				},
			],
		});

		expect(links[0].syncStartDate).toBe("2025-12-01");
		const rows = rowsIn(existing.id);
		expect(rows.map((row) => row.originalStatement ?? row.payeeName)).toEqual(
			expect.arrayContaining(["BAKERY"]),
		);
		expect(rows).toHaveLength(3);
		expect(rows.some((row) => row.externalTransactionId === "OLD")).toBe(false);
		expect(rows.find((row) => row.entryKind === "opening")).toEqual(
			openingBefore,
		);
		expect(accounts.getById("budget", existing.id).workingBalance).toBe(
			50_000 - 2_500 - 700,
		);
	});

	async function linkNewChecking(syncStartDate = "2025-11-01") {
		const { links } = await service.link("budget", "connection", "owner", {
			links: [
				{
					externalAccountId: "ACT-1",
					target: { kind: "new", name: "Checking", type: "checking" },
					syncStartDate,
				},
			],
		});
		return links[0].accountId;
	}

	it("runs Transaction Rules on imported rows, which land cleared and Needs Review with their Original Statement", async () => {
		const categories = new CategoryService(db);
		const group = categories.createGroup("budget", { name: "Monthly" });
		const groceries = categories.createCategory("budget", group.id, {
			name: "Groceries",
		});
		new TransactionRuleService(db).create(
			"budget",
			{
				name: "Grocery Mart",
				conditions: [
					{
						field: "originalStatement",
						operator: "contains",
						value: "GROCERY MART",
					},
				],
				actions: {
					setPayeeName: "Grocery Mart",
					classification: { type: "setCategory", categoryId: groceries.id },
				},
			},
			"owner",
		);
		bank.state.transactions.push(
			providerTransaction({
				externalTransactionId: "TRN-1",
				date: "2025-11-10",
				amount: -4_200,
				originalStatement: "GROCERY MART #12 SPRINGFIELD",
				payeeName: "GROCERY MART SPRINGFIELD",
			}),
		);

		const accountId = await linkNewChecking();

		const [imported] = rowsIn(accountId).filter(
			(row) => row.externalTransactionId,
		);
		expect(imported).toMatchObject({
			amount: -4_200,
			payeeName: "Grocery Mart",
			categoryId: groceries.id,
			originalStatement: "GROCERY MART #12 SPRINGFIELD",
			cleared: true,
			reviewStatus: "needs_review",
			externalTransactionId: "TRN-1",
			bankConnectionId: "connection",
			importId: null,
		});
	});

	it("never duplicates a row when Sync Now re-reads an overlapping window, and imports rows that are new", async () => {
		bank.state.transactions.push(
			providerTransaction({
				externalTransactionId: "TRN-1",
				date: "2025-11-25",
			}),
		);
		const accountId = await linkNewChecking();
		const syncedIds = () =>
			rowsIn(accountId)
				.flatMap((row) => row.externalTransactionId ?? [])
				.sort();

		bank.state.transactions.push(
			providerTransaction({
				externalTransactionId: "TRN-2",
				date: "2025-12-01",
			}),
		);
		let clock = new Date("2025-12-03T12:00:00Z");
		const later = new BankAccountLinkService(db, {
			vault: () => vault,
			resolveProvider: () => bank.provider,
			now: () => clock,
		});
		const first = await (await later.syncNow("budget", "connection", "owner"))
			.completion;
		// After the Sync Now cooldown.
		clock = new Date("2025-12-03T12:10:00Z");
		const second = await (await later.syncNow("budget", "connection", "owner"))
			.completion;

		expect(syncedIds()).toEqual(["TRN-1", "TRN-2"]);
		expect(first).toMatchObject({ result: { ok: true, importedCount: 1 } });
		expect(second).toMatchObject({ result: { ok: true, importedCount: 0 } });
		// The overlap re-reads days before the last sync.
		expect(bank.requests.at(-1)?.window?.start).toBe("2025-11-19");
	});

	it("rejects linking an account that is already linked to an external account", async () => {
		const accountId = await linkNewChecking();
		bank.state.accounts.push(
			providerAccount({ externalAccountId: "ACT-2", name: "Savings" }),
		);
		db.update(schema.bankConnection)
			.set({
				externalAccounts: [
					...listBankConnections(db, "budget")[0].externalAccounts,
					{
						externalAccountId: "ACT-2",
						name: "Savings",
						institution: null,
						currency: "USD",
						balance: 0,
						balanceDate: "2025-12-01",
					},
				],
			})
			.run();

		const error = await serviceError(() =>
			service.link("budget", "connection", "owner", {
				links: [
					{
						externalAccountId: "ACT-2",
						target: { kind: "existing", accountId },
					},
				],
			}),
		);

		expect(error.status).toBe(409);
		expect(service.list("budget")).toHaveLength(1);
	});

	it("lets only the Owner map accounts, Editor and Owner Sync Now, and not Viewers", async () => {
		const linkAs = (role: "editor" | "viewer") =>
			service.link("budget", "connection", role, {
				links: [
					{
						externalAccountId: "ACT-1",
						target: { kind: "new", name: "Checking", type: "checking" },
					},
				],
			});

		expect((await serviceError(() => linkAs("editor"))).status).toBe(403);
		expect((await serviceError(() => linkAs("viewer"))).status).toBe(403);
		expect(
			(
				await serviceError(() =>
					service.syncNow("budget", "connection", "viewer"),
				)
			).status,
		).toBe(403);
		expect(service.list("budget")).toEqual([]);
		expect(bank.requests).toEqual([]);

		await linkNewChecking();
		await expect(
			service.syncNow("budget", "connection", "editor"),
		).resolves.toMatchObject({ result: { started: true } });
	});

	it("records a provider failure on the connection and imports nothing", async () => {
		const accountId = await linkNewChecking();
		const before = rowsIn(accountId);
		bank.state.failWith = new BankSyncProviderError(
			"auth",
			"SimpleFIN rejected the saved credentials. Reconnect SimpleFIN with a new Setup Token.",
		);

		const { completion } = await service.syncNow(
			"budget",
			"connection",
			"owner",
		);
		const run = await completion;

		expect(run).toMatchObject({
			status: "failed",
			result: {
				ok: false,
				error:
					"SimpleFIN rejected the saved credentials. Reconnect SimpleFIN with a new Setup Token.",
				importedCount: 0,
			},
		});
		const connection = listBankConnections(db, "budget")[0];
		expect(connection).toMatchObject({
			status: "reconnect_required",
			lastError:
				"SimpleFIN rejected the saved credentials. Reconnect SimpleFIN with a new Setup Token.",
		});
		expect(rowsIn(accountId)).toEqual(before);
		expect(JSON.stringify(connection)).not.toContain("u:p@");
	});

	it("rejects moving a synced row into an account that already holds the same external transaction", async () => {
		bank.state.transactions.push(providerTransaction({ date: "2025-11-20" }));
		const accountId = await linkNewChecking();
		const other = accounts.create(
			"budget",
			{ name: "Other", type: "checking" },
			"owner",
		);
		db.insert(schema.transaction)
			.values({
				id: "other-synced",
				accountId: other.id,
				date: "2025-11-20",
				amount: -1_000,
				externalTransactionId: "TRN-1",
			})
			.run();
		const synced = rowsIn(accountId).find(
			(row) => row.externalTransactionId === "TRN-1",
		);

		const error = await serviceError(() =>
			ledger.bulkAction(
				"budget",
				{
					action: "move_to_account",
					destinationAccountId: other.id,
					transactionIds: [synced?.id ?? ""],
				},
				"owner",
			),
		);

		expect(error.status).toBe(409);
		expect(rowsIn(accountId)).toContainEqual(synced);
	});

	it("keeps synced rows when the Bank Connection is disconnected", async () => {
		bank.state.transactions.push(providerTransaction({ date: "2025-11-20" }));
		const accountId = await linkNewChecking();
		const balance = accounts.getById("budget", accountId).clearedBalance;

		new BankConnectionService(db, { vault: () => vault }).disconnect(
			"budget",
			"connection",
			"owner",
		);

		expect(service.list("budget")).toEqual([]);
		expect(accounts.getById("budget", accountId).clearedBalance).toBe(balance);
		expect(
			rowsIn(accountId).find((row) => row.externalTransactionId === "TRN-1"),
		).toMatchObject({ bankConnectionId: null, cleared: true });
	});

	it("links a new Investment Account off-budget and defaults Sync Mode to Balance Only", async () => {
		const { links } = await service.link("budget", "connection", "owner", {
			links: [
				{
					externalAccountId: "ACT-1",
					target: {
						kind: "new",
						name: "Vanguard Brokerage",
						type: "inv_brokerage",
					},
				},
			],
		});
		expect(links).toHaveLength(1);
		expect(links[0]).toMatchObject({
			accountName: "Vanguard Brokerage",
			accountType: "inv_brokerage",
			syncMode: "balance_only",
		});
		const created = accounts.getById("budget", links[0].accountId);
		expect(created).toMatchObject({
			type: "inv_brokerage",
			onBudget: false,
			valuationMode: "balance_only",
		});
		expect(created.workingBalance).toBe(created.clearedBalance);
		expect(created.workingBalance).not.toBe(0);
	});

	it("values a new Investment Account from its ledger even when it syncs Transactions + Balance", async () => {
		const { links } = await service.link("budget", "connection", "owner", {
			links: [
				{
					externalAccountId: "ACT-1",
					syncMode: "transactions_and_balance",
					target: {
						kind: "new",
						name: "Vanguard Brokerage",
						type: "inv_brokerage",
					},
				},
			],
		});
		expect(links[0].syncMode).toBe("transactions_and_balance");
		const created = accounts.getById("budget", links[0].accountId);
		expect(created).toMatchObject({
			type: "inv_brokerage",
			valuationMode: "balance_only",
		});
		// Holdings mode would show $0 here, as nothing syncs Holdings yet.
		expect(created.workingBalance).not.toBe(0);
	});
});

async function serviceError(action: () => unknown): Promise<ServiceError> {
	try {
		await action();
	} catch (error) {
		if (error instanceof ServiceError) return error;
		throw error;
	}
	throw new Error("Expected a ServiceError");
}
