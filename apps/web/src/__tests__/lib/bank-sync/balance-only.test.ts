import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { BankAccountLinkService } from "@/lib/bank-sync/account-link-service";
import { listPendingTransactions } from "@/lib/bank-sync/pending-transactions";
import { syncConnection } from "@/lib/bank-sync/sync-scheduler";
import { createVault, type Vault } from "@/lib/crypto/vault";
import { AccountBalanceSnapshotService } from "@/lib/services/account-balance-snapshot-service";
import { AccountService } from "@/lib/services/account-service";
import { AttachmentService } from "@/lib/services/attachment-service";
import { ServiceError } from "@/lib/services/payee-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { LocalAttachmentStorage } from "@/lib/storage/local-attachment-storage";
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
const DEC_7 = new Date("2025-12-07T15:00:00Z");

describe("Balance Only Sync Mode", () => {
	let db: ReturnType<typeof createTestDb>;
	let vault: Vault;
	let bank: ReturnType<typeof fakeProvider>;
	let now: Date;
	let links: BankAccountLinkService;
	let accounts: AccountService;
	let ledger: TransactionService;
	let snapshots: AccountBalanceSnapshotService;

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
						externalAccountId: "HOUSE",
						name: "Home Value",
						institution: "Estimator",
						currency: "USD",
						balance: 0,
						balanceDate: "2025-12-07",
					},
					{
						externalAccountId: "CHK",
						name: "Everyday Checking",
						institution: "First Bank",
						currency: "USD",
						balance: 0,
						balanceDate: "2025-12-07",
					},
				],
			})
			.run();
		bank = fakeProvider({
			accounts: [
				providerAccount({ externalAccountId: "HOUSE", balance: 0 }),
				providerAccount({ externalAccountId: "CHK", balance: 0 }),
			],
		});
		now = DEC_7;
		links = new BankAccountLinkService(db, {
			vault: () => vault,
			resolveProvider: () => bank.provider,
			now: () => now,
		});
		accounts = new AccountService(db);
		ledger = new TransactionService(db);
		snapshots = new AccountBalanceSnapshotService(db);
	});

	function reportBalance(externalAccountId: string, balance: number) {
		bank.state.accounts = bank.state.accounts.map((account) =>
			account.externalAccountId === externalAccountId
				? { ...account, balance }
				: account,
		);
	}

	function createHouse(openingBalance = 40_000_000) {
		return accounts.create(
			"budget",
			{
				name: "House",
				type: "real_estate",
				openingBalance,
				openingDate: "2025-01-01",
			},
			"owner",
		).id;
	}

	async function linkHouse(accountId: string) {
		const { links: created } = await links.link(
			"budget",
			"connection",
			"owner",
			{
				links: [
					{
						externalAccountId: "HOUSE",
						target: { kind: "existing", accountId },
					},
				],
			},
		);
		return created[0];
	}

	const rowsIn = (accountId: string) =>
		ledger.list("budget", { accountId }).transactions;
	const adjustmentsIn = (accountId: string) =>
		rowsIn(accountId).filter((row) => row.entryKind === "adjustment");
	const syncNow = async () => {
		const outcome = await syncConnection(db, "connection", {
			clock: () => now,
			deps: { vault: () => vault, resolveProvider: () => bank.provider },
		});
		if (outcome.status !== "synced") throw new Error("Expected a sync");
		return outcome.result;
	};

	it("worked example: repeated syncs on one day keep one reconciled Balance Sync Adjustment and one snapshot, both following the bank", async () => {
		const houseId = createHouse(40_000_000);
		reportBalance("HOUSE", 40_500_000);

		const link = await linkHouse(houseId);

		expect(link.syncMode).toBe("balance_only");
		expect(adjustmentsIn(houseId)).toEqual([
			expect.objectContaining({
				date: "2025-12-07",
				amount: 500_000,
				reconciled: true,
				cleared: true,
				payeeName: "Balance Sync Adjustment",
			}),
		]);
		expect(accounts.getById("budget", houseId).workingBalance).toBe(40_500_000);
		expect(snapshots.list("budget", houseId)).toEqual([
			expect.objectContaining({
				date: "2025-12-07",
				balance: 40_500_000,
				source: "sync",
			}),
		]);
		const [first] = adjustmentsIn(houseId);

		reportBalance("HOUSE", 40_600_000);
		await syncNow();

		expect(adjustmentsIn(houseId)).toEqual([
			expect.objectContaining({
				id: first.id,
				date: "2025-12-07",
				amount: 600_000,
				reconciled: true,
				payeeName: "Balance Sync Adjustment",
			}),
		]);
		expect(accounts.getById("budget", houseId).workingBalance).toBe(40_600_000);
		expect(snapshots.list("budget", houseId)).toEqual([
			expect.objectContaining({
				date: "2025-12-07",
				balance: 40_600_000,
				source: "sync",
			}),
		]);
	});

	it("writes no adjustment when the balances already agree, but still records the snapshot", async () => {
		const houseId = createHouse(40_000_000);
		reportBalance("HOUSE", 40_000_000);

		await linkHouse(houseId);

		expect(adjustmentsIn(houseId)).toEqual([]);
		expect(rowsIn(houseId)).toHaveLength(1);
		expect(snapshots.list("budget", houseId)).toEqual([
			expect.objectContaining({
				date: "2025-12-07",
				balance: 40_000_000,
				source: "sync",
			}),
		]);
	});

	it("removes the day's adjustment when a later sync that day reports agreement again", async () => {
		const houseId = createHouse(40_000_000);
		reportBalance("HOUSE", 40_500_000);
		await linkHouse(houseId);

		reportBalance("HOUSE", 40_000_000);
		await syncNow();

		expect(adjustmentsIn(houseId)).toEqual([]);
		expect(accounts.getById("budget", houseId).workingBalance).toBe(40_000_000);
		expect(snapshots.list("budget", houseId)).toEqual([
			expect.objectContaining({ date: "2025-12-07", balance: 40_000_000 }),
		]);
	});

	it("removing the day's adjustment also removes its Attachments' files", async () => {
		const dataDir = mkdtempSync(join(tmpdir(), "openbudget-balance-only-"));
		try {
			const storage = new LocalAttachmentStorage(join(dataDir, "attachments"));
			const houseId = createHouse(40_000_000);
			reportBalance("HOUSE", 40_500_000);
			await linkHouse(houseId);
			const [adjustment] = adjustmentsIn(houseId);
			const { id } = await new AttachmentService(db, storage, {
				maxBytes: 1024,
				maxPerTransaction: 5,
			}).upload(
				"budget",
				adjustment.id,
				{
					filename: "appraisal.pdf",
					bytes: new TextEncoder().encode("%PDF-1.7\n"),
				},
				{ userId: "owner", role: "owner" },
			);
			const file = join(dataDir, "attachments", "budget", id);
			expect(existsSync(file)).toBe(true);

			reportBalance("HOUSE", 40_000_000);
			const outcome = await syncConnection(db, "connection", {
				clock: () => now,
				deps: {
					vault: () => vault,
					resolveProvider: () => bank.provider,
				},
				attachmentStorage: storage,
			});

			expect(outcome.status).toBe("synced");
			expect(adjustmentsIn(houseId)).toEqual([]);
			expect(existsSync(file)).toBe(false);
		} finally {
			rmSync(dataDir, { recursive: true, force: true });
		}
	});

	it("posts a new adjustment and snapshot on each later day, keeping earlier days", async () => {
		const houseId = createHouse(40_000_000);
		reportBalance("HOUSE", 40_500_000);
		await linkHouse(houseId);

		now = new Date("2025-12-08T15:00:00Z");
		reportBalance("HOUSE", 40_450_000);
		await syncNow();

		expect(
			adjustmentsIn(houseId).map(({ date, amount }) => ({ date, amount })),
		).toEqual([
			{ date: "2025-12-08", amount: -50_000 },
			{ date: "2025-12-07", amount: 500_000 },
		]);
		expect(
			snapshots
				.list("budget", houseId)
				.map(({ date, balance }) => ({ date, balance })),
		).toEqual([
			{ date: "2025-12-08", balance: 40_450_000 },
			{ date: "2025-12-07", balance: 40_500_000 },
		]);
	});

	it("imports no transactions or Pending Transactions and asks the provider for balances only", async () => {
		const houseId = createHouse(40_000_000);
		reportBalance("HOUSE", 40_000_000);
		bank.state.transactions.push(
			providerTransaction({
				externalTransactionId: "HOUSE-POSTED",
				externalAccountId: "HOUSE",
				date: "2025-12-06",
				amount: -1_000,
			}),
			providerTransaction({
				externalTransactionId: "HOUSE-PENDING",
				externalAccountId: "HOUSE",
				date: "2025-12-07",
				amount: -2_000,
				pending: true,
			}),
		);

		await linkHouse(houseId);
		const sync = await syncNow();

		expect(sync.importedCount).toBe(0);
		expect(rowsIn(houseId).map((row) => row.entryKind)).toEqual(["opening"]);
		expect(bank.requests.every((request) => request.balancesOnly)).toBe(true);
	});

	it("syncs a Budget Account's transactions and a Tracking Account's balance on one connection, with no posted or Pending Transactions for the Tracking Account", async () => {
		const houseId = createHouse(40_000_000);
		reportBalance("HOUSE", 40_100_000);
		reportBalance("CHK", -1_000);
		bank.state.transactions.push(
			providerTransaction({
				externalTransactionId: "CHK-1",
				externalAccountId: "CHK",
				date: "2025-12-05",
				amount: -1_000,
			}),
			providerTransaction({
				externalTransactionId: "HOUSE-1",
				externalAccountId: "HOUSE",
				date: "2025-12-05",
				amount: -3_000,
			}),
			providerTransaction({
				externalTransactionId: "CHK-PENDING",
				externalAccountId: "CHK",
				date: "2025-12-06",
				amount: -500,
				pending: true,
			}),
			providerTransaction({
				externalTransactionId: "HOUSE-PENDING",
				externalAccountId: "HOUSE",
				date: "2025-12-06",
				amount: -700,
				pending: true,
			}),
		);

		const { links: created } = await links.link(
			"budget",
			"connection",
			"owner",
			{
				links: [
					{
						externalAccountId: "HOUSE",
						target: { kind: "existing", accountId: houseId },
					},
					{
						externalAccountId: "CHK",
						target: { kind: "new", name: "Checking", type: "checking" },
						syncStartDate: "2025-12-01",
					},
				],
			},
		);
		await syncNow();

		const checking = created.find((link) => link.externalAccountId === "CHK");
		expect(checking?.syncMode).toBe("transactions_and_balance");
		expect(
			rowsIn(checking?.accountId ?? "").map((row) => row.externalTransactionId),
		).toEqual(["CHK-1"]);
		expect(
			rowsIn(houseId)
				.map((row) => row.entryKind)
				.sort(),
		).toEqual(["adjustment", "opening"]);
		expect(accounts.getById("budget", houseId).workingBalance).toBe(40_100_000);
		expect(
			listPendingTransactions(db, "budget", { now }).map(
				({ accountId, amount }) => ({
					accountId,
					amount,
				}),
			),
		).toEqual([{ accountId: checking?.accountId, amount: -500 }]);
	});

	it("Create New gives a Tracking Account its Starting Balance from the bank, with no adjustment", async () => {
		reportBalance("HOUSE", 40_500_000);

		const { links: created } = await links.link(
			"budget",
			"connection",
			"owner",
			{
				links: [
					{
						externalAccountId: "HOUSE",
						target: { kind: "new", name: "House", type: "real_estate" },
					},
				],
			},
		);
		const houseId = created[0].accountId;

		expect(created[0].syncMode).toBe("balance_only");
		expect(rowsIn(houseId)).toEqual([
			expect.objectContaining({
				entryKind: "opening",
				amount: 40_500_000,
				payeeName: "Starting Balance",
			}),
		]);
		expect(snapshots.list("budget", houseId)).toEqual([
			expect.objectContaining({ date: "2025-12-07", balance: 40_500_000 }),
		]);
	});

	it("Create New gives a Loan Account the bank's debt and terms the user can fill in", async () => {
		reportBalance("HOUSE", -28_450_000);

		const { links: created } = await links.link(
			"budget",
			"connection",
			"owner",
			{
				links: [
					{
						externalAccountId: "HOUSE",
						target: { kind: "new", name: "Mortgage", type: "loan_mortgage" },
					},
				],
			},
		);
		const [{ accountId, syncMode }] = created;

		expect(syncMode).toBe("balance_only");
		expect(accounts.getById("budget", accountId)).toMatchObject({
			type: "loan_mortgage",
			onBudget: false,
			workingBalance: -28_450_000,
			loanTerms: {
				aprBasisPoints: 0,
				minimumPayment: 0,
				monthlyEscrowFees: 0,
				paymentDueDay: 1,
			},
		});
		expect(
			accounts.update("budget", accountId, {
				loanTerms: { aprBasisPoints: 625 },
			}).loanTerms,
		).toMatchObject({ aprBasisPoints: 625 });
	});

	it.each([
		["an existing", () => ({ kind: "existing" as const, accountId: "" })],
		[
			"a new",
			() => ({
				kind: "new" as const,
				name: "Checking",
				type: "checking" as const,
			}),
		],
	])("rejects Balance Only for %s Budget Account", async (_label, target) => {
		const checkingId = accounts.create(
			"budget",
			{ name: "Checking", type: "checking" },
			"owner",
		).id;
		const chosen = target();
		const error = await serviceError(() =>
			links.link("budget", "connection", "owner", {
				links: [
					{
						externalAccountId: "CHK",
						target:
							chosen.kind === "existing"
								? { kind: "existing", accountId: checkingId }
								: chosen,
						syncMode: "balance_only",
					},
				],
			}),
		);

		expect(error.status).toBe(422);
		expect(links.list("budget")).toEqual([]);
		expect(bank.requests).toEqual([]);
	});

	it("updates only its own adjustment: the user's reconciled rows and Reconciliation Balance Adjustment stay as they are", async () => {
		const houseId = createHouse(40_000_000);
		reportBalance("HOUSE", 40_500_000);
		await linkHouse(houseId);
		accounts.reconcile("budget", {
			accountId: houseId,
			date: "2025-12-07",
			statementBalance: 40_700_000,
			createAdjustment: true,
		});
		const userRows = () =>
			rowsIn(houseId).filter(
				(row) => row.payeeName !== "Balance Sync Adjustment",
			);
		const before = userRows();
		expect(before).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					payeeName: "Reconciliation Balance Adjustment",
					amount: 200_000,
					reconciled: true,
				}),
			]),
		);

		reportBalance("HOUSE", 40_800_000);
		await syncNow();

		expect(userRows()).toEqual(before);
		expect(adjustmentsIn(houseId)).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					payeeName: "Balance Sync Adjustment",
					amount: 600_000,
				}),
			]),
		);
		expect(accounts.getById("budget", houseId).workingBalance).toBe(40_800_000);
	});

	describe("changing the Sync Mode later", () => {
		it("lets an Owner switch a Tracking Account to Transactions + Balance, importing only rows after the switch", async () => {
			const houseId = createHouse(40_000_000);
			reportBalance("HOUSE", 40_000_000);
			const link = await linkHouse(houseId);
			bank.state.transactions.push(
				providerTransaction({
					externalTransactionId: "HOUSE-OLD",
					externalAccountId: "HOUSE",
					date: "2025-12-07",
					amount: -1_000,
				}),
				providerTransaction({
					externalTransactionId: "HOUSE-NEW",
					externalAccountId: "HOUSE",
					date: "2025-12-08",
					amount: -2_000,
				}),
			);

			const updated = links.setSyncMode(
				"budget",
				"connection",
				link.id,
				"owner",
				{
					syncMode: "transactions_and_balance",
				},
			);
			now = new Date("2025-12-08T15:00:00Z");
			reportBalance("HOUSE", 39_998_000);
			await syncNow();

			expect(updated).toMatchObject({
				syncMode: "transactions_and_balance",
				syncStartDate: "2025-12-08",
			});
			expect(
				rowsIn(houseId)
					.filter((row) => row.externalTransactionId)
					.map((row) => row.externalTransactionId),
			).toEqual(["HOUSE-NEW"]);
			expect(adjustmentsIn(houseId)).toEqual([]);
		});

		it("lets an Owner switch a Tracking Account back to Balance Only", async () => {
			const houseId = createHouse(40_000_000);
			const link = await linkHouse(houseId);
			links.setSyncMode("budget", "connection", link.id, "owner", {
				syncMode: "transactions_and_balance",
			});

			const updated = links.setSyncMode(
				"budget",
				"connection",
				link.id,
				"owner",
				{
					syncMode: "balance_only",
				},
			);
			reportBalance("HOUSE", 40_200_000);
			await syncNow();

			expect(updated.syncMode).toBe("balance_only");
			expect(adjustmentsIn(houseId)).toEqual([
				expect.objectContaining({ amount: 200_000, date: "2025-12-07" }),
			]);
		});

		it("switching back to Balance Only removes the account's Pending Transactions", async () => {
			const houseId = createHouse(40_000_000);
			reportBalance("HOUSE", 40_000_000);
			const link = await linkHouse(houseId);
			links.setSyncMode("budget", "connection", link.id, "owner", {
				syncMode: "transactions_and_balance",
			});
			now = new Date("2025-12-08T15:00:00Z");
			bank.state.transactions.push(
				providerTransaction({
					externalTransactionId: "HOUSE-PENDING",
					externalAccountId: "HOUSE",
					date: "2025-12-08",
					amount: -2_000,
					pending: true,
				}),
			);
			await syncNow();
			expect(listPendingTransactions(db, "budget", { now })).toHaveLength(1);

			links.setSyncMode("budget", "connection", link.id, "owner", {
				syncMode: "balance_only",
			});

			expect(db.select().from(schema.pendingTransaction).all()).toEqual([]);
		});

		it("rejects Balance Only for a Budget Account", async () => {
			const { links: created } = await links.link(
				"budget",
				"connection",
				"owner",
				{
					links: [
						{
							externalAccountId: "CHK",
							target: { kind: "new", name: "Checking", type: "checking" },
						},
					],
				},
			);

			const error = await serviceError(() =>
				links.setSyncMode("budget", "connection", created[0].id, "owner", {
					syncMode: "balance_only",
				}),
			);

			expect(error.status).toBe(422);
			expect(links.list("budget")[0].syncMode).toBe("transactions_and_balance");
		});

		it.each(["editor", "viewer"] as const)(
			"does not let an %s change the Sync Mode",
			async (role) => {
				const link = await linkHouse(createHouse());

				const error = await serviceError(() =>
					links.setSyncMode("budget", "connection", link.id, role, {
						syncMode: "transactions_and_balance",
					}),
				);

				expect(error.status).toBe(403);
				expect(links.list("budget")[0].syncMode).toBe("balance_only");
			},
		);

		it("returns 404 for a link in another Budget", async () => {
			const error = await serviceError(() =>
				links.setSyncMode("other-budget", "connection", "missing", "owner", {
					syncMode: "balance_only",
				}),
			);

			expect(error.status).toBe(404);
		});
	});

	it("updates Balance Only links alongside Transactions + Balance links on a mixed-mode SimpleFIN connection", async () => {
		const epoch = (date: string) => Date.parse(`${date}T00:00:00Z`) / 1000;
		let houseBalance = "405000.00";
		let checkingBalance = "1200.00";
		const fetchMock = vi.fn(async (pinnedUrl: string) => {
			const params = new URL(pinnedUrl).searchParams;
			const requestedAccounts = params.getAll("account");
			const allAccounts = [
				{
					id: "HOUSE",
					name: "Home Value",
					currency: "USD",
					balance: houseBalance,
					"balance-date": epoch("2025-12-07"),
					transactions: [
						{
							id: "HOUSE-IGNORED-TX",
							posted: epoch("2025-12-06"),
							amount: "-100.00",
							description: "SHOULD NOT IMPORT ON BALANCE ONLY",
						},
					],
				},
				{
					id: "CHK",
					name: "Everyday Checking",
					currency: "USD",
					balance: checkingBalance,
					"balance-date": epoch("2025-12-07"),
					transactions: [
						{
							id: "CHK-TX-1",
							posted: epoch("2025-12-06"),
							amount: "-25.00",
							description: "GROCERIES",
						},
					],
				},
			];
			const filtered =
				requestedAccounts.length > 0
					? allAccounts.filter((acc) => requestedAccounts.includes(acc.id))
					: allAccounts;
			return Response.json({
				errlist: [],
				connections: [],
				accounts: filtered,
			});
		});

		const providerDeps = {
			fetch: fetchMock,
			lookup: async () => [{ address: "93.184.215.14", family: 4 as const }],
		};
		const realSimplefinLinks = new BankAccountLinkService(db, {
			vault: () => vault,
			providerDeps,
			now: () => now,
		});
		const houseId = createHouse(40_000_000);

		const { links: created } = await realSimplefinLinks.link(
			"budget",
			"connection",
			"owner",
			{
				links: [
					{
						externalAccountId: "CHK",
						target: { kind: "new", name: "Checking", type: "checking" },
						syncStartDate: "2025-12-01",
					},
					{
						externalAccountId: "HOUSE",
						target: { kind: "existing", accountId: houseId },
						syncMode: "balance_only",
					},
				],
			},
		);

		const checkingLink = created.find((l) => l.externalAccountId === "CHK");
		const houseLink = created.find((l) => l.externalAccountId === "HOUSE");
		if (!checkingLink || !houseLink) throw new Error("Expected both links");

		expect(houseLink.lastSyncedBalance).toBe(40_500_000);
		expect(accounts.getById("budget", houseId).workingBalance).toBe(40_500_000);
		expect(
			rowsIn(houseId).some(
				(row) => row.externalTransactionId === "HOUSE-IGNORED-TX",
			),
		).toBe(false);
		expect(
			rowsIn(checkingLink.accountId).some(
				(row) => row.externalTransactionId === "CHK-TX-1",
			),
		).toBe(true);

		// Subsequent connection sync updates HOUSE balance and snapshot too.
		houseBalance = "408000.00";
		checkingBalance = "1175.00";
		const syncOutcome = await syncConnection(db, "connection", {
			clock: () => now,
			deps: { vault: () => vault, providerDeps },
		});
		expect(syncOutcome.status).toBe("synced");

		const updatedHouseLink = realSimplefinLinks
			.list("budget")
			.find((l) => l.id === houseLink.id);
		expect(updatedHouseLink?.lastSyncedBalance).toBe(40_800_000);
		expect(accounts.getById("budget", houseId).workingBalance).toBe(40_800_000);
		expect(snapshots.list("budget", houseId)).toEqual([
			expect.objectContaining({
				date: "2025-12-07",
				balance: 40_800_000,
				source: "sync",
			}),
		]);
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
