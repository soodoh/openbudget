import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { BankAccountLinkService } from "@/lib/bank-sync/account-link-service";
import { syncConnection } from "@/lib/bank-sync/sync-scheduler";
import { unlinkTransfer } from "@/lib/bank-sync/transfer-pairing";
import type { ProviderTransaction } from "@/lib/bank-sync/types";
import { createVault, type Vault } from "@/lib/crypto/vault";
import { AccountService } from "@/lib/services/account-service";
import { CategoryService } from "@/lib/services/category-service";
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
const NOW = new Date("2025-12-10T12:00:00Z");

type Db = ReturnType<typeof createTestDb>;

/**
 * One Budget whose Bank Connection links Checking (CHK) and Visa (VISA), each
 * with its own fake provider feed.
 */
async function linkedBudget(
	db: Db,
	vault: Vault,
	budgetId: string,
	externalAccounts: { externalAccountId: string; name: string; type: string }[],
) {
	db.insert(schema.budget)
		.values({ id: budgetId, name: budgetId, createdBy: "owner" })
		.run();
	const connectionId = `${budgetId}-connection`;
	db.insert(schema.bankConnection)
		.values({
			id: connectionId,
			budgetId,
			provider: "simplefin",
			displayName: "SimpleFIN (bridge.example.com)",
			encryptedCredentials: vault.seal("https://u:p@bridge.example.com/sf"),
			externalAccounts: externalAccounts.map(({ externalAccountId, name }) => ({
				externalAccountId,
				name,
				institution: "First Bank",
				currency: "USD",
				balance: 0,
				balanceDate: "2025-12-01",
			})),
		})
		.run();
	const bank = fakeProvider({
		accounts: externalAccounts.map(({ externalAccountId, name }) =>
			providerAccount({ externalAccountId, name }),
		),
	});
	const links = new BankAccountLinkService(db, {
		vault: () => vault,
		resolveProvider: () => bank.provider,
		now: () => NOW,
	});
	const accounts = new AccountService(db);
	const accountIds: Record<string, string> = {};
	for (const { externalAccountId, name, type } of externalAccounts) {
		accountIds[externalAccountId] = accounts.create(
			budgetId,
			{
				name,
				type: type as "checking",
				openingBalance: 0,
				openingDate: "2025-11-01",
			},
			"owner",
		).id;
	}
	await links.link(budgetId, connectionId, "owner", {
		links: externalAccounts.map(({ externalAccountId }) => ({
			externalAccountId,
			target: { kind: "existing", accountId: accountIds[externalAccountId] },
			syncStartDate: "2025-11-15",
			// Tracking Accounts default to Balance Only; these import transactions.
			syncMode: "transactions_and_balance",
		})),
	});
	return {
		bank,
		accountIds,
		sync: () =>
			syncConnection(db, connectionId, {
				clock: () => NOW,
				deps: { vault: () => vault, resolveProvider: () => bank.provider },
			}),
		post: (row: Partial<ProviderTransaction>) =>
			bank.state.transactions.push(providerTransaction(row)),
	};
}

describe("Transfer auto-pairing", () => {
	let db: Db;
	let ledger: TransactionService;
	let household: Awaited<ReturnType<typeof linkedBudget>>;
	let checking: string;
	let visa: string;

	beforeEach(async () => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		const vault = createVault({ key: KEY });
		household = await linkedBudget(db, vault, "budget", [
			{ externalAccountId: "CHK", name: "Checking", type: "checking" },
			{ externalAccountId: "VISA", name: "Visa", type: "credit_card" },
		]);
		checking = household.accountIds.CHK;
		visa = household.accountIds.VISA;
		ledger = new TransactionService(db);
	});

	const rows = (accountId: string, budgetId = "budget") =>
		ledger
			.list(budgetId, { accountId })
			.transactions.filter((row) => row.entryKind === "normal");

	it("pairs Checking -$500.00 on Dec 2 with Visa +$500.00 on Dec 6 into one transfer", async () => {
		household.post({
			externalTransactionId: "CHK-PAY",
			externalAccountId: "CHK",
			date: "2025-12-02",
			amount: -50_000,
			originalStatement: "VISA PAYMENT",
		});
		household.post({
			externalTransactionId: "VISA-PAY",
			externalAccountId: "VISA",
			date: "2025-12-06",
			amount: 50_000,
			originalStatement: "PAYMENT THANK YOU",
		});

		await household.sync();

		const [out] = rows(checking);
		const [into] = rows(visa);
		expect(rows(checking)).toHaveLength(1);
		expect(rows(visa)).toHaveLength(1);
		expect(out).toMatchObject({
			date: "2025-12-02",
			amount: -50_000,
			cleared: true,
			matchState: "transfer_auto_paired",
			transferTransactionId: into.id,
			externalTransactionId: "CHK-PAY",
		});
		expect(into).toMatchObject({
			date: "2025-12-06",
			amount: 50_000,
			cleared: true,
			matchState: "transfer_auto_paired",
			transferTransactionId: out.id,
			externalTransactionId: "VISA-PAY",
		});
	});

	it("worked example: each side matches the user's entered transfer leg, leaving exactly 2 cleared rows", async () => {
		const entered = ledger.create(
			"budget",
			{
				accountId: checking,
				date: "2025-12-01",
				amount: -50_000,
				transferAccountId: visa,
			},
			"owner",
		);
		household.post({
			externalTransactionId: "CHK-PAY",
			externalAccountId: "CHK",
			date: "2025-12-02",
			amount: -50_000,
		});
		household.post({
			externalTransactionId: "VISA-PAY",
			externalAccountId: "VISA",
			date: "2025-12-04",
			amount: 50_000,
		});

		await household.sync();

		expect(rows(checking)).toHaveLength(1);
		expect(rows(visa)).toHaveLength(1);
		const [out] = rows(checking);
		const [into] = rows(visa);
		expect(out).toMatchObject({
			id: entered.id,
			date: "2025-12-01",
			cleared: true,
			matchState: "matched",
			externalTransactionId: "CHK-PAY",
			transferTransactionId: into.id,
		});
		expect(into).toMatchObject({
			date: "2025-12-01",
			amount: 50_000,
			cleared: true,
			matchState: "matched",
			externalTransactionId: "VISA-PAY",
			transferTransactionId: entered.id,
		});

		await household.sync();
		expect(rows(checking)).toHaveLength(1);
		expect(rows(visa)).toHaveLength(1);
	});

	it("lets a Convert to Transfer rule that targets another account win over auto-pairing", async () => {
		const savings = new AccountService(db).create(
			"budget",
			{
				name: "Savings",
				type: "savings",
				openingBalance: 0,
				openingDate: "2025-11-01",
			},
			"owner",
		).id;
		new TransactionRuleService(db).create(
			"budget",
			{
				name: "To savings",
				conditions: [
					{
						field: "originalStatement",
						operator: "contains",
						value: "ONLINE TRANSFER",
					},
				],
				actions: {
					classification: {
						type: "convertToTransfer",
						targetAccountId: savings,
					},
				},
			},
			"owner",
		);
		household.post({
			externalTransactionId: "CHK-OUT",
			externalAccountId: "CHK",
			date: "2025-12-02",
			amount: -50_000,
			originalStatement: "ONLINE TRANSFER",
		});
		household.post({
			externalTransactionId: "VISA-PAY",
			externalAccountId: "VISA",
			date: "2025-12-03",
			amount: 50_000,
		});

		await household.sync();

		const [out] = rows(checking);
		const [toSavings] = rows(savings);
		expect(out).toMatchObject({
			matchState: "none",
			transferTransactionId: toSavings.id,
		});
		expect(rows(visa)).toEqual([
			expect.objectContaining({
				matchState: "none",
				transferTransactionId: null,
			}),
		]);
	});

	it("never pairs across Budgets or rows of the same sign", async () => {
		const vault = createVault({ key: KEY });
		const other = await linkedBudget(db, vault, "other-budget", [
			{ externalAccountId: "OTHER-VISA", name: "Visa", type: "credit_card" },
		]);
		household.post({
			externalTransactionId: "CHK-PAY",
			externalAccountId: "CHK",
			date: "2025-12-02",
			amount: -50_000,
		});
		household.post({
			externalTransactionId: "VISA-CHARGE",
			externalAccountId: "VISA",
			date: "2025-12-02",
			amount: -50_000,
		});
		other.post({
			externalTransactionId: "OTHER-PAY",
			externalAccountId: "OTHER-VISA",
			date: "2025-12-03",
			amount: 50_000,
		});

		await other.sync();
		await household.sync();

		for (const row of [
			...rows(checking),
			...rows(visa),
			...rows(other.accountIds["OTHER-VISA"], "other-budget"),
		]) {
			expect(row).toMatchObject({
				matchState: "none",
				transferTransactionId: null,
			});
		}
	});

	it("pairs with a row an earlier sync of another Bank Connection imported", async () => {
		const vault = createVault({ key: KEY });
		db.insert(schema.bankConnection)
			.values({
				id: "card-connection",
				budgetId: "budget",
				provider: "simplefin",
				displayName: "Card bank",
				encryptedCredentials: vault.seal("https://u:p@cards.example.com/sf"),
				externalAccounts: [
					{
						externalAccountId: "AMEX",
						name: "Amex",
						institution: "Card Bank",
						currency: "USD",
						balance: 0,
						balanceDate: "2025-12-01",
					},
				],
			})
			.run();
		const cards = fakeProvider({
			accounts: [providerAccount({ externalAccountId: "AMEX" })],
			transactions: [
				providerTransaction({
					externalTransactionId: "AMEX-PAY",
					externalAccountId: "AMEX",
					date: "2025-12-05",
					amount: 20_000,
				}),
			],
		});
		const cardLinks = new BankAccountLinkService(db, {
			vault: () => vault,
			resolveProvider: () => cards.provider,
			now: () => NOW,
		});
		const amex = new AccountService(db).create(
			"budget",
			{
				name: "Amex",
				type: "credit_card",
				openingBalance: 0,
				openingDate: "2025-11-01",
			},
			"owner",
		).id;
		await cardLinks.link("budget", "card-connection", "owner", {
			links: [
				{
					externalAccountId: "AMEX",
					target: { kind: "existing", accountId: amex },
					syncStartDate: "2025-11-15",
				},
			],
		});
		household.post({
			externalTransactionId: "CHK-AMEX",
			externalAccountId: "CHK",
			date: "2025-12-03",
			amount: -20_000,
		});

		await household.sync();

		const [out] = rows(checking);
		const [into] = rows(amex);
		expect(out).toMatchObject({
			matchState: "transfer_auto_paired",
			transferTransactionId: into.id,
		});
		expect(into).toMatchObject({
			matchState: "transfer_auto_paired",
			transferTransactionId: out.id,
		});
	});

	it("pairs a Budget Account with a Tracking Account only when the Budget side has a Category to keep", async () => {
		const vault = createVault({ key: KEY });
		const loans = await linkedBudget(db, vault, "loans", [
			{ externalAccountId: "L-CHK", name: "Checking", type: "checking" },
			{ externalAccountId: "L-CAR", name: "Car loan", type: "other_liability" },
		]);
		const categories = new CategoryService(db);
		const group = categories.createGroup("loans", { name: "Debt" });
		const carPayment = categories.createCategory("loans", group.id, {
			name: "Car payment",
		});
		new TransactionRuleService(db).create(
			"loans",
			{
				name: "Car payment",
				conditions: [
					{
						field: "originalStatement",
						operator: "contains",
						value: "AUTO LOAN",
					},
				],
				actions: {
					classification: { type: "setCategory", categoryId: carPayment.id },
				},
			},
			"owner",
		);
		loans.post({
			externalTransactionId: "UNCATEGORIZED",
			externalAccountId: "L-CHK",
			date: "2025-12-01",
			amount: -10_000,
		});
		loans.post({
			externalTransactionId: "CAR-1",
			externalAccountId: "L-CAR",
			date: "2025-12-01",
			amount: 10_000,
		});
		loans.post({
			externalTransactionId: "CATEGORIZED",
			externalAccountId: "L-CHK",
			date: "2025-12-03",
			amount: -30_000,
			originalStatement: "AUTO LOAN PMT",
		});
		loans.post({
			externalTransactionId: "CAR-2",
			externalAccountId: "L-CAR",
			date: "2025-12-03",
			amount: 30_000,
		});

		await loans.sync();

		const byExternalId = (id: string) =>
			[
				...rows(loans.accountIds["L-CHK"], "loans"),
				...rows(loans.accountIds["L-CAR"], "loans"),
			].find((row) => row.externalTransactionId === id);
		expect(byExternalId("UNCATEGORIZED")).toMatchObject({
			matchState: "none",
			transferTransactionId: null,
		});
		expect(byExternalId("CATEGORIZED")).toMatchObject({
			matchState: "transfer_auto_paired",
			transferTransactionId: byExternalId("CAR-2")?.id,
			categoryId: carPayment.id,
		});
		expect(byExternalId("CAR-2")).toMatchObject({
			matchState: "transfer_auto_paired",
			categoryId: null,
		});
	});

	it("does not pair rows 6 days apart", async () => {
		household.post({
			externalTransactionId: "CHK-PAY",
			externalAccountId: "CHK",
			date: "2025-12-02",
			amount: -50_000,
		});
		household.post({
			externalTransactionId: "VISA-PAY",
			externalAccountId: "VISA",
			date: "2025-12-08",
			amount: 50_000,
		});

		await household.sync();

		for (const row of [...rows(checking), ...rows(visa)]) {
			expect(row).toMatchObject({
				matchState: "none",
				transferTransactionId: null,
			});
		}
	});

	/** Checking -$500.00 (categorized by a rule) and Visa +$500.00, paired. */
	async function pairedPayment(visaDate = "2025-12-04") {
		const categories = new CategoryService(db);
		const group = categories.createGroup("budget", { name: "Bills" });
		const cardPayment = categories.createCategory("budget", group.id, {
			name: "Card payment",
		});
		new TransactionRuleService(db).create(
			"budget",
			{
				name: "Card payment",
				conditions: [
					{
						field: "originalStatement",
						operator: "contains",
						value: "VISA PAYMENT",
					},
				],
				actions: {
					classification: { type: "setCategory", categoryId: cardPayment.id },
				},
			},
			"owner",
		);
		household.post({
			externalTransactionId: "CHK-PAY",
			externalAccountId: "CHK",
			date: "2025-12-02",
			amount: -50_000,
			originalStatement: "VISA PAYMENT",
		});
		household.post({
			externalTransactionId: "VISA-PAY",
			externalAccountId: "VISA",
			date: visaDate,
			amount: 50_000,
			originalStatement: "PAYMENT THANK YOU",
		});
		await household.sync();
		const [out] = rows(checking);
		const [into] = rows(visa);
		expect(out).toMatchObject({
			matchState: "transfer_auto_paired",
			categoryId: null,
		});
		return { cardPayment, out, into };
	}

	it("Unlink splits the transfer into two independent rows that later syncs do not re-pair", async () => {
		const { cardPayment, out, into } = await pairedPayment();

		const result = unlinkTransfer(db, "budget", into.id, "editor");

		expect(result.transactionIds).toEqual([into.id, out.id]);
		const independent = {
			matchState: "none",
			transferTransactionId: null,
			cleared: true,
			reviewStatus: "needs_review",
		};
		expect(rows(checking)).toEqual([
			expect.objectContaining({
				...independent,
				id: out.id,
				categoryId: cardPayment.id,
				externalTransactionId: "CHK-PAY",
			}),
		]);
		expect(rows(visa)).toEqual([
			expect.objectContaining({
				...independent,
				id: into.id,
				categoryId: null,
				externalTransactionId: "VISA-PAY",
			}),
		]);

		// A later Visa payment of the same amount does not pick up the
		// unlinked Checking row either.
		household.post({
			externalTransactionId: "VISA-PAY-2",
			externalAccountId: "VISA",
			date: "2025-12-05",
			amount: 50_000,
		});
		await household.sync();

		expect(rows(checking)).toEqual([
			expect.objectContaining({ ...independent, id: out.id }),
		]);
		expect(rows(visa)).toHaveLength(2);
		for (const row of rows(visa)) {
			expect(row).toMatchObject({
				matchState: "none",
				transferTransactionId: null,
			});
		}
	});

	it("lets Owner and Editor Unlink but not Viewers, and only auto-paired, unreconciled rows", async () => {
		const { out, into } = await pairedPayment();

		expect(() => unlinkTransfer(db, "budget", out.id, "viewer")).toThrowError(
			expect.objectContaining({ status: 403 }),
		);
		expect(() =>
			unlinkTransfer(db, "other-budget", out.id, "owner"),
		).toThrowError(expect.objectContaining({ status: 404 }));
		expect(rows(checking)[0]).toMatchObject({
			matchState: "transfer_auto_paired",
			transferTransactionId: into.id,
		});

		new AccountService(db).reconcile("budget", {
			accountId: visa,
			date: "2025-12-05",
			statementBalance: 50_000,
		});
		expect(() => unlinkTransfer(db, "budget", out.id, "owner")).toThrowError(
			expect.objectContaining({ status: 409 }),
		);
		expect(rows(checking)[0]).toMatchObject({
			matchState: "transfer_auto_paired",
			transferTransactionId: into.id,
		});

		const plain = ledger.create(
			"budget",
			{ accountId: checking, date: "2025-12-03", amount: -100 },
			"owner",
		);
		expect(() => unlinkTransfer(db, "budget", plain.id, "owner")).toThrowError(
			expect.objectContaining({ status: 409 }),
		);
	});

	it("keeps each side's bank date when one side is marked Reviewed and the pair is then unlinked", async () => {
		const { out, into } = await pairedPayment("2025-12-06");

		ledger.update("budget", out.id, { reviewStatus: "reviewed" });
		expect(rows(visa)[0]).toMatchObject({ id: into.id, date: "2025-12-06" });

		unlinkTransfer(db, "budget", out.id, "owner");
		expect(rows(checking)[0]).toMatchObject({ date: "2025-12-02" });
		expect(rows(visa)[0]).toMatchObject({ date: "2025-12-06" });
	});

	it("neither re-imports the deleted side nor re-pairs the survivor once a pair becomes a normal row", async () => {
		const { out } = await pairedPayment();

		ledger.update("budget", out.id, { transferAccountId: null });
		await household.sync();

		const survivor = expect.objectContaining({
			id: out.id,
			matchState: "none",
			transferTransactionId: null,
		});
		expect(rows(checking)).toEqual([survivor]);
		expect(rows(visa)).toEqual([]);

		household.post({
			externalTransactionId: "VISA-PAY-2",
			externalAccountId: "VISA",
			date: "2025-12-05",
			amount: 50_000,
		});
		await household.sync();

		expect(rows(checking)).toEqual([survivor]);
		expect(rows(visa)).toEqual([
			expect.objectContaining({
				externalTransactionId: "VISA-PAY-2",
				matchState: "none",
				transferTransactionId: null,
			}),
		]);
	});

	it("does not re-import a matched split transfer leg after its split line is dropped", async () => {
		const split = ledger.create("budget", {
			accountId: checking,
			date: "2025-12-02",
			amount: -60_000,
			splits: [
				{ amount: -50_000, transferAccountId: visa },
				{ amount: -10_000 },
			],
		});
		household.post({
			externalTransactionId: "VISA-PAY",
			externalAccountId: "VISA",
			date: "2025-12-03",
			amount: 50_000,
		});
		await household.sync();
		expect(rows(visa)).toEqual([
			expect.objectContaining({
				matchState: "matched",
				externalTransactionId: "VISA-PAY",
				transferTransactionId: split.id,
			}),
		]);

		const kept = split.splits.find((line) => !line.transferTransactionId);
		ledger.update("budget", split.id, {
			splits: [{ id: kept?.id, amount: -60_000 }],
		});
		await household.sync();

		expect(rows(visa)).toEqual([]);
	});
});
