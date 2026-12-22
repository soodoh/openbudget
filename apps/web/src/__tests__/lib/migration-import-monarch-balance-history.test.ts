import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { MonarchImportOverrides } from "@/lib/contracts/migration";
import { generateId } from "@/lib/id";
import {
	MigrationImportError,
	MigrationImportService,
} from "@/lib/migration/migration-import-service";
import { AccountService } from "@/lib/services/account-service";
import { createTestDb, rowCounts } from "../test-utils";

type Db = ReturnType<typeof createTestDb>;

/** The #364 worked example: Checking +2,000/-500/-100, Savings +300. */
const TRANSACTIONS = [
	"Date,Merchant,Category,Account,Amount,Id",
	'2026-02-01,Acme,Paycheck,Checking,"$2,000.00",m-1',
	"2026-02-10,Landlord,Rent,Checking,-$500.00,m-2",
	"2026-02-20,Market,Groceries,Checking,-$100.00,m-3",
	"2026-02-05,Gift,Paycheck,Savings,$300.00,m-4",
].join("\n");

const BALANCES = [
	"Date,Balance,Account",
	'2026-01-31,"$1,000.00",Checking',
	'2026-02-15,"$2,500.00",Checking',
].join("\n");

const CHECKING_ONLY = TRANSACTIONS.split("\n").slice(0, 4).join("\n");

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

function monarchInput(
	balances: string | null,
	{
		transactions = TRANSACTIONS,
		overrides,
	}: { transactions?: string; overrides?: MonarchImportOverrides } = {},
) {
	return {
		source: "monarch" as const,
		bundle: {
			transactionsFiles: [{ fileName: "tx.csv", contents: transactions }],
			balanceHistoryFile:
				balances === null
					? null
					: { fileName: "balances.csv", contents: balances },
			overrides,
		},
	};
}

describe("Migration Import: Monarch Money Balance History CSV", () => {
	let db: Db;
	let userId: string;
	let service: MigrationImportService;

	beforeEach(() => {
		db = createTestDb();
		userId = insertUser(db);
		service = new MigrationImportService(db);
	});

	type Input = ReturnType<typeof monarchInput>;

	async function previewAccounts(input: Input) {
		const preview = await service.preview(input);
		expect(preview.errors).toEqual([]);
		return Object.fromEntries(
			preview.accounts.map((account) => [account.name, account]),
		);
	}

	async function accountRef(input: Input, name: string): Promise<string> {
		return (await previewAccounts(input))[name].ref;
	}

	/** Commits and reads back what was written, keyed by account name. */
	async function commit(input: Input) {
		const { id } = await service.commit(userId, { ...input, name: "Monarch" });
		const workingBalances = Object.fromEntries(
			new AccountService(db)
				.list(id)
				.map(({ name, workingBalance }) => [name, workingBalance]),
		);
		const openings = db
			.select({
				account: schema.financialAccount.name,
				payee: schema.payee.name,
				date: schema.transaction.date,
				amount: schema.transaction.amount,
				categoryId: schema.transaction.categoryId,
				cleared: schema.transaction.cleared,
				reviewStatus: schema.transaction.reviewStatus,
			})
			.from(schema.transaction)
			.innerJoin(
				schema.financialAccount,
				eq(schema.financialAccount.id, schema.transaction.accountId),
			)
			.leftJoin(schema.payee, eq(schema.payee.id, schema.transaction.payeeId))
			.where(eq(schema.transaction.entryKind, "opening"))
			.orderBy(asc(schema.financialAccount.name))
			.all();
		const snapshots = db
			.select({
				account: schema.financialAccount.name,
				date: schema.accountBalanceSnapshot.date,
				balance: schema.accountBalanceSnapshot.balance,
				source: schema.accountBalanceSnapshot.source,
			})
			.from(schema.accountBalanceSnapshot)
			.innerJoin(
				schema.financialAccount,
				eq(schema.financialAccount.id, schema.accountBalanceSnapshot.accountId),
			)
			.orderBy(
				asc(schema.financialAccount.name),
				asc(schema.accountBalanceSnapshot.date),
			)
			.all();
		return { workingBalances, openings, snapshots };
	}

	const opening = (account: string, date: string, amount: number) => ({
		account,
		payee: "Starting Balance",
		date,
		amount,
		categoryId: null,
		cleared: true,
		reviewStatus: "reviewed",
	});
	const snapshot = (account: string, date: string, balance: number) => ({
		account,
		date,
		balance,
		source: "migration",
	});

	it("anchors the worked example to the latest snapshot, then to an entered current balance", async () => {
		const automatic = monarchInput(BALANCES);
		const staged = await service.preview(automatic);
		expect(staged).toMatchObject({
			canCommit: true,
			warnings: [],
			counts: { balanceSnapshots: 2, transactions: 5 },
		});
		const accounts = await previewAccounts(automatic);
		expect(accounts.Checking).toMatchObject({
			balance: 240_000,
			sourceBalance: 240_000,
			matches: true,
			openingAnchor: {
				latestSnapshot: { date: "2026-02-15", balance: 250_000 },
				opening: { date: "2026-02-01", amount: 100_000 },
			},
		});
		expect(accounts.Savings).toMatchObject({
			balance: 30_000,
			sourceBalance: null,
			openingAnchor: { latestSnapshot: null, opening: null },
		});

		const entered = monarchInput(BALANCES, {
			overrides: { currentBalances: { [accounts.Savings.ref]: 500_000 } },
		});
		const anchored = await previewAccounts(entered);
		expect(anchored.Checking).toEqual(accounts.Checking);
		expect(anchored.Savings).toMatchObject({
			balance: 500_000,
			sourceBalance: 500_000,
			matches: true,
			openingAnchor: { opening: { date: "2026-02-05", amount: 470_000 } },
		});

		expect(await commit(entered)).toEqual({
			workingBalances: { Checking: 240_000, Savings: 500_000 },
			openings: [
				opening("Checking", "2026-02-01", 100_000),
				opening("Savings", "2026-02-05", 470_000),
			],
			snapshots: [
				snapshot("Checking", "2026-01-31", 100_000),
				snapshot("Checking", "2026-02-15", 250_000),
			],
		});
	});

	it("replaces a snapshot anchor with an entered current balance, or turns it off", async () => {
		const checking = await accountRef(monarchInput(BALANCES), "Checking");

		const entered = monarchInput(BALANCES, {
			overrides: { currentBalances: { [checking]: 300_000 } },
		});
		expect((await previewAccounts(entered)).Checking).toMatchObject({
			balance: 300_000,
			sourceBalance: 300_000,
			openingAnchor: {
				latestSnapshot: { date: "2026-02-15", balance: 250_000 },
				opening: { date: "2026-02-01", amount: 160_000 },
			},
		});

		const disabled = monarchInput(BALANCES, {
			overrides: { currentBalances: { [checking]: null } },
		});
		expect((await previewAccounts(disabled)).Checking).toMatchObject({
			balance: 140_000,
			sourceBalance: null,
			openingAnchor: { opening: null },
		});
		const committed = await commit(disabled);
		expect(committed.workingBalances.Checking).toBe(140_000);
		expect(committed.openings).toEqual([]);
		expect(committed.snapshots).toHaveLength(2);
	});

	it("anchors to an entered balance without a Balance History CSV and ignores accounts it doesn't know", async () => {
		const savings = await accountRef(monarchInput(null), "Savings");
		const committed = await commit(
			monarchInput(null, {
				overrides: { currentBalances: { [savings]: -5_000, gone: 100 } },
			}),
		);
		expect(committed.workingBalances).toEqual({
			Checking: 140_000,
			Savings: -5_000,
		});
		expect(committed.openings).toEqual([
			opening("Savings", "2026-02-05", -35_000),
		]);
	});

	it("emits no opening entry when the anchor already matches the transactions", async () => {
		const input = monarchInput(
			"Date,Balance,Account\n2026-02-15,1500,Checking",
		);
		const { Checking, Savings } = await previewAccounts(input);
		expect(Checking).toMatchObject({
			balance: 140_000,
			sourceBalance: 140_000,
			matches: true,
			openingAnchor: { opening: null },
		});
		const committed = await commit({
			...input,
			bundle: {
				...input.bundle,
				overrides: { currentBalances: { [Savings.ref]: 30_000 } },
			},
		});
		expect(committed.openings).toEqual([]);
	});

	it("dates the opening entry on the snapshot when it precedes every transaction", async () => {
		const committed = await commit(
			monarchInput("Date,Balance,Account\n2026-01-31,1000,Checking"),
		);
		expect(committed.openings).toEqual([
			opening("Checking", "2026-01-31", 100_000),
		]);
		expect(committed.workingBalances.Checking).toBe(240_000);
	});

	it("discovers snapshot-only accounts and matches names ignoring case and spacing", async () => {
		const input = monarchInput(
			[
				"\uFEFFDate,Account,Balance",
				"2026-02-15, checking ,2500",
				'2026-01-31,Home  Loan,"($250,000.00)"',
				'2026-02-28,Home Loan,"-$249,500.00"',
			].join("\r\n"),
		);
		const accounts = await previewAccounts(input);
		expect(Object.keys(accounts)).toEqual([
			"Checking",
			"Savings",
			"Home  Loan",
		]);

		const committed = await commit(input);
		expect(committed.workingBalances).toEqual({
			Checking: 240_000,
			Savings: 30_000,
			"Home  Loan": -24_950_000,
		});
		expect(committed.openings).toEqual([
			opening("Checking", "2026-02-01", 100_000),
			opening("Home  Loan", "2026-02-28", -24_950_000),
		]);

		const entered = await previewAccounts({
			...input,
			bundle: {
				...input.bundle,
				overrides: {
					currentBalances: { [accounts["Home  Loan"].ref]: -24_900_000 },
				},
			},
		});
		expect(entered["Home  Loan"]).toMatchObject({
			balance: -24_900_000,
			openingAnchor: { opening: { date: "2026-02-28", amount: -24_900_000 } },
		});
	});

	it("keeps the last row listed for an account's day and warns", async () => {
		const input = monarchInput(
			[
				"Date,Balance,Account",
				"2026-02-15,2400,Checking",
				"2026-02-15,2450,CHECKING",
				"2/15/2026,2500,Checking",
				"2026-02-15,9,Savings",
			].join("\n"),
		);
		const preview = await service.preview(input);
		expect(preview).toMatchObject({
			canCommit: true,
			counts: { balanceSnapshots: 2 },
		});
		expect(preview.warnings).toEqual([
			{
				code: "monarch_balance_history_duplicates",
				message: expect.stringMatching(/^2 Balance History CSV rows /),
			},
		]);
		expect((await commit(input)).snapshots).toEqual([
			snapshot("Checking", "2026-02-15", 250_000),
			snapshot("Savings", "2026-02-15", 900),
		]);
	});

	it("reads a Date,Balance export only when the transactions have one account", async () => {
		const single = "Date,Balance\n2026-02-15,2500";
		const committed = await commit(
			monarchInput(single, { transactions: CHECKING_ONLY }),
		);
		expect(committed.workingBalances).toEqual({ Checking: 240_000 });
		expect(committed.snapshots).toEqual([
			snapshot("Checking", "2026-02-15", 250_000),
		]);

		const ambiguous = await service.preview(monarchInput(single));
		expect(ambiguous.canCommit).toBe(false);
		expect(ambiguous.errors).toEqual([
			expect.stringMatching(/^balances\.csv: .*no Account column.*2 accounts/),
		]);
	});

	it.each([
		["an empty file", "\n", /balances\.csv: CSV file is empty/],
		["malformed quotes", 'Date,Balance,Account\n2026-02-15,"1', /malformed/i],
		[
			"a missing Balance column",
			"Date,Account\n2026-02-15,Checking",
			/Balance/,
		],
		["no rows", "Date,Balance,Account", /no balances found/i],
		[
			"an invalid Date",
			"Date,Balance,Account\n2026-02-30,1,Checking",
			/row 2: invalid Date "2026-02-30"/,
		],
		[
			"an invalid Balance",
			"Date,Balance,Account\n2026-02-15,lots,Checking",
			/row 2: invalid Balance "lots"/,
		],
		[
			"a missing Account",
			"Date,Balance,Account\n2026-02-15,1,",
			/row 2: missing Account/,
		],
		[
			"an unquoted amount with commas",
			"Date,Balance,Account\n2026-02-15,$2,500.00,Checking",
			/row 2: .*must be in quotes/,
		],
	])(
		"blocks the import on %s and writes nothing",
		async (_, balances, error) => {
			const before = rowCounts(db);
			const input = monarchInput(balances);
			const preview = await service.preview(input);
			expect(preview.canCommit).toBe(false);
			expect(preview.errors).toEqual([expect.stringMatching(error)]);
			await expect(
				service.commit(userId, { ...input, name: "Should fail" }),
			).rejects.toThrow(MigrationImportError);
			expect(rowCounts(db)).toEqual(before);
		},
	);

	it("blocks a Starting Balance too large to store exactly", async () => {
		const checking = await accountRef(monarchInput(null), "Checking");
		const preview = await service.preview(
			monarchInput(null, {
				overrides: { currentBalances: { [checking]: Number.MIN_SAFE_INTEGER } },
			}),
		);
		expect(preview.canCommit).toBe(false);
		expect(preview.errors).toEqual([expect.stringMatching(/^Checking: /)]);
	});

	it("keeps account refs stable when the Transactions CSVs change", async () => {
		const all = await accountRef(monarchInput(null), "Savings");
		const savingsOnly = [
			TRANSACTIONS.split("\n")[0],
			TRANSACTIONS.split("\n")[4],
		].join("\n");
		expect(
			await accountRef(
				monarchInput(null, { transactions: savingsOnly }),
				"Savings",
			),
		).toBe(all);
	});
});
