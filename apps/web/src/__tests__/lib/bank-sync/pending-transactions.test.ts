import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { BankAccountLinkService } from "@/lib/bank-sync/account-link-service";
import { BankConnectionService } from "@/lib/bank-sync/bank-connection-service";
import {
	enterPendingTransaction,
	listPendingTransactions,
} from "@/lib/bank-sync/pending-transactions";
import {
	syncConnection,
	syncDueConnections,
} from "@/lib/bank-sync/sync-scheduler";
import type { ProviderTransaction } from "@/lib/bank-sync/types";
import { monthsReportPeriod } from "@/lib/contracts/report-period";
import { createVault, type Vault } from "@/lib/crypto/vault";
import { AccountService } from "@/lib/services/account-service";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { CategoryService } from "@/lib/services/category-service";
import { computeForecastActuals } from "@/lib/services/forecast-actual-service";
import { ReportService } from "@/lib/services/report-service";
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

describe("Pending Transactions", () => {
	let db: ReturnType<typeof createTestDb>;
	let vault: Vault;
	let bank: ReturnType<typeof fakeProvider>;
	let links: BankAccountLinkService;
	let ledger: TransactionService;
	let accountId: string;
	let now: Date;

	beforeEach(async () => {
		now = new Date("2025-12-01T12:00:00Z");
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
			now: () => now,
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

	const sync = () =>
		syncConnection(db, "connection", {
			clock: () => now,
			deps: { vault: () => vault, resolveProvider: () => bank.provider },
		});
	const at = (iso: string) => {
		now = new Date(iso);
	};
	/** Replaces what the bank currently reports. */
	const bankReports = (...rows: Partial<ProviderTransaction>[]) => {
		bank.state.transactions = rows.map((row) => providerTransaction(row));
	};
	const pending = () =>
		listPendingTransactions(db, "budget", { accountId, now });
	const enter = (
		id: string,
		role: "owner" | "editor" | "viewer",
		budgetId = "budget",
	) => enterPendingTransaction(db, budgetId, id, role, { now });
	const rows = () =>
		ledger
			.list("budget", { accountId })
			.transactions.filter((row) => row.entryKind === "normal");
	const totals = () => ({
		account: new AccountService(db).getById("budget", accountId),
		grid: new BudgetGridService(db).getGridData("budget", "2025-12"),
		report: new ReportService(db).getIncomeExpense(
			"budget",
			monthsReportPeriod("2025-11", "2025-12"),
		),
		actual: computeForecastActuals(db, "budget", "2025-11", "2025-12"),
	});

	it("lists a pending row as a Pending Transaction without changing any balance, Ready to Assign, Actual or Report total", async () => {
		const before = totals();
		bankReports(
			{
				externalTransactionId: "P1",
				date: "2025-12-01",
				amount: -4_210,
				originalStatement: "STARBUCKS #123",
				payeeName: "Starbucks",
				pending: true,
			},
			{
				externalTransactionId: "P2",
				date: "2025-11-30",
				amount: 50_000,
				originalStatement: "PAYROLL",
				pending: true,
			},
		);

		await sync();

		expect(pending()).toEqual([
			expect.objectContaining({
				accountId,
				date: "2025-12-01",
				amount: -4_210,
				originalStatement: "STARBUCKS #123",
				payeeName: "Starbucks",
			}),
			expect.objectContaining({ amount: 50_000, payeeName: null }),
		]);
		expect(rows()).toEqual([]);
		expect(totals()).toEqual(before);
	});

	it("replaces a pending row with its posted row by external id, or by sign and exact amount within ±7 days, but not at 8 days", async () => {
		bankReports(
			{
				externalTransactionId: "SAME",
				date: "2025-11-20",
				amount: -700,
				pending: true,
			},
			{
				externalTransactionId: "P7",
				date: "2025-11-20",
				amount: -1_500,
				pending: true,
			},
			{
				externalTransactionId: "P8",
				date: "2025-11-20",
				amount: -2_500,
				pending: true,
			},
			{
				externalTransactionId: "SIGN",
				date: "2025-11-20",
				amount: 3_500,
				pending: true,
			},
		);
		await sync();
		expect(pending()).toHaveLength(4);

		at("2025-11-28T12:00:00Z");
		bankReports(
			// Posts on another day, for a different amount (a tip), same id.
			{ externalTransactionId: "SAME", date: "2025-11-22", amount: -800 },
			{ externalTransactionId: "T7", date: "2025-11-27", amount: -1_500 },
			{ externalTransactionId: "T8", date: "2025-11-28", amount: -2_500 },
			{ externalTransactionId: "TS", date: "2025-11-21", amount: -3_500 },
		);
		await sync();

		expect(
			pending()
				.map((row) => row.amount)
				.sort((a, b) => a - b),
		).toEqual([-2_500, 3_500]);
		expect(
			rows().map((row) => [row.externalTransactionId, row.amount, row.cleared]),
		).toEqual([
			["T8", -2_500, true],
			["T7", -1_500, true],
			["SAME", -800, true],
			["TS", -3_500, true],
		]);
	});

	it("worked example: an Entered-Now row is matched by its posting before a manual entry, keeps its Category, and moves the balance once", async () => {
		const group = new CategoryService(db).createGroup("budget", {
			name: "Food",
		});
		const coffee = new CategoryService(db).createCategory("budget", group.id, {
			name: "Coffee",
		});
		const balance = () =>
			new AccountService(db).getById("budget", accountId).workingBalance;
		const startingBalance = balance();
		bankReports({
			externalTransactionId: "P1",
			date: "2025-12-01",
			amount: -4_210,
			originalStatement: "STARBUCKS",
			payeeName: "Starbucks",
			pending: true,
		});
		await sync();

		const entered = enter(pending()[0].id, "editor");
		ledger.update("budget", entered.id, { categoryId: coffee.id }, "editor");
		expect(pending()).toEqual([]);
		expect(balance()).toBe(startingBalance - 4_210);
		const manual = ledger.create(
			"budget",
			{ accountId, date: "2025-12-03", amount: -4_210, payeeName: "Cafe" },
			"owner",
		);
		const beforePosting = balance();

		at("2025-12-03T18:00:00Z");
		bankReports({
			externalTransactionId: "T9",
			date: "2025-12-03",
			amount: -4_210,
			originalStatement: "STARBUCKS STORE 42",
		});
		await sync();

		expect(rows().find((row) => row.id === entered.id)).toMatchObject({
			date: "2025-12-01",
			amount: -4_210,
			payeeName: "Starbucks",
			categoryId: coffee.id,
			cleared: true,
			matchState: "matched",
			externalTransactionId: "T9",
			originalStatement: "STARBUCKS STORE 42",
		});
		expect(rows().find((row) => row.id === manual.id)).toMatchObject({
			cleared: false,
			matchState: "none",
			externalTransactionId: null,
		});
		expect(rows()).toHaveLength(2);
		expect(balance()).toBe(beforePosting);
		expect(pending()).toEqual([]);
	});

	it("removes a pending row the bank has not reported for 14 days", async () => {
		bankReports(
			{ externalTransactionId: "STALE", date: "2025-12-01", pending: true },
			{ externalTransactionId: "LIVE", date: "2025-12-01", pending: true },
		);
		await sync();
		at("2025-12-10T12:00:00Z");
		bankReports({
			externalTransactionId: "LIVE",
			date: "2025-12-01",
			pending: true,
		});
		await sync();
		bankReports();

		at("2025-12-15T11:59:00Z");
		await sync();
		expect(pending()).toHaveLength(2);

		at("2025-12-15T12:00:00Z");
		await sync();
		expect(pending()).toEqual([
			expect.objectContaining({ expiresAt: "2025-12-24T12:00:00.000Z" }),
		]);

		at("2025-12-24T12:00:00Z");
		await sync();
		expect(pending()).toEqual([]);
	});

	it("keeps an entered row out of the Pending section while the bank still reports it pending, and still prefers it after the pending row expires", async () => {
		bankReports({
			externalTransactionId: "P1",
			date: "2025-12-01",
			amount: -4_210,
			pending: true,
		});
		await sync();
		const entered = enter(pending()[0].id, "owner");
		at("2025-12-05T12:00:00Z");
		await sync();
		expect(pending()).toEqual([]);
		expect(rows()).toHaveLength(1);

		at("2025-12-20T12:00:00Z");
		bankReports();
		await sync();
		const manual = ledger.create(
			"budget",
			{ accountId, date: "2025-12-06", amount: -4_210 },
			"owner",
		);
		bankReports({
			externalTransactionId: "T9",
			date: "2025-12-06",
			amount: -4_210,
		});
		await sync();

		expect(rows().find((row) => row.id === entered.id)).toMatchObject({
			matchState: "matched",
			externalTransactionId: "T9",
		});
		expect(rows().find((row) => row.id === manual.id)).toMatchObject({
			matchState: "none",
		});
	});

	it("lets Owner and Editor Enter Now once, but not Viewers or another Budget", async () => {
		bankReports({
			externalTransactionId: "P1",
			date: "2025-12-01",
			amount: -4_210,
			originalStatement: "STARBUCKS #123",
			payeeName: "Starbucks",
			pending: true,
		});
		await sync();
		const [{ id }] = pending();

		expect(() => enter(id, "viewer")).toThrowError(
			expect.objectContaining({ status: 403 }),
		);
		expect(() => enter(id, "owner", "other-budget")).toThrowError(
			expect.objectContaining({ status: 404 }),
		);
		expect(rows()).toEqual([]);

		const entered = enter(id, "editor");
		expect(entered).toMatchObject({
			date: "2025-12-01",
			amount: -4_210,
			payeeName: "Starbucks",
			originalStatement: "STARBUCKS #123",
			cleared: false,
			entryKind: "normal",
			matchedFromPendingId: id,
		});
		expect(rows()).toEqual([expect.objectContaining({ id: entered.id })]);
		expect(() => enter(id, "owner")).toThrowError(
			expect.objectContaining({ status: 409 }),
		);
		expect(rows()).toHaveLength(1);
	});

	it("never lists or enters a Pending Transaction past its expiry, and the scheduler removes it even when its connection does not sync", async () => {
		bankReports(
			{ externalTransactionId: "P1", date: "2025-12-01", pending: true },
			{ externalTransactionId: "P2", date: "2025-12-01", pending: true },
		);
		await sync();
		const [{ id }] = pending();
		db.update(schema.bankConnection)
			.set({ status: "reconnect_required" })
			.run();

		at("2025-12-15T11:59:00Z");
		expect(pending()).toHaveLength(2);
		at("2025-12-15T12:00:00Z");
		expect(pending()).toEqual([]);
		expect(() => enter(id, "owner")).toThrowError(
			expect.objectContaining({ status: 409 }),
		);
		expect(rows()).toEqual([]);

		const runs = await syncDueConnections(db, {
			clock: () => now,
			deps: { vault: () => vault, resolveProvider: () => bank.provider },
		});

		expect(runs).toEqual([]);
		expect(db.select().from(schema.pendingTransaction).all()).toEqual([]);
	});

	it("closing the account removes its Pending Transactions", async () => {
		bankReports({
			externalTransactionId: "P1",
			date: "2025-12-01",
			pending: true,
		});
		await sync();
		expect(pending()).toHaveLength(1);

		new AccountService(db).update(
			"budget",
			accountId,
			{ closed: true },
			"owner",
		);

		expect(db.select().from(schema.pendingTransaction).all()).toEqual([]);
	});

	it("Disconnect removes the connection's Pending Transactions and leaves the Entered-Now row", async () => {
		bankReports(
			{ externalTransactionId: "P1", date: "2025-12-01", pending: true },
			{ externalTransactionId: "P2", date: "2025-12-01", pending: true },
		);
		await sync();
		const entered = enter(pending()[0].id, "owner");

		new BankConnectionService(db, { vault: () => vault }).disconnect(
			"budget",
			"connection",
			"owner",
		);

		expect(db.select().from(schema.pendingTransaction).all()).toEqual([]);
		expect(rows()).toEqual([
			expect.objectContaining({ id: entered.id, cleared: false }),
		]);
	});
});
