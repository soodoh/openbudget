import { eq, inArray } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { BACKUP_FORMAT_VERSION } from "@/lib/contracts/export";
import { generateId } from "@/lib/id";
import {
	MigrationImportError,
	MigrationImportService,
} from "@/lib/migration/migration-import-service";
import { AccountService } from "@/lib/services/account-service";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { BudgetService } from "@/lib/services/budget-service";
import { ExportService } from "@/lib/services/export-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

type Db = BunSQLiteDatabase<typeof schema> & {
	$client: { query(sql: string): { all(): unknown[] } };
};

const SOURCE = "openbudget_json" as const;

function insertUser(db: Db, name: string): string {
	const id = generateId();
	const now = new Date();
	db.insert(schema.user)
		.values({
			id,
			name,
			email: `${id}@example.com`,
			emailVerified: false,
			createdAt: now,
			updatedAt: now,
		})
		.run();
	return id;
}

/** Every user table's row count, keyed by table name. */
function rowCounts(db: Db): Record<string, number> {
	const tables = db.$client
		.query(
			"select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '__drizzle%'",
		)
		.all() as Array<{ name: string }>;
	return Object.fromEntries(
		tables.map(({ name }) => {
			const [{ count }] = db.$client
				.query(`select count(*) as count from "${name}"`)
				.all() as Array<{ count: number }>;
			return [name, count];
		}),
	);
}

function balances(
	db: Db,
	budgetId: string,
): Record<string, { working: number; cleared: number }> {
	return Object.fromEntries(
		new AccountService(db).list(budgetId).map((account) => [
			account.name,
			{
				working: account.workingBalance,
				cleared: account.clearedBalance,
			},
		]),
	);
}

/**
 * The ticket's worked example: Checking has a −120.00 split of Groceries
 * −70.00 and a −50.00 split transfer to Visa; Visa holds the +50.00
 * counterpart and its Credit Card Payment Category links to Visa.
 */
function seedWorkedExample(db: Db, ownerId: string) {
	const budget = new BudgetService(db).create(ownerId, {
		name: "Household",
		template: "blank",
		mode: "zero_based",
		timezone: "America/Chicago",
	});
	const accounts = new AccountService(db);
	const checking = accounts.create(budget.id, {
		name: "Checking",
		type: "checking",
		openingBalance: 100_000,
		openingDate: "2026-01-01",
	});
	const visa = accounts.create(budget.id, {
		name: "Visa",
		type: "credit_card",
		openingBalance: -20_000,
		openingDate: "2026-01-01",
	});
	const groupId = generateId();
	const groceriesId = generateId();
	db.insert(schema.categoryGroup)
		.values({ id: groupId, budgetId: budget.id, name: "Everyday" })
		.run();
	db.insert(schema.category)
		.values({ id: groceriesId, groupId, name: "Groceries" })
		.run();
	const grid = new BudgetGridService(db);
	grid.assignMoney(budget.id, groceriesId, "2026-01", 40_000, ownerId);
	grid.assignMoney(budget.id, groceriesId, "2026-02", 45_000, ownerId);
	const ccPaymentCategory = db
		.select()
		.from(schema.category)
		.where(eq(schema.category.linkedAccountId, visa.id))
		.get();
	if (!ccPaymentCategory) throw new Error("Visa has no CC Payment Category");

	const split = new TransactionService(db).create(budget.id, {
		accountId: checking.id,
		date: "2026-01-15",
		amount: -12_000,
		payeeName: "Market",
		originalStatement: "MARKET #42",
		reviewStatus: "needs_review",
		splits: [
			{ categoryId: groceriesId, amount: -7_000, memo: "food" },
			{ transferAccountId: visa.id, amount: -5_000, memo: "card" },
		],
	});
	return { budget, checking, visa, groceriesId, ccPaymentCategory, split };
}

function sourceIds(db: Db, budgetId: string): string[] {
	const accountIds = db
		.select({ id: schema.financialAccount.id })
		.from(schema.financialAccount)
		.where(eq(schema.financialAccount.budgetId, budgetId))
		.all()
		.map(({ id }) => id);
	const groupIds = db
		.select({ id: schema.categoryGroup.id })
		.from(schema.categoryGroup)
		.where(eq(schema.categoryGroup.budgetId, budgetId))
		.all()
		.map(({ id }) => id);
	const categoryIds = db
		.select({ id: schema.category.id })
		.from(schema.category)
		.where(inArray(schema.category.groupId, groupIds))
		.all()
		.map(({ id }) => id);
	const transactionIds = db
		.select({ id: schema.transaction.id })
		.from(schema.transaction)
		.where(inArray(schema.transaction.accountId, accountIds))
		.all()
		.map(({ id }) => id);
	const splitIds = db
		.select({ id: schema.transactionSplit.id })
		.from(schema.transactionSplit)
		.where(inArray(schema.transactionSplit.transactionId, transactionIds))
		.all()
		.map(({ id }) => id);
	const payeeIds = db
		.select({ id: schema.payee.id })
		.from(schema.payee)
		.where(eq(schema.payee.budgetId, budgetId))
		.all()
		.map(({ id }) => id);
	const tagIds = db
		.select({ id: schema.tag.id })
		.from(schema.tag)
		.where(eq(schema.tag.budgetId, budgetId))
		.all()
		.map(({ id }) => id);
	return [
		budgetId,
		...accountIds,
		...groupIds,
		...categoryIds,
		...transactionIds,
		...splitIds,
		...payeeIds,
		...tagIds,
	];
}

/** Every row the restored Budget owns, as JSON, to search for stray ids. */
function restoredRowsJson(db: Db, budgetId: string): string {
	const accounts = db
		.select()
		.from(schema.financialAccount)
		.where(eq(schema.financialAccount.budgetId, budgetId))
		.all();
	const groups = db
		.select()
		.from(schema.categoryGroup)
		.where(eq(schema.categoryGroup.budgetId, budgetId))
		.all();
	const categories = db
		.select()
		.from(schema.category)
		.where(
			inArray(
				schema.category.groupId,
				groups.map(({ id }) => id),
			),
		)
		.all();
	const transactions = db
		.select()
		.from(schema.transaction)
		.where(
			inArray(
				schema.transaction.accountId,
				accounts.map(({ id }) => id),
			),
		)
		.all();
	const splits = db
		.select()
		.from(schema.transactionSplit)
		.where(
			inArray(
				schema.transactionSplit.transactionId,
				transactions.map(({ id }) => id),
			),
		)
		.all();
	return JSON.stringify({
		budget: db
			.select()
			.from(schema.budget)
			.where(eq(schema.budget.id, budgetId))
			.all(),
		accounts,
		groups,
		categories,
		transactions,
		splits,
		payees: db
			.select()
			.from(schema.payee)
			.where(eq(schema.payee.budgetId, budgetId))
			.all(),
		tags: db
			.select()
			.from(schema.tag)
			.where(eq(schema.tag.budgetId, budgetId))
			.all(),
		monthly: db
			.select()
			.from(schema.monthlyBudget)
			.where(
				inArray(
					schema.monthlyBudget.categoryId,
					categories.map(({ id }) => id),
				),
			)
			.all(),
	});
}

/**
 * The Budget's restorable state with every id replaced by the name it points
 * at, so a source and its restore compare equal when nothing was lost.
 */
function ledgerSnapshot(db: Db, budgetId: string) {
	const budgetRow = db
		.select()
		.from(schema.budget)
		.where(eq(schema.budget.id, budgetId))
		.get();
	if (!budgetRow) throw new Error("missing budget");
	const {
		id: _id,
		name: _name,
		createdBy: _createdBy,
		createdAt: _createdAt,
		updatedAt: _updatedAt,
		revision: _revision,
		minRetainedRevision: _minRetained,
		...budgetSettings
	} = budgetRow;
	const accounts = db
		.select()
		.from(schema.financialAccount)
		.where(eq(schema.financialAccount.budgetId, budgetId))
		.all();
	const groups = db
		.select()
		.from(schema.categoryGroup)
		.where(eq(schema.categoryGroup.budgetId, budgetId))
		.all();
	const categories = groups.length
		? db
				.select()
				.from(schema.category)
				.where(
					inArray(
						schema.category.groupId,
						groups.map(({ id }) => id),
					),
				)
				.all()
		: [];
	const payees = db
		.select()
		.from(schema.payee)
		.where(eq(schema.payee.budgetId, budgetId))
		.all();
	const tags = db
		.select()
		.from(schema.tag)
		.where(eq(schema.tag.budgetId, budgetId))
		.all();
	const transactions = accounts.length
		? db
				.select()
				.from(schema.transaction)
				.where(
					inArray(
						schema.transaction.accountId,
						accounts.map(({ id }) => id),
					),
				)
				.all()
		: [];
	const txIds = transactions.map(({ id }) => id);
	const splits = txIds.length
		? db
				.select()
				.from(schema.transactionSplit)
				.where(inArray(schema.transactionSplit.transactionId, txIds))
				.all()
		: [];
	const txTags = txIds.length
		? db
				.select()
				.from(schema.transactionTag)
				.where(inArray(schema.transactionTag.transactionId, txIds))
				.all()
		: [];
	const splitTags = splits.length
		? db
				.select()
				.from(schema.transactionSplitTag)
				.where(
					inArray(
						schema.transactionSplitTag.splitId,
						splits.map(({ id }) => id),
					),
				)
				.all()
		: [];
	const name = (rows: Array<{ id: string; name: string }>) => {
		const byId = new Map(rows.map((row) => [row.id, row.name]));
		return (id: string | null) => (id === null ? null : byId.get(id));
	};
	const accountName = name(accounts);
	const groupName = name(groups);
	const categoryName = name(categories);
	const payeeName = name(payees);
	const tagName = name(tags);
	// A transaction's identity: account, date, amount and memo are unique here.
	const txKey = new Map(
		transactions.map((t) => [
			t.id,
			`${accountName(t.accountId)}|${t.date}|${t.amount}|${t.memo ?? ""}`,
		]),
	);
	const key = (id: string | null) => (id === null ? null : txKey.get(id));
	const tagsOf = (
		rows: Array<{ tagId: string } & Record<string, string>>,
		field: string,
		owner: string,
	) =>
		rows
			.filter((row) => row[field] === owner)
			.map((row) => tagName(row.tagId))
			.sort();
	const sortBy = <T>(rows: T[], by: (row: T) => string) =>
		[...rows].sort((a, b) => by(a).localeCompare(by(b)));

	return {
		budget: budgetSettings,
		accounts: sortBy(accounts, (a) => a.name).map(
			({ id: _, budgetId: __, createdAt, updatedAt, updatedRevision, ...a }) =>
				a,
		),
		groups: sortBy(groups, (g) => g.name).map(
			({ id: _, budgetId: __, createdAt, updatedAt, updatedRevision, ...g }) =>
				g,
		),
		categories: sortBy(categories, (c) => c.name).map(
			({
				id: _,
				createdAt,
				updatedAt,
				updatedRevision,
				groupId,
				linkedAccountId,
				...c
			}) => ({
				...c,
				group: groupName(groupId),
				linkedAccount: accountName(linkedAccountId),
			}),
		),
		payees: sortBy(payees, (p) => p.name).map((p) => ({
			name: p.name,
			isHidden: p.isHidden,
			autoCategoryMode: p.autoCategoryMode,
			autoCategory: categoryName(p.autoCategoryId),
		})),
		tags: sortBy(tags, (t) => t.name).map(
			({ id: _, budgetId: __, createdAt, updatedAt, updatedRevision, ...t }) =>
				t,
		),
		transactions: sortBy(transactions, (t) => key(t.id) ?? "").map(
			({
				id,
				accountId,
				payeeId,
				categoryId,
				transferTransactionId,
				scheduledTransactionId: _schedule,
				reviewerId: _reviewer,
				bankConnectionId: _connection,
				matchedFromPendingId: _pending,
				transferPairSnapshot,
				updatedAt: _updatedAt,
				updatedRevision: _rev,
				...t
			}) => ({
				...t,
				key: key(id),
				account: accountName(accountId),
				payee: payeeName(payeeId),
				category: categoryName(categoryId),
				transfer: key(transferTransactionId),
				transferPairCategory:
					transferPairSnapshot && categoryName(transferPairSnapshot.categoryId),
				tags: tagsOf(txTags, "transactionId", id),
				splits: sortBy(
					splits.filter((line) => line.transactionId === id),
					(line) => `${line.amount}|${line.memo ?? ""}`,
				).map((line) => ({
					amount: line.amount,
					memo: line.memo,
					category: categoryName(line.categoryId),
					payee: payeeName(line.payeeId),
					transfer: key(line.transferTransactionId),
					tags: tagsOf(splitTags, "splitId", line.id),
				})),
			}),
		),
		assigned: db
			.select({
				categoryId: schema.monthlyBudget.categoryId,
				month: schema.monthlyBudget.month,
				assigned: schema.monthlyBudget.assigned,
			})
			.from(schema.monthlyBudget)
			.where(
				inArray(
					schema.monthlyBudget.categoryId,
					categories.length ? categories.map(({ id }) => id) : [""],
				),
			)
			.all()
			.map((row) => ({
				category: categoryName(row.categoryId),
				month: row.month,
				assigned: row.assigned,
			}))
			.sort((a, b) =>
				`${a.category}|${a.month}`.localeCompare(`${b.category}|${b.month}`),
			),
		tombstones: accounts.length
			? db
					.select()
					.from(schema.syncedTransactionTombstone)
					.where(
						inArray(
							schema.syncedTransactionTombstone.accountId,
							accounts.map(({ id }) => id),
						),
					)
					.all()
					.map((t) => ({
						account: accountName(t.accountId),
						provider: t.provider,
						externalTransactionId: t.externalTransactionId,
					}))
			: [],
	};
}

describe("Migration Import: OpenBudget JSON restore", () => {
	let db: Db;
	let ownerId: string;
	let restorerId: string;
	let service: MigrationImportService;

	beforeEach(() => {
		db = createTestDb() as Db;
		ownerId = insertUser(db, "Source Owner");
		restorerId = insertUser(db, "Restorer");
		service = new MigrationImportService(db);
	});

	function backupOf(budgetId: string): string {
		return JSON.stringify(
			new ExportService(db).exportBackup(budgetId, ownerId),
		);
	}

	it("restores the worked example into a new Budget the restorer alone owns", () => {
		const source = seedWorkedExample(db, ownerId);
		const contents = backupOf(source.budget.id);

		const preview = service.preview({ source: SOURCE, contents });
		expect(preview.canCommit).toBe(true);
		expect(preview.errors).toEqual([]);
		expect(preview.budget).toMatchObject({
			name: "Household",
			mode: "zero_based",
			currency: "USD",
			timezone: "America/Chicago",
		});
		expect(preview.counts).toMatchObject({
			accounts: 2,
			transactions: 4,
			splits: 2,
			transfers: 1,
		});
		expect(
			preview.accounts.map(({ name, balance, sourceBalance }) => ({
				name,
				balance,
				sourceBalance,
			})),
		).toEqual([
			{ name: "Checking", balance: 88_000, sourceBalance: 88_000 },
			{ name: "Visa", balance: -15_000, sourceBalance: -15_000 },
		]);

		const restored = service.commit(restorerId, {
			source: SOURCE,
			contents,
			name: "Household (restored)",
		});

		expect(restored.name).toBe("Household (restored)");
		expect(restored.mode).toBe("zero_based");
		expect(
			db
				.select()
				.from(schema.budgetMember)
				.where(eq(schema.budgetMember.budgetId, restored.id))
				.all()
				.map(({ userId, role }) => ({ userId, role })),
		).toEqual([{ userId: restorerId, role: "owner" }]);
		expect(balances(db, restored.id)).toEqual(balances(db, source.budget.id));
		expect(balances(db, restored.id)).toMatchObject({
			Checking: { working: 88_000 },
			Visa: { working: -15_000 },
		});

		const restoredAccounts = db
			.select()
			.from(schema.financialAccount)
			.where(eq(schema.financialAccount.budgetId, restored.id))
			.all();
		const restoredVisa = restoredAccounts.find(({ name }) => name === "Visa");
		const restoredChecking = restoredAccounts.find(
			({ name }) => name === "Checking",
		);
		const restoredTransactions = new TransactionService(db).list(restored.id, {
			accountId: restoredChecking?.id,
		}).transactions;
		const parent = restoredTransactions.find(
			({ amount }) => amount === -12_000,
		);
		expect(parent).toMatchObject({
			originalStatement: "MARKET #42",
			reviewStatus: "needs_review",
			payeeName: "Market",
		});
		const transferLine = parent?.splits.find(({ amount }) => amount === -5_000);
		const counterpart = db
			.select()
			.from(schema.transaction)
			.where(eq(schema.transaction.accountId, restoredVisa?.id ?? ""))
			.all()
			.find(({ amount }) => amount === 5_000);
		expect(transferLine?.transferTransactionId).toBe(counterpart?.id);
		expect(transferLine?.transferAccountId).toBe(restoredVisa?.id);
		expect(counterpart?.transferTransactionId).toBe(parent?.id);

		const ccPaymentCategory = db
			.select()
			.from(schema.category)
			.where(eq(schema.category.linkedAccountId, restoredVisa?.id ?? ""))
			.get();
		expect(ccPaymentCategory?.name).toBe(source.ccPaymentCategory.name);

		expect(ledgerSnapshot(db, restored.id)).toEqual(
			ledgerSnapshot(db, source.budget.id),
		);
		const restoredJson = restoredRowsJson(db, restored.id);
		for (const id of sourceIds(db, source.budget.id)) {
			expect(restoredJson).not.toContain(id);
		}
	});

	it("restores a Forecast Mode budget with its mode, layout, Rollover, tracking accounts and tags", () => {
		const budgetId = generateId();
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: "Plans",
				currency: "EUR",
				mode: "forecast",
				timezone: "Europe/Berlin",
				forecastLayout: "category",
				flexLayoutInitialized: true,
				rolloverEnabled: true,
				rolloverConfigured: true,
				rolloverStartMonth: "2026-01",
				rolloverStartBalance: -2_000,
				createdBy: ownerId,
			})
			.run();
		const [checking, house, closedSavings] = [
			generateId(),
			generateId(),
			generateId(),
		];
		db.insert(schema.financialAccount)
			.values([
				{ id: checking, budgetId, name: "Checking", type: "checking" },
				{
					id: house,
					budgetId,
					name: "House",
					type: "other_asset",
					onBudget: false,
					notes: "Appraised 2025",
					sortOrder: 2,
				},
				{
					id: closedSavings,
					budgetId,
					name: "Old Savings",
					type: "savings",
					closed: true,
					sortOrder: 1,
				},
			])
			.run();
		const [income, household] = [generateId(), generateId()];
		db.insert(schema.categoryGroup)
			.values([
				{ id: income, budgetId, name: "Income", kind: "income" },
				{
					id: household,
					budgetId,
					name: "Household",
					budgetingScope: "by_group",
					flexBucket: "fixed",
					isHidden: true,
					rolloverEnabled: true,
					rolloverConfigured: true,
					rolloverStartMonth: "2026-02",
					rolloverStartBalance: -2_000,
					rolloverDisabledFromMonth: "2026-06",
					rolloverEarlierPeriods: [
						{ startMonth: "2025-10", startBalance: 500, endMonth: "2025-12" },
					],
				},
			])
			.run();
		const [salary, dining] = [generateId(), generateId()];
		db.insert(schema.category)
			.values([
				{ id: salary, groupId: income, name: "Salary" },
				{
					id: dining,
					groupId: household,
					name: "Dining",
					flexBucket: "non_monthly",
					notes: "Eat out less",
					sortOrder: 3,
				},
			])
			.run();
		const cafe = generateId();
		db.insert(schema.payee)
			.values({
				id: cafe,
				budgetId,
				name: "Cafe",
				autoCategoryId: dining,
				autoCategoryMode: "always",
			})
			.run();
		const [trip, work] = [generateId(), generateId()];
		db.insert(schema.tag)
			.values([
				{ id: trip, budgetId, name: "Trip", color: "blue", sortOrder: 1 },
				{ id: work, budgetId, name: "Work", isArchived: true },
			])
			.run();
		const [pay, coffee, valuation, toSavings, fromChecking] = [
			generateId(),
			generateId(),
			generateId(),
			generateId(),
			generateId(),
		];
		db.insert(schema.transaction)
			.values([
				{
					id: pay,
					accountId: checking,
					date: "2026-02-01",
					amount: 300_000,
					categoryId: salary,
					cleared: true,
					reconciled: true,
					importId: "file:row-1",
					createdAt: new Date("2026-02-01T08:00:00.000Z"),
				},
				{
					id: coffee,
					accountId: checking,
					date: "2026-02-03",
					amount: -450,
					payeeId: cafe,
					categoryId: dining,
					memo: "latte",
					originalStatement: "CAFE 123",
					isHidden: true,
					reviewStatus: "needs_review",
					reviewNote: "split with Sam?",
					externalTransactionId: "sfin-1",
					matchState: "matched",
					matchedPreviousSnapshot: {
						previous: {
							cleared: false,
							originalStatement: null,
							reviewStatus: "reviewed",
						},
						imported: {
							externalTransactionId: "sfin-1",
							date: "2026-02-03",
							amount: -450,
							originalStatement: "CAFE 123",
							payeeName: "Cafe",
							memo: null,
						},
					},
				},
				{
					id: valuation,
					accountId: house,
					date: "2026-01-01",
					amount: 30_000_000,
					entryKind: "opening",
				},
				{
					id: toSavings,
					accountId: checking,
					date: "2026-02-05",
					amount: -10_000,
					transferTransactionId: fromChecking,
					matchState: "transfer_auto_paired",
					transferPairSnapshot: { categoryId: dining },
				},
				{
					id: fromChecking,
					accountId: closedSavings,
					date: "2026-02-05",
					amount: 10_000,
					transferTransactionId: toSavings,
					transferPairUnlinked: true,
				},
			])
			.run();
		db.insert(schema.transactionTag)
			.values([
				{ transactionId: coffee, tagId: trip },
				{ transactionId: coffee, tagId: work },
			])
			.run();
		db.insert(schema.syncedTransactionTombstone)
			.values({
				id: generateId(),
				accountId: checking,
				provider: "simplefin",
				externalTransactionId: "sfin-deleted",
			})
			.run();
		db.insert(schema.budgetMember)
			.values({ id: generateId(), budgetId, userId: ownerId, role: "owner" })
			.run();

		const contents = backupOf(budgetId);
		const preview = service.preview({ source: SOURCE, contents });
		expect(preview.errors).toEqual([]);
		expect(preview.canCommit).toBe(true);
		expect(preview.modeSummary).toBe(
			"Forecast Mode (Category Layout), as in the imported file. To switch modes later, use Fresh Start.",
		);
		expect(preview.counts).toMatchObject({
			accounts: 3,
			budgetAccounts: 2,
			trackingAccounts: 1,
			closedAccounts: 1,
			categoryGroups: 2,
			categories: 2,
			payees: 1,
			tags: 2,
			transactions: 5,
			splits: 0,
			transfers: 1,
		});

		const restored = service.commit(restorerId, {
			source: SOURCE,
			contents,
			name: "Plans",
		});

		expect(restored.mode).toBe("forecast");
		expect(ledgerSnapshot(db, restored.id)).toEqual(
			ledgerSnapshot(db, budgetId),
		);
		const restoredJson = restoredRowsJson(db, restored.id);
		for (const id of sourceIds(db, budgetId)) {
			expect(restoredJson).not.toContain(id);
		}
	});

	it("keeps every monthly Assigned value of a Zero-Based budget", () => {
		const source = seedWorkedExample(db, ownerId);
		const restored = service.commit(restorerId, {
			source: SOURCE,
			contents: backupOf(source.budget.id),
			name: "Copy",
		});

		const assigned = ledgerSnapshot(db, restored.id).assigned;
		expect(assigned).toEqual([
			{ category: "Groceries", month: "2026-01", assigned: 40_000 },
			{ category: "Groceries", month: "2026-02", assigned: 45_000 },
		]);
	});

	it("writes nothing while previewing", () => {
		const source = seedWorkedExample(db, ownerId);
		const contents = backupOf(source.budget.id);
		const before = rowCounts(db);

		service.preview({ source: SOURCE, contents });

		expect(rowCounts(db)).toEqual(before);
	});

	it("leaves zero new rows in any table when the commit fails midway", () => {
		const source = seedWorkedExample(db, ownerId);
		const contents = backupOf(source.budget.id);
		// Fails after the Budget, accounts, Categories and transactions are in.
		db.$client
			.query(
				"create trigger fail_split_insert before insert on transaction_split begin select raise(abort, 'forced failure'); end",
			)
			.all();
		const before = rowCounts(db);

		expect(() =>
			service.commit(restorerId, { source: SOURCE, contents, name: "Boom" }),
		).toThrow("forced failure");

		expect(rowCounts(db)).toEqual(before);
	});

	describe("blocks backups from a newer OpenBudget", () => {
		function blocked(contents: string) {
			const preview = service.preview({ source: SOURCE, contents });
			expect(preview.canCommit).toBe(false);
			expect(preview.errors).toEqual([
				"This backup was made by a newer version of OpenBudget. Update OpenBudget, then try again.",
			]);
			const before = rowCounts(db);
			expect(() =>
				service.commit(restorerId, { source: SOURCE, contents, name: "New" }),
			).toThrow(
				expect.objectContaining({
					status: 422,
					message:
						"This backup was made by a newer version of OpenBudget. Update OpenBudget, then try again.",
				}),
			);
			expect(rowCounts(db)).toEqual(before);
		}

		it("with a formatVersion above the current one", () => {
			const source = seedWorkedExample(db, ownerId);
			const backup = JSON.parse(backupOf(source.budget.id));
			blocked(
				JSON.stringify({ ...backup, formatVersion: BACKUP_FORMAT_VERSION + 1 }),
			);
		});

		it("with a section this build doesn't recognize", () => {
			const source = seedWorkedExample(db, ownerId);
			const backup = JSON.parse(backupOf(source.budget.id));
			blocked(JSON.stringify({ ...backup, loanProfiles: [] }));
		});
	});

	describe("blocks Category Groups whose kind the backup's Budget Mode refuses", () => {
		function refused(
			mutate: (group: { kind: string }, budget: { mode: string }) => void,
			reason: string,
		) {
			const source = seedWorkedExample(db, ownerId);
			const backup = JSON.parse(backupOf(source.budget.id));
			const group = backup.groups[0];
			mutate(group, backup.budget);
			const contents = JSON.stringify(backup);
			const message = `Category Group "${group.name}": ${reason}`;

			const preview = service.preview({ source: SOURCE, contents });
			expect(preview.canCommit).toBe(false);
			expect(preview.errors).toEqual([message]);

			const before = rowCounts(db);
			expect(() =>
				service.commit(restorerId, { source: SOURCE, contents, name: "New" }),
			).toThrow(expect.objectContaining({ status: 422, message }));
			expect(rowCounts(db)).toEqual(before);
		}

		it("an income group in a Zero-Based backup", () => {
			refused((group) => {
				group.kind = "income";
			}, "Income category groups are not allowed in Zero-Based Mode");
		});

		it("a Credit Card Payment group in a Forecast backup", () => {
			refused((group, budget) => {
				budget.mode = "forecast";
				group.kind = "cc_payment";
			}, "Credit Card Payment category groups are not allowed in Forecast Mode");
		});
	});

	it("warns about Targets and Scheduled Transactions it doesn't restore yet", () => {
		const source = seedWorkedExample(db, ownerId);
		const backup = JSON.parse(backupOf(source.budget.id));
		const preview = service.preview({
			source: SOURCE,
			contents: JSON.stringify({
				...backup,
				targets: [{}, {}],
				scheduledTransactions: [{}],
			}),
		});

		expect(preview.canCommit).toBe(true);
		expect(preview.warnings.map(({ message }) => message)).toEqual([
			"2 Targets aren't restored yet. Set them up again in the new Budget.",
			"1 Scheduled Transaction isn't restored yet. Set it up again in the new Budget.",
		]);
	});

	it("blocks a damaged backup whose transfer points at a missing transaction", () => {
		const source = seedWorkedExample(db, ownerId);
		const backup = JSON.parse(backupOf(source.budget.id));
		backup.transactions[0].transferTransactionId = "gone";

		const preview = service.preview({
			source: SOURCE,
			contents: JSON.stringify(backup),
		});

		expect(preview.canCommit).toBe(false);
		expect(preview.errors).toEqual([
			`Transaction ${backup.transactions[0].id} refers to a missing transaction (gone).`,
		]);
	});

	it("reports files that aren't backups and sources that are coming soon", () => {
		expect(
			service.preview({ source: SOURCE, contents: "not json" }).errors,
		).toEqual(["This file isn't valid JSON."]);
		expect(service.preview({ source: "ynab", contents: "{}" })).toMatchObject({
			canCommit: false,
			errors: ["YNAB imports are coming soon."],
		});
		expect(() =>
			service.commit(restorerId, {
				source: "ynab",
				contents: "{}",
				name: "YNAB",
			}),
		).toThrow(MigrationImportError);
	});
});
