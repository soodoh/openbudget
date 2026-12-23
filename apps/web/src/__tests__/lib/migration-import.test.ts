import { and, eq, inArray } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { isLoanAccountType, LOAN_ACCOUNT_TYPES } from "@/lib/contracts/common";
import { BACKUP_FORMAT_VERSION } from "@/lib/contracts/export";
import type { CreateScheduledInput } from "@/lib/contracts/planning";
import { generateId } from "@/lib/id";
import { commitNormalizedImport } from "@/lib/migration/commit";
import {
	MigrationImportError,
	MigrationImportService,
} from "@/lib/migration/migration-import-service";
import { AccountBalanceSnapshotService } from "@/lib/services/account-balance-snapshot-service";
import { AccountService } from "@/lib/services/account-service";
import { AutoAssignService } from "@/lib/services/auto-assign-service";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { catchUpDuePostings } from "@/lib/services/due-postings";
import { ExportService } from "@/lib/services/export-service";
import { InvestmentService } from "@/lib/services/investment-service";
import { InvestmentTransactionService } from "@/lib/services/investment-transaction-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TargetService } from "@/lib/services/target-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb, rowCounts } from "../test-utils";
import { backupAtVersion } from "./backup-format-contract";
import {
	makeAccount,
	makeBalanceSnapshot,
	makeNormalizedImport,
	makeTransaction,
} from "./normalized-import-builder";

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

/**
 * `seedWorkedExample` plus the Zero-Based planning extras: Rent has a Monthly
 * Target of 1,500.00; Groceries a Weekly Target (Fridays, 100.00) snoozed for
 * 2026-03; Insurance a Yearly and Travel a Custom Target (Insurance snoozed for
 * 2026-04); Gifts a Legacy Dated Target; the Visa payment Category a card
 * payoff Target.
 */
function seedPlanningExtras(db: Db, ownerId: string) {
	const source = seedWorkedExample(db, ownerId);
	const budgetId = source.budget.id;
	const groupId = db
		.select({ id: schema.category.groupId })
		.from(schema.category)
		.where(eq(schema.category.id, source.groceriesId))
		.get()?.id;
	if (!groupId) throw new Error("Groceries has no group");
	const addCategory = (name: string) => {
		const id = generateId();
		db.insert(schema.category).values({ id, groupId, name }).run();
		return id;
	};
	const rentId = addCategory("Rent");
	const insuranceId = addCategory("Insurance");
	const travelId = addCategory("Travel");
	const giftsId = addCategory("Gifts");
	addCategory("Fun"); // no Target
	new TransactionService(db).create(budgetId, {
		accountId: source.checking.id,
		date: "2026-01-02",
		amount: 500_000,
		payeeName: "Employer",
	});
	const grid = new BudgetGridService(db);
	grid.assignMoney(budgetId, rentId, "2026-01", 150_000, ownerId);
	grid.assignMoney(budgetId, insuranceId, "2026-01", 5_000, ownerId);

	const targets = new TargetService(db);
	targets.upsert(
		budgetId,
		rentId,
		{
			cadence: "monthly",
			rolloverBehavior: "set_aside",
			amount: 150_000,
			dayOfMonth: 1,
		},
		"owner",
	);
	targets.upsert(
		budgetId,
		source.groceriesId,
		{
			cadence: "weekly",
			rolloverBehavior: "set_aside",
			amount: 10_000,
			dayOfWeek: 5,
		},
		"owner",
	);
	targets.upsert(
		budgetId,
		insuranceId,
		{
			cadence: "yearly",
			rolloverBehavior: "refill_up_to",
			amount: 120_000,
			targetDate: "2026-11-15",
			startMonth: "2026-01",
		},
		"owner",
	);
	targets.upsert(
		budgetId,
		travelId,
		{
			cadence: "custom",
			rolloverBehavior: "have_balance",
			amount: 30_000,
			targetDate: "2026-06-30",
			intervalCount: 3,
			intervalUnit: "months",
			startMonth: "2026-01",
		},
		"owner",
	);
	targets.upsert(
		budgetId,
		source.ccPaymentCategory.id,
		{
			cadence: "custom",
			rolloverBehavior: "cc_payoff_by_date",
			targetDate: "2026-12-31",
		},
		"owner",
	);
	targets.upsert(
		budgetId,
		giftsId,
		{
			type: "balance_by_date",
			amount: 20_000,
			targetDate: "2026-09-30",
			monthlyContribution: 2_000,
		},
		"owner",
	);
	targets.setSnoozed(budgetId, source.groceriesId, "2026-03", true, "owner");
	targets.setSnoozed(budgetId, insuranceId, "2026-04", true, "owner");
	return { ...source, rentId, insuranceId, travelId, giftsId };
}

/** What a user sees for a month, with ids replaced by Category names. */
function planningView(db: Db, budgetId: string, month: string) {
	const grid = new BudgetGridService(db).getGridData(budgetId, month);
	return {
		readyToAssign: grid.readyToAssign,
		readyToAssignBreakdown: grid.readyToAssignBreakdown,
		summary: grid.summary,
		targetsSummary: grid.targetsSummary,
		categories: grid.groups
			.flatMap((group) => group.categories)
			.map(({ id: _id, linkedAccountId, ...cat }) => ({
				...cat,
				paysCard: linkedAccountId !== null,
			}))
			.sort((a, b) => a.name.localeCompare(b.name)),
	};
}

/** The Targets and Snoozes a Budget holds, keyed by Category name. */
function targetsByCategory(db: Db, budgetId: string) {
	const names = new Map(
		db
			.select({ id: schema.category.id, name: schema.category.name })
			.from(schema.category)
			.innerJoin(
				schema.categoryGroup,
				eq(schema.category.groupId, schema.categoryGroup.id),
			)
			.where(eq(schema.categoryGroup.budgetId, budgetId))
			.all()
			.map(({ id, name }) => [id, name]),
	);
	return {
		targets: new TargetService(db)
			.list(budgetId)
			.map(({ id: _id, categoryId, ...spec }) => ({
				category: names.get(categoryId),
				...spec,
			}))
			.sort((a, b) => `${a.category}`.localeCompare(`${b.category}`)),
		snoozes: db
			.select()
			.from(schema.targetSnooze)
			.all()
			.filter(({ categoryId }) => names.has(categoryId))
			.map(({ categoryId, month }) => ({
				category: names.get(categoryId),
				month,
			}))
			.sort((a, b) =>
				`${a.category}|${a.month}`.localeCompare(`${b.category}|${b.month}`),
			),
	};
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

	it("restores the worked example into a new Budget the restorer alone owns", async () => {
		const source = seedWorkedExample(db, ownerId);
		const contents = backupOf(source.budget.id);

		const preview = await service.preview({ source: SOURCE, contents });
		expect(preview.canCommit).toBe(true);
		expect(preview.errors).toEqual([]);
		expect(preview.warnings).toEqual([]);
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

		const restored = await service.commit(restorerId, {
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

	it("restores a Forecast Mode budget with its mode, layout, Rollover, tracking accounts and tags", async () => {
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
					// Its last activity, which a restore dates it by.
					closedDate: "2026-02-05",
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
		const preview = await service.preview({ source: SOURCE, contents });
		expect(preview.errors).toEqual([]);
		expect(preview.warnings).toEqual([]);
		expect(preview.canCommit).toBe(true);
		expect(preview.modeSummary).toBe(
			"Forecast Mode (Category Layout), as in the imported file. To switch modes later, use Fresh Start.",
		);
		expect(preview.counts).toMatchObject({
			accounts: 3,
			budgetAccounts: 2,
			trackingAccounts: 1,
			investmentAccounts: 0,
			closedAccounts: 1,
			categoryGroups: 2,
			categories: 2,
			payees: 1,
			tags: 2,
			transactions: 5,
			splits: 0,
			transfers: 1,
		});

		const restored = await service.commit(restorerId, {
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

	it("keeps every monthly Assigned value of a Zero-Based budget", async () => {
		const source = seedWorkedExample(db, ownerId);
		const restored = await service.commit(restorerId, {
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

	describe("Zero-Based planning extras", () => {
		// Through December: the seed's last Target is due 2026-12-31.
		const MONTHS = Array.from(
			{ length: 12 },
			(_, i) => `2026-${String(i + 1).padStart(2, "0")}`,
		);

		function restore(budgetId: string) {
			return service.commit(restorerId, {
				source: SOURCE,
				contents: backupOf(budgetId),
				name: "Copy",
			});
		}

		it("shows the same Available, Ready to Assign and Targets Summary every month", async () => {
			const source = seedPlanningExtras(db, ownerId);
			const sourceViews = MONTHS.map((month) =>
				planningView(db, source.budget.id, month),
			);
			// The comparison must not be vacuous: the source has Targets, and its
			// Targets Summary sees the snoozed Weekly Target in March.
			expect(sourceViews[2].targetsSummary).toMatchObject({
				snoozedCount: 1,
			});
			expect(sourceViews[2].targetsSummary?.currentMonthTotal).toBeGreaterThan(
				0,
			);

			const restored = await restore(source.budget.id);

			expect(MONTHS.map((m) => planningView(db, restored.id, m))).toEqual(
				sourceViews,
			);
		});

		it.each([2, 3])(
			"still restores a formatVersion %i backup, which has Targets but no Snoozes",
			async (version) => {
				const source = seedPlanningExtras(db, ownerId);
				const backup = backupAtVersion(
					JSON.parse(backupOf(source.budget.id)),
					version,
				);

				const restored = await service.commit(restorerId, {
					source: SOURCE,
					contents: JSON.stringify(backup),
					name: "Copy",
				});

				const copy = targetsByCategory(db, restored.id);
				expect(copy.targets).toEqual(
					targetsByCategory(db, source.budget.id).targets,
				);
				expect(copy.snoozes).toEqual([]);
			},
		);

		it.each([2, 3])(
			"blocks a formatVersion %i backup that has a Target Snoozes section",
			async (version) => {
				const source = seedPlanningExtras(db, ownerId);
				const full = JSON.parse(backupOf(source.budget.id));
				const backup = backupAtVersion(full, version);
				backup.targetSnoozes = full.targetSnoozes;

				const preview = await service.preview({
					source: SOURCE,
					contents: JSON.stringify(backup),
				});

				expect(preview.canCommit).toBe(false);
				expect(preview.errors).toEqual([
					`This backup is damaged: formatVersion ${version} backups can't have Target Snoozes.`,
				]);
			},
		);

		it("blocks a formatVersion 4 backup that lacks the Target Snoozes section", async () => {
			const source = seedPlanningExtras(db, ownerId);
			const backup = JSON.parse(backupOf(source.budget.id));
			delete backup.targetSnoozes;

			const preview = await service.preview({
				source: SOURCE,
				contents: JSON.stringify(backup),
			});

			expect(preview.canCommit).toBe(false);
			expect(preview.errors[0]).toContain("targetSnoozes");
		});

		it("restores Targets of every cadence and Snoozes against the restored Categories", async () => {
			const source = seedPlanningExtras(db, ownerId);
			const restored = await restore(source.budget.id);

			const copy = targetsByCategory(db, restored.id);
			expect(copy).toEqual(targetsByCategory(db, source.budget.id));
			expect(copy.targets.map(({ cadence }) => cadence).sort()).toEqual([
				"custom",
				"custom",
				"custom",
				"monthly",
				"weekly",
				"yearly",
			]);
			expect(copy.targets).toContainEqual(
				expect.objectContaining({
					category: "Gifts",
					legacyType: "balance_by_date",
					monthlyContribution: 2_000,
				}),
			);
			expect(copy.snoozes).toEqual([
				{ category: "Groceries", month: "2026-03" },
				{ category: "Insurance", month: "2026-04" },
			]);
		});

		it("funds Rent and skips the snoozed Groceries in the Underfunded preview", async () => {
			const source = seedPlanningExtras(db, ownerId);
			const restored = await restore(source.budget.id);
			const preview = (budgetId: string) =>
				new AutoAssignService(db).preview(budgetId, {
					month: "2026-03",
					strategy: "underfunded",
				});

			const sourcePreview = preview(source.budget.id);
			const restoredPreview = preview(restored.id);

			const funded = (p: typeof sourcePreview) =>
				p.items.map(({ categoryName, after, before }) => [
					categoryName,
					after - before,
				]);
			expect(funded(sourcePreview)).toContainEqual(["Rent", 150_000]);
			expect(funded(sourcePreview).map(([name]) => name)).not.toContain(
				"Groceries",
			);
			expect(funded(restoredPreview)).toEqual(funded(sourcePreview));
			expect(restoredPreview.totalChange).toBe(sourcePreview.totalChange);
			expect(restoredPreview.readyToAssignChange).toBe(
				sourcePreview.readyToAssignChange,
			);
		});

		it("funds Groceries once its Snooze is removed, in the source and the restore", async () => {
			const source = seedPlanningExtras(db, ownerId);
			const restored = await restore(source.budget.id);
			const groceriesIn = (budgetId: string) =>
				db
					.select({ id: schema.category.id })
					.from(schema.category)
					.innerJoin(
						schema.categoryGroup,
						eq(schema.category.groupId, schema.categoryGroup.id),
					)
					.where(
						and(
							eq(schema.categoryGroup.budgetId, budgetId),
							eq(schema.category.name, "Groceries"),
						),
					)
					.get()?.id;
			const fundedGroceries = (budgetId: string) => {
				const categoryId = groceriesIn(budgetId);
				if (!categoryId) throw new Error("no Groceries");
				new TargetService(db).setSnoozed(
					budgetId,
					categoryId,
					"2026-03",
					false,
					"owner",
				);
				const { items } = new AutoAssignService(db).preview(budgetId, {
					month: "2026-03",
					strategy: "underfunded",
				});
				return items.find((item) => item.categoryName === "Groceries");
			};

			const sourceGroceries = fundedGroceries(source.budget.id);
			const restoredGroceries = fundedGroceries(restored.id);

			// Four Fridays in March 2026, so the Snooze is what kept it out.
			expect(sourceGroceries).toBeDefined();
			expect(
				(sourceGroceries?.after ?? 0) - (sourceGroceries?.before ?? 0),
			).toBeGreaterThan(0);
			expect(
				(restoredGroceries?.after ?? 0) - (restoredGroceries?.before ?? 0),
			).toBe((sourceGroceries?.after ?? 0) - (sourceGroceries?.before ?? 0));
		});

		it("gives restored Targets and Snoozes fresh ids", async () => {
			const source = seedPlanningExtras(db, ownerId);
			const sourceTargetIds = db
				.select({ id: schema.target.id })
				.from(schema.target)
				.all()
				.map(({ id }) => id);
			const sourceSnoozeIds = db
				.select({ id: schema.targetSnooze.id })
				.from(schema.targetSnooze)
				.all()
				.map(({ id }) => id);
			const before = rowCounts(db);

			await restore(source.budget.id);

			const after = rowCounts(db);
			expect(after.target).toBe(before.target * 2);
			expect(after.target_snooze).toBe(before.target_snooze * 2);
			const ids = [
				...db.select({ id: schema.target.id }).from(schema.target).all(),
				...db
					.select({ id: schema.targetSnooze.id })
					.from(schema.targetSnooze)
					.all(),
			].map(({ id }) => id);
			// Source and restore together: every id is distinct.
			expect(ids).toHaveLength(
				(sourceTargetIds.length + sourceSnoozeIds.length) * 2,
			);
			expect(new Set(ids).size).toBe(ids.length);
		});

		it("previews the Target and Snooze counts without warning that they're skipped", async () => {
			const source = seedPlanningExtras(db, ownerId);

			const preview = await service.preview({
				source: SOURCE,
				contents: backupOf(source.budget.id),
			});

			expect(preview.canCommit).toBe(true);
			expect(preview.warnings).toEqual([]);
			expect(preview.counts).toMatchObject({ targets: 6, targetSnoozes: 2 });
		});

		describe("a payoff Target whose Category stopped paying a card", () => {
			/** The app leaves this state behind: an unused card changes type. */
			function seedUnlinkedPayoff() {
				const source = seedPlanningExtras(db, ownerId);
				const budgetId = source.budget.id;
				const accounts = new AccountService(db);
				const amex = accounts.create(budgetId, {
					name: "Amex",
					type: "credit_card",
					openingBalance: 0,
					openingDate: "2026-01-01",
				});
				const paymentCategory = db
					.select()
					.from(schema.category)
					.where(eq(schema.category.linkedAccountId, amex.id))
					.get();
				if (!paymentCategory) throw new Error("Amex has no payment Category");
				const targets = new TargetService(db);
				targets.upsert(
					budgetId,
					paymentCategory.id,
					{
						cadence: "custom",
						rolloverBehavior: "cc_payoff_by_date",
						targetDate: "2026-12-31",
					},
					"owner",
				);
				accounts.update(budgetId, amex.id, { type: "checking" });
				// Now an ordinary Category, so the app lets it be snoozed.
				targets.setSnoozed(
					budgetId,
					paymentCategory.id,
					"2026-05",
					true,
					"owner",
				);
				return source;
			}

			it("restores without it, and without its Snoozes, and warns", async () => {
				const source = seedUnlinkedPayoff();
				const sourceExtras = targetsByCategory(db, source.budget.id);
				expect(sourceExtras.targets.map((t) => t.category)).toContain("Amex");

				const contents = backupOf(source.budget.id);
				const preview = await service.preview({ source: SOURCE, contents });
				expect(preview.canCommit).toBe(true);
				expect(preview.warnings).toEqual([
					expect.objectContaining({
						code: "stale_payoff_targets_dropped",
						message:
							'A card payoff Target wasn\'t restored: "Amex" no longer pays a credit card.',
					}),
				]);
				expect(preview.counts).toMatchObject({ targets: 6, targetSnoozes: 2 });

				const restored = await service.commit(restorerId, {
					source: SOURCE,
					contents,
					name: "Copy",
				});
				const copy = targetsByCategory(db, restored.id);
				const without = (rows: Array<{ category?: string }>) =>
					rows.filter(({ category }) => category !== "Amex");
				expect(copy.targets).toEqual(without(sourceExtras.targets));
				expect(copy.snoozes).toEqual(without(sourceExtras.snoozes));
			});

			it("also drops one whose card account was deleted", async () => {
				const source = seedPlanningExtras(db, ownerId);
				const budgetId = source.budget.id;
				const accounts = new AccountService(db);
				const amex = accounts.create(budgetId, {
					name: "Amex",
					type: "credit_card",
					openingBalance: 0,
					openingDate: "2026-01-01",
				});
				const paymentCategory = db
					.select()
					.from(schema.category)
					.where(eq(schema.category.linkedAccountId, amex.id))
					.get();
				if (!paymentCategory) throw new Error("Amex has no payment Category");
				new TargetService(db).upsert(
					budgetId,
					paymentCategory.id,
					{
						cadence: "custom",
						rolloverBehavior: "cc_payoff_by_date",
						targetDate: "2026-12-31",
					},
					"owner",
				);
				accounts.delete(budgetId, amex.id);

				const preview = await service.preview({
					source: SOURCE,
					contents: backupOf(budgetId),
				});

				expect(preview.canCommit).toBe(true);
				expect(preview.warnings.map(({ code }) => code)).toEqual([
					"stale_payoff_targets_dropped",
				]);
			});

			it("still keeps the payoff Target on a Category that pays a card", async () => {
				const source = seedPlanningExtras(db, ownerId);

				const preview = await service.preview({
					source: SOURCE,
					contents: backupOf(source.budget.id),
				});

				expect(preview.warnings).toEqual([]);
			});
			it("accepts a Snooze on a Category relinked to an account after the Snooze", async () => {
				const source = seedPlanningExtras(db, ownerId);
				const budgetId = source.budget.id;
				const accounts = new AccountService(db);
				const amex = accounts.create(budgetId, {
					name: "Amex",
					type: "credit_card",
					openingBalance: 0,
					openingDate: "2026-01-01",
				});
				const paymentCategory = db
					.select()
					.from(schema.category)
					.where(eq(schema.category.linkedAccountId, amex.id))
					.get();
				if (!paymentCategory) throw new Error("Amex has no payment Category");
				// The card changes type, so its Category is unlinked and the app
				// lets it hold a Target and a Snooze. Then it is linked again.
				accounts.update(budgetId, amex.id, { type: "checking" });
				const targets = new TargetService(db);
				targets.upsert(
					budgetId,
					paymentCategory.id,
					{ cadence: "monthly", rolloverBehavior: "set_aside", amount: 5000 },
					"owner",
				);
				targets.setSnoozed(
					budgetId,
					paymentCategory.id,
					"2026-05",
					true,
					"owner",
				);
				new CategoryService(db).updateCategory(budgetId, paymentCategory.id, {
					linkedAccountId: amex.id,
				});
				const sourceExtras = targetsByCategory(db, budgetId);

				const contents = backupOf(budgetId);
				const preview = await service.preview({ source: SOURCE, contents });
				expect(preview.errors).toEqual([]);
				expect(preview.canCommit).toBe(true);

				const restored = await service.commit(restorerId, {
					source: SOURCE,
					contents,
					name: "Copy",
				});
				expect(targetsByCategory(db, restored.id)).toEqual(sourceExtras);
			});
		});

		describe("blocks a damaged backup", () => {
			type Row = Record<string, unknown>;
			type BackupJson = Record<string, Row[]>;
			async function blockedBy(
				mutate: (backup: BackupJson) => void,
			): Promise<string[]> {
				const source = seedPlanningExtras(db, ownerId);
				const backup = JSON.parse(backupOf(source.budget.id));
				mutate(backup);
				const before = rowCounts(db);
				const contents = JSON.stringify(backup);
				const { errors, canCommit } = await service.preview({
					source: SOURCE,
					contents,
				});
				expect(canCommit).toBe(false);
				await expect(
					service.commit(restorerId, { source: SOURCE, contents, name: "X" }),
				).rejects.toThrow(MigrationImportError);
				expect(rowCounts(db)).toEqual(before);
				return errors;
			}

			it("whose Target points at a missing Category", async () => {
				const errors = await blockedBy((backup) => {
					backup.targets[0].categoryId = "gone";
				});
				expect(errors[0]).toContain("missing Category (gone)");
			});

			it("with two Targets on one Category", async () => {
				const errors = await blockedBy((backup) => {
					const [first, second] = backup.targets.filter(
						(t) => t.rolloverBehavior !== "cc_payoff_by_date",
					);
					second.categoryId = first.categoryId;
				});
				expect(errors[0]).toContain("two Targets");
			});

			it("whose Snooze has no Target", async () => {
				const errors = await blockedBy((backup) => {
					const withTarget = new Set(backup.targets.map((t) => t.categoryId));
					const bare = backup.categories.find((c) => !withTarget.has(c.id));
					if (!bare) throw new Error("every Category has a Target");
					backup.targetSnoozes[0].categoryId = bare.id;
				});
				expect(errors[0]).toContain("Snooze");
			});

			/** The seed's Target of one shape, to break in one way. */
			const targetOf = {
				monthly: (t: Row) => t.cadence === "monthly",
				weekly: (t: Row) => t.cadence === "weekly",
				yearly: (t: Row) => t.cadence === "yearly",
				custom: (t: Row) =>
					t.cadence === "custom" &&
					t.rolloverBehavior !== "cc_payoff_by_date" &&
					t.legacyType === null,
				payoff: (t: Row) => t.rolloverBehavior === "cc_payoff_by_date",
				legacy: (t: Row) => t.legacyType !== null,
			};

			it.each([
				[
					"a Weekly Target with a weekday outside 0-6",
					"weekly",
					{ dayOfWeek: 7 },
				],
				["a Weekly Target with no weekday", "weekly", { dayOfWeek: null }],
				[
					"a Weekly amount above the cap",
					"weekly",
					{ amount: Math.floor(Number.MAX_SAFE_INTEGER / 5) + 1 },
				],
				["a negative amount", "weekly", { amount: -1 }],
				["a Monthly day outside 1-31", "monthly", { dayOfMonth: 32 }],
				["a Yearly Target with no due date", "yearly", { targetDate: null }],
				[
					"a Yearly Target starting after its due month",
					"yearly",
					{ startMonth: "2026-12" },
				],
				["a Custom Target with no due date", "custom", { targetDate: null }],
				[
					"a repeat count without a unit",
					"custom",
					{ intervalCount: 2, intervalUnit: null },
				],
				[
					"a card payoff Target on a Monthly cadence",
					"payoff",
					{ cadence: "monthly" },
				],
				[
					"a card payoff Target with no due date",
					"payoff",
					{ targetDate: null },
				],
				[
					"a Legacy Dated Target with a negative contribution",
					"legacy",
					{ monthlyContribution: -1 },
				],
			] as const)("with %s", async (_name, shape, change) => {
				const errors = await blockedBy((backup) => {
					const row = backup.targets.find(targetOf[shape]);
					if (!row) throw new Error(`the seed has no ${shape} Target`);
					Object.assign(row, change);
				});
				expect(errors[0]).toMatch(
					/Target on Category ".+" isn't one OpenBudget accepts\./,
				);
			});

			it("with Targets and Snoozes in a Forecast Budget", async () => {
				const errors = await blockedBy((backup) => {
					(backup.budget as unknown as Row).mode = "forecast";
				});
				expect(errors).toContain(
					"This Forecast Mode Budget has Targets, which only Zero-Based Mode uses.",
				);
				expect(errors).toContain(
					"This Forecast Mode Budget has Target Snoozes, which only Zero-Based Mode uses.",
				);
			});

			it("with only Snoozes in a Forecast Budget", async () => {
				const errors = await blockedBy((backup) => {
					(backup.budget as unknown as Row).mode = "forecast";
					backup.targets = [];
				});
				expect(errors).toContain(
					"This Forecast Mode Budget has Target Snoozes, which only Zero-Based Mode uses.",
				);
				expect(errors).not.toContain(
					"This Forecast Mode Budget has Targets, which only Zero-Based Mode uses.",
				);
			});

			it("with the same Snooze twice", async () => {
				const errors = await blockedBy((backup) => {
					backup.targetSnoozes.push({ ...backup.targetSnoozes[0] });
				});
				expect(errors[0]).toContain("twice");
			});

			it("with an invalid Snooze month", async () => {
				const errors = await blockedBy((backup) => {
					backup.targetSnoozes[0].month = "2026-13";
				});
				expect(errors[0]).toContain("Expected YYYY-MM");
			});
		});
	});

	it("writes nothing while previewing", async () => {
		const source = seedWorkedExample(db, ownerId);
		const contents = backupOf(source.budget.id);
		const before = rowCounts(db);

		await service.preview({ source: SOURCE, contents });

		expect(rowCounts(db)).toEqual(before);
	});

	it("leaves zero new rows in any table when the commit fails midway", async () => {
		const source = seedWorkedExample(db, ownerId);
		const contents = backupOf(source.budget.id);
		// Fails after the Budget, accounts, Categories and transactions are in.
		db.$client
			.query(
				"create trigger fail_split_insert before insert on transaction_split begin select raise(abort, 'forced failure'); end",
			)
			.all();
		const before = rowCounts(db);

		await expect(
			service.commit(restorerId, { source: SOURCE, contents, name: "Boom" }),
		).rejects.toThrow("forced failure");

		expect(rowCounts(db)).toEqual(before);
	});

	describe("blocks backups from a newer OpenBudget", () => {
		async function blocked(contents: string) {
			const preview = await service.preview({ source: SOURCE, contents });
			expect(preview.canCommit).toBe(false);
			expect(preview.errors).toEqual([
				"This backup was made by a newer version of OpenBudget. Update OpenBudget, then try again.",
			]);
			const before = rowCounts(db);
			await expect(
				service.commit(restorerId, { source: SOURCE, contents, name: "New" }),
			).rejects.toMatchObject({
				status: 422,
				message:
					"This backup was made by a newer version of OpenBudget. Update OpenBudget, then try again.",
			});
			expect(rowCounts(db)).toEqual(before);
		}

		it("with a formatVersion above the current one", async () => {
			const source = seedWorkedExample(db, ownerId);
			const backup = JSON.parse(backupOf(source.budget.id));
			await blocked(
				JSON.stringify({ ...backup, formatVersion: BACKUP_FORMAT_VERSION + 1 }),
			);
		});

		it("with a section this build doesn't recognize", async () => {
			const source = seedWorkedExample(db, ownerId);
			const backup = JSON.parse(backupOf(source.budget.id));
			await blocked(JSON.stringify({ ...backup, loanProfiles: [] }));
		});
	});

	/** Preview lists exactly `messages` and can't commit; commit 422s and writes nothing. */
	async function expectRestoreRefused(contents: string, messages: string[]) {
		const preview = await service.preview({ source: SOURCE, contents });
		expect(preview.canCommit).toBe(false);
		expect(preview.errors).toEqual(messages);

		const before = rowCounts(db);
		await expect(
			service.commit(restorerId, { source: SOURCE, contents, name: "New" }),
		).rejects.toMatchObject({ status: 422, message: messages[0] });
		expect(rowCounts(db)).toEqual(before);
	}

	describe("blocks Category Groups whose kind the backup's Budget Mode refuses", () => {
		async function refused(
			mutate: (
				group: { kind: string },
				backup: {
					budget: { mode: string };
					monthlyBudgets: unknown[];
					categories: { linkedAccountId: string | null }[];
				},
			) => void,
			reason: string,
		) {
			const source = seedWorkedExample(db, ownerId);
			const backup = JSON.parse(backupOf(source.budget.id));
			const group = backup.groups[0];
			mutate(group, backup);
			await expectRestoreRefused(JSON.stringify(backup), [
				`Category Group "${group.name}": ${reason}`,
			]);
		}

		it("an income group in a Zero-Based backup", async () => {
			await refused((group) => {
				group.kind = "income";
			}, "Income category groups are not allowed in Zero-Based Mode");
		});

		it("a Credit Card Payment group in a Forecast backup", async () => {
			await refused((group, backup) => {
				backup.budget.mode = "forecast";
				// Assigned and linked accounts are Zero-Based only; drop them so only
				// the group kind is refused.
				backup.monthlyBudgets = [];
				for (const cat of backup.categories) cat.linkedAccountId = null;
				group.kind = "cc_payment";
			}, "Credit Card Payment category groups are not allowed in Forecast Mode");
		});
	});

	describe("blocks a Reference Monthly Income that isn't null or a nonnegative Minor amount", () => {
		const MESSAGE =
			"The Budget: Reference Monthly Income must be a nonnegative integer amount";

		function withIncome(value: number | null) {
			const source = seedWorkedExample(db, ownerId);
			const backup = JSON.parse(backupOf(source.budget.id));
			backup.budget.referenceMonthlyIncome = value;
			return JSON.stringify(backup);
		}

		it("a negative amount", async () => {
			await expectRestoreRefused(withIncome(-5000), [MESSAGE]);
		});

		it.each([null, 0, 500_000])("restores %s", async (value) => {
			const contents = withIncome(value);
			expect(await service.preview({ source: SOURCE, contents })).toMatchObject(
				{
					canCommit: true,
					errors: [],
				},
			);
			const { id } = await service.commit(restorerId, {
				source: SOURCE,
				contents,
				name: "New",
			});
			expect(
				db
					.select({ income: schema.budget.referenceMonthlyIncome })
					.from(schema.budget)
					.where(eq(schema.budget.id, id))
					.get()?.income,
			).toBe(value);
		});

		it("is reported apart from the Budget Mode gate", async () => {
			const source = seedWorkedExample(db, ownerId);
			const backup = JSON.parse(backupOf(source.budget.id));
			backup.budget.mode = "forecast";
			backup.monthlyBudgets = [];
			for (const group of backup.groups) group.kind = "expense";
			for (const cat of backup.categories) cat.linkedAccountId = null;
			backup.budget.referenceMonthlyIncome = -5000;
			await expectRestoreRefused(JSON.stringify(backup), [
				"The Budget: Reference Monthly Income is only available in Zero-Based Mode",
				MESSAGE,
			]);
		});
	});

	describe("blocks mode-specific metadata the backup's Budget Mode refuses", () => {
		type Row = Record<string, unknown>;
		type Backup = {
			budget: Row & { mode: string };
			groups: (Row & { kind: string; name: string })[];
			categories: (Row & { name: string; linkedAccountId: string | null })[];
			monthlyBudgets: unknown[];
		};
		const ROLLOVER_ON = {
			rolloverEnabled: true,
			rolloverConfigured: true,
			rolloverStartMonth: "2026-01",
			rolloverStartBalance: -500,
		};

		async function refused(
			mutate: (backup: Backup) => void,
			messages: string[],
		) {
			const source = seedWorkedExample(db, ownerId);
			const backup: Backup = JSON.parse(backupOf(source.budget.id));
			mutate(backup);
			await expectRestoreRefused(JSON.stringify(backup), messages);
		}
		const everyday = (backup: Backup) => {
			const group = backup.groups.find(({ name }) => name === "Everyday");
			if (!group) throw new Error("No Everyday group");
			return group;
		};
		const groceries = (backup: Backup) => {
			const cat = backup.categories.find(({ name }) => name === "Groceries");
			if (!cat) throw new Error("No Groceries category");
			return cat;
		};

		it("a Credit Card Payment link in a Forecast backup", async () => {
			await refused(
				(backup) => {
					backup.budget.mode = "forecast";
					// Assigned is Zero-Based only, and so are Credit Card Payment groups.
					backup.monthlyBudgets = [];
					for (const group of backup.groups) group.kind = "expense";
					const linked = backup.categories.find((c) => c.linkedAccountId);
					if (!linked) throw new Error("No linked category");
					linked.name = "Visa";
				},
				[
					'Category "Visa": Linked Credit Card Payment categories are not allowed in Forecast Mode',
				],
			);
		});

		it("a By Group scope in a Zero-Based backup", async () => {
			await refused(
				(backup) => {
					everyday(backup).budgetingScope = "by_group";
				},
				[
					'Category Group "Everyday": Group-Level Budgeting (By Group) is only allowed in Forecast Mode',
				],
			);
		});

		it("a Flex Bucket on a group in a Zero-Based backup", async () => {
			await refused(
				(backup) => {
					everyday(backup).flexBucket = "fixed";
				},
				[
					'Category Group "Everyday": Flex Buckets are only allowed in Forecast Mode',
				],
			);
		});

		it("a Rollover on a group in a Zero-Based backup", async () => {
			await refused(
				(backup) => {
					Object.assign(everyday(backup), ROLLOVER_ON);
				},
				[
					'Category Group "Everyday": Opt-in Rollover is only allowed in Forecast Mode',
				],
			);
		});

		it("a Flex Bucket on a Category in a Zero-Based backup", async () => {
			await refused(
				(backup) => {
					groceries(backup).flexBucket = "non_monthly";
				},
				[
					'Category "Groceries": Flex Buckets are only allowed in Forecast Mode',
				],
			);
		});

		it("a Rollover on a Category in a Zero-Based backup", async () => {
			await refused(
				(backup) => {
					Object.assign(groceries(backup), ROLLOVER_ON);
				},
				[
					'Category "Groceries": Opt-in Rollover is only allowed in Forecast Mode',
				],
			);
		});

		it("a Flex Budget Rollover in a Zero-Based backup", async () => {
			await refused(
				(backup) => {
					Object.assign(backup.budget, ROLLOVER_ON);
				},
				["The Flex Budget: Opt-in Rollover is only allowed in Forecast Mode"],
			);
		});

		it("names every metadata a row breaks", async () => {
			await refused(
				(backup) => {
					Object.assign(groceries(backup), ROLLOVER_ON, {
						flexBucket: "fixed",
					});
				},
				[
					'Category "Groceries": Flex Buckets are only allowed in Forecast Mode',
					'Category "Groceries": Opt-in Rollover is only allowed in Forecast Mode',
				],
			);
		});
	});

	it("blocks a damaged backup whose transfer points at a missing transaction", async () => {
		const source = seedWorkedExample(db, ownerId);
		const backup = JSON.parse(backupOf(source.budget.id));
		backup.transactions[0].transferTransactionId = "gone";

		const preview = await service.preview({
			source: SOURCE,
			contents: JSON.stringify(backup),
		});

		expect(preview.canCommit).toBe(false);
		expect(preview.errors).toEqual([
			`Transaction ${backup.transactions[0].id} refers to a missing transaction (gone).`,
		]);
	});

	it("reports files that aren't backups and unregistered sources", async () => {
		expect(
			(await service.preview({ source: SOURCE, contents: "not json" })).errors,
		).toEqual(["This file isn't valid JSON."]);
		const unknownSource = "quicken" as unknown as "openbudget_json";
		expect(
			await service.preview({ source: unknownSource, contents: "{}" }),
		).toMatchObject({
			canCommit: false,
			errors: ["quicken imports are coming soon."],
		});
		await expect(
			service.commit(restorerId, {
				source: unknownSource,
				contents: "{}",
				name: "Quicken",
			}),
		).rejects.toThrow(MigrationImportError);
	});
});

describe("Migration Import: Scheduled Transactions and Account Balance Snapshots", () => {
	let db: Db;
	let ownerId: string;
	let restorerId: string;
	let service: MigrationImportService;
	let schedules: ScheduledTransactionService;

	beforeEach(() => {
		db = createTestDb() as Db;
		ownerId = insertUser(db, "Source Owner");
		restorerId = insertUser(db, "Restorer");
		service = new MigrationImportService(db);
		schedules = new ScheduledTransactionService(db);
	});

	function backupOf(budgetId: string): string {
		return JSON.stringify(
			new ExportService(db).exportBackup(budgetId, ownerId),
		);
	}

	function restore(budgetId: string) {
		return service.commit(restorerId, {
			source: SOURCE,
			contents: backupOf(budgetId),
			name: "Restored",
		});
	}

	function accountByName(budgetId: string, name: string) {
		const row = db
			.select()
			.from(schema.financialAccount)
			.where(eq(schema.financialAccount.budgetId, budgetId))
			.all()
			.find((account) => account.name === name);
		if (!row) throw new Error(`No account ${name}`);
		return row;
	}

	function addPayee(budgetId: string, name: string): string {
		const id = generateId();
		db.insert(schema.payee).values({ id, budgetId, name }).run();
		return id;
	}

	function addTag(budgetId: string, name: string): string {
		const id = generateId();
		db.insert(schema.tag).values({ id, budgetId, name }).run();
		return id;
	}

	function addCategory(budgetId: string, name: string): string {
		const groupId = generateId();
		const id = generateId();
		db.insert(schema.categoryGroup)
			.values({ id: groupId, budgetId, name: `${name} group` })
			.run();
		db.insert(schema.category).values({ id, groupId, name }).run();
		return id;
	}

	/** A Budget whose only account is a Checking account with a Rent category. */
	function seedRentBudget() {
		const budget = new BudgetService(db).create(ownerId, {
			name: "Rent Budget",
			template: "blank",
			mode: "zero_based",
			timezone: "America/Chicago",
		});
		const checking = new AccountService(db).create(budget.id, {
			name: "Checking",
			type: "checking",
			openingBalance: 1_000_000,
			openingDate: "2026-01-01",
		});
		const rentCategoryId = addCategory(budget.id, "Rent");
		const landlordId = addPayee(budget.id, "Landlord");
		return { budget, checking, rentCategoryId, landlordId };
	}

	function rentTransactions(budgetId: string) {
		const accountId = accountByName(budgetId, "Checking").id;
		return db
			.select()
			.from(schema.transaction)
			.where(eq(schema.transaction.accountId, accountId))
			.all()
			.filter(({ amount }) => amount === -150_000)
			.sort((a, b) => a.date.localeCompare(b.date));
	}

	/** Schedules with every id replaced by the name it points at. */
	function scheduleView(budgetId: string) {
		const names = new Map<string, string>();
		for (const row of db
			.select({ id: schema.category.id, name: schema.category.name })
			.from(schema.category)
			.all())
			names.set(row.id, row.name);
		for (const row of db
			.select({ id: schema.payee.id, name: schema.payee.name })
			.from(schema.payee)
			.all())
			names.set(row.id, row.name);
		for (const row of db
			.select({
				id: schema.financialAccount.id,
				name: schema.financialAccount.name,
			})
			.from(schema.financialAccount)
			.all())
			names.set(row.id, row.name);
		const name = (id: string | null) => (id === null ? null : names.get(id));
		return schedules
			.list(budgetId)
			.map((s) => ({
				account: s.accountName,
				transferAccount: s.transferAccountName,
				frequency: s.frequency,
				intervalDays: s.intervalDays,
				nextDate: s.nextDate,
				endDate: s.endDate,
				anchorDay: s.anchorDay,
				autoPost: s.autoPost,
				status: s.status,
				amount: s.amount,
				payee: s.payeeName,
				category: s.categoryName,
				memo: s.memo,
				tags: s.tags.map(({ name: tagName }) => tagName).sort(),
				splits: s.splits.map((line) => ({
					category: name(line.categoryId),
					payee: name(line.payeeId),
					transferAccount: name(line.transferAccountId),
					amount: line.amount,
					memo: line.memo,
					tags: line.tags.map(({ name: tagName }) => tagName).sort(),
				})),
			}))
			.sort((a, b) =>
				`${a.nextDate}${a.memo}`.localeCompare(`${b.nextDate}${b.memo}`),
			);
	}

	function snapshotView(budgetId: string) {
		const snapshots = new AccountBalanceSnapshotService(db);
		return db
			.select()
			.from(schema.financialAccount)
			.where(eq(schema.financialAccount.budgetId, budgetId))
			.all()
			.flatMap((account) =>
				snapshots
					.list(budgetId, account.id)
					.map(({ date, balance, source }) => ({
						account: account.name,
						date,
						balance,
						source,
					})),
			)
			.sort((a, b) =>
				`${a.account}${a.date}`.localeCompare(`${b.account}${b.date}`),
			);
	}

	function seedPostedMarchRent() {
		const seeded = seedRentBudget();
		schedules.create(seeded.budget.id, {
			accountId: seeded.checking.id,
			frequency: "monthly",
			nextDate: "2026-03-01",
			amount: -150_000,
			payeeId: seeded.landlordId,
			categoryId: seeded.rentCategoryId,
			memo: "Rent",
			autoPost: true,
			status: "active",
		});
		// The 2026-03 occurrence posts on its day; the schedule moves on to April.
		schedules.catchUp(seeded.budget.id, new Date("2026-03-01T18:00:00Z"));
		expect(rentTransactions(seeded.budget.id).map(({ date }) => date)).toEqual([
			"2026-03-01",
		]);
		return seeded;
	}

	async function restoreAndCheckPreview(budgetId: string) {
		const contents = backupOf(budgetId);
		const preview = await service.preview({ source: SOURCE, contents });
		expect(preview.canCommit).toBe(true);
		expect(preview.warnings).toEqual([]);
		expect(preview.counts).toMatchObject({ scheduledTransactions: 1 });
		return service.commit(restorerId, {
			source: SOURCE,
			contents,
			name: "Restored",
		});
	}

	it("restores a Rent schedule that already posted March: no duplicate March, April still posts on the 1st", async () => {
		const { budget } = seedPostedMarchRent();

		const restored = await restoreAndCheckPreview(budget.id);

		const [postedMarch] = rentTransactions(restored.id);
		const [restoredSchedule] = schedules.list(restored.id);
		expect(postedMarch.scheduledTransactionId).toBe(restoredSchedule.id);
		expect(restoredSchedule.id).not.toBe(schedules.list(budget.id)[0].id);
		expect(restoredSchedule).toMatchObject({
			status: "active",
			autoPost: true,
			nextDate: "2026-04-01",
		});

		// The budget loads on March 1 and again on March 15.
		schedules.catchUp(restored.id, new Date("2026-03-01T18:00:00Z"));
		schedules.catchUp(restored.id, new Date("2026-03-15T18:00:00Z"));
		expect(rentTransactions(restored.id).map(({ date }) => date)).toEqual([
			"2026-03-01",
		]);

		// April still posts on the 1st.
		schedules.catchUp(restored.id, new Date("2026-04-01T18:00:00Z"));
		expect(rentTransactions(restored.id).map(({ date }) => date)).toEqual([
			"2026-03-01",
			"2026-04-01",
		]);
		expect(schedules.list(restored.id)[0].nextDate).toBe("2026-05-01");
	});

	it("restores the occurrence ledger, so a schedule rewound to March doesn't post March twice", async () => {
		const { budget } = seedPostedMarchRent();
		// An edit that moves the next date back onto a date that already posted.
		db.update(schema.scheduledTransaction)
			.set({ nextDate: "2026-03-01" })
			.run();

		const restored = await restoreAndCheckPreview(budget.id);

		schedules.catchUp(restored.id, new Date("2026-03-15T18:00:00Z"));
		expect(rentTransactions(restored.id).map(({ date }) => date)).toEqual([
			"2026-03-01",
		]);
		expect(schedules.list(restored.id)[0]).toMatchObject({
			nextDate: "2026-04-01",
			status: "active",
		});
	});

	it("round-trips schedules with splits, tags, transfers, lifecycle and autoPost, and Account Balance Snapshots", async () => {
		const { budget, checking, rentCategoryId, landlordId } = seedRentBudget();
		const savings = new AccountService(db).create(budget.id, {
			name: "Savings",
			type: "savings",
			openingBalance: 500_000,
			openingDate: "2026-01-01",
		});
		const groceriesId = addCategory(budget.id, "Groceries");
		const marketId = addPayee(budget.id, "Market");
		const [bills, food] = [
			addTag(budget.id, "bills"),
			addTag(budget.id, "food"),
		];

		schedules.create(budget.id, {
			accountId: checking.id,
			frequency: "monthly",
			nextDate: "2026-04-01",
			amount: -150_000,
			payeeId: landlordId,
			categoryId: rentCategoryId,
			memo: "Rent",
			tagIds: [bills],
		});
		schedules.create(budget.id, {
			accountId: checking.id,
			transferAccountId: savings.id,
			frequency: "weekly",
			nextDate: "2026-04-03",
			amount: -2_500,
			memo: "Save",
			autoPost: false,
		});
		schedules.create(budget.id, {
			accountId: checking.id,
			frequency: "custom_days",
			intervalDays: 10,
			nextDate: "2026-04-05",
			endDate: "2026-12-31",
			amount: -9_000,
			memo: "Shopping",
			status: "paused",
			splits: [
				{
					amount: -6_000,
					categoryId: groceriesId,
					payeeId: marketId,
					memo: "food",
					tagIds: [food],
				},
				{ amount: -3_000, transferAccountId: savings.id, memo: "stash" },
			],
		});
		schedules.create(budget.id, {
			accountId: savings.id,
			frequency: "once",
			nextDate: "2026-06-01",
			amount: 1_000,
			memo: "Bonus",
			status: "ended",
		});
		const snapshotService = new AccountBalanceSnapshotService(db);
		snapshotService.upsert(budget.id, checking.id, {
			date: "2026-02-01",
			balance: 990_000,
			source: "manual",
		});
		snapshotService.upsert(budget.id, checking.id, {
			date: "2026-03-01",
			balance: 975_000,
			source: "csv",
		});
		snapshotService.upsert(budget.id, savings.id, {
			date: "2026-03-01",
			balance: 500_000,
			source: "valuation",
		});

		const contents = backupOf(budget.id);
		const preview = await service.preview({ source: SOURCE, contents });
		expect(preview.canCommit).toBe(true);
		expect(preview.warnings).toEqual([]);
		expect(preview.counts).toMatchObject({
			scheduledTransactions: 4,
			balanceSnapshots: 3,
		});

		const restored = await service.commit(restorerId, {
			source: SOURCE,
			contents,
			name: "Restored",
		});

		const sourceView = scheduleView(budget.id);
		expect(sourceView).toHaveLength(4);
		expect(scheduleView(restored.id)).toEqual(sourceView);
		expect(snapshotView(restored.id)).toEqual(snapshotView(budget.id));
		expect(snapshotView(restored.id)).toHaveLength(3);

		// Nothing in the restored Budget keeps a source schedule or snapshot id.
		const sourceScheduleIds = schedules.list(budget.id).map(({ id }) => id);
		const restoredScheduleIds = schedules.list(restored.id).map(({ id }) => id);
		for (const id of restoredScheduleIds)
			expect(sourceScheduleIds).not.toContain(id);
		const snapshotIdsOf = (budgetId: string) =>
			db
				.select({ id: schema.accountBalanceSnapshot.id })
				.from(schema.accountBalanceSnapshot)
				.innerJoin(
					schema.financialAccount,
					eq(
						schema.accountBalanceSnapshot.accountId,
						schema.financialAccount.id,
					),
				)
				.where(eq(schema.financialAccount.budgetId, budgetId))
				.all()
				.map(({ id }) => id);
		const sourceSnapshotIds = snapshotIdsOf(budget.id);
		const restoredSnapshotIds = snapshotIdsOf(restored.id);
		expect(restoredSnapshotIds).toHaveLength(3);
		for (const id of restoredSnapshotIds)
			expect(sourceSnapshotIds).not.toContain(id);
	});

	it("keeps the link from a posted transaction back to its schedule, and drops none of them", async () => {
		const { budget, checking } = seedRentBudget();
		schedules.create(budget.id, {
			accountId: checking.id,
			frequency: "monthly",
			nextDate: "2026-03-01",
			amount: -150_000,
			memo: "Rent",
		});
		schedules.catchUp(budget.id, new Date("2026-05-01T18:00:00Z"));
		expect(rentTransactions(budget.id)).toHaveLength(3);

		const restored = await restore(budget.id);

		const [restoredSchedule] = schedules.list(restored.id);
		const linked = rentTransactions(restored.id).map(
			({ scheduledTransactionId }) => scheduledTransactionId,
		);
		expect(linked).toEqual(Array(3).fill(restoredSchedule.id));
	});

	it("restores a backup that named the schedule on transfer counterparts too with only the primary rows posted", async () => {
		const { budget, checking, landlordId } = seedRentBudget();
		const savings = new AccountService(db).create(budget.id, {
			name: "Savings",
			type: "savings",
		});
		const post = (input: Partial<CreateScheduledInput>) => {
			const { id } = schedules.create(budget.id, {
				accountId: checking.id,
				frequency: "monthly",
				nextDate: "2026-03-01",
				amount: -500,
				autoPost: false,
				...input,
			});
			schedules.postOccurrence(budget.id, id, "2026-03-01");
			return id;
		};
		post({ memo: "Plain", transferAccountId: savings.id });
		const swapped = post({ memo: "Swapped", transferAccountId: savings.id });
		schedules.update(budget.id, swapped, {
			accountId: savings.id,
			transferAccountId: checking.id,
		});
		const split = post({
			memo: "Split",
			splits: [
				{ amount: -300, transferAccountId: savings.id },
				{ amount: -200 },
			],
		});
		schedules.update(budget.id, split, {
			accountId: savings.id,
			splits: [
				{ amount: -300, transferAccountId: checking.id },
				{ amount: -200 },
			],
		});
		// Plain inflows to Savings, each edited into the matching transfer from
		// Checking after posting: that row is still the primary one.
		for (const reversed of [
			post({ memo: "Reversed", accountId: savings.id, amount: 500 }),
			post({
				memo: "Reversed with Payee",
				accountId: savings.id,
				amount: 500,
				payeeId: landlordId,
			}),
		])
			schedules.update(budget.id, reversed, {
				accountId: checking.id,
				transferAccountId: savings.id,
				amount: -500,
			});

		const backup = JSON.parse(backupOf(budget.id));
		type Row = {
			id: string;
			transferTransactionId: string | null;
			scheduledTransactionId: string | null;
		};
		const rows = new Map<string, Row>(
			backup.transactions.map((row: Row) => [row.id, row]),
		);
		// Older versions named the schedule on every row of a posting.
		for (const row of rows.values())
			row.scheduledTransactionId ??=
				rows.get(row.transferTransactionId ?? "")?.scheduledTransactionId ??
				null;

		const restored = await service.commit(restorerId, {
			source: SOURCE,
			contents: JSON.stringify(backup),
			name: "Restored",
		});

		const memos = new Map(
			schedules.list(restored.id).map(({ id, memo }) => [id, memo]),
		);
		expect(
			new TransactionService(db)
				.list(restored.id)
				.transactions.filter((row) => row.scheduledTransactionId !== null)
				.map((row) => [
					memos.get(row.scheduledTransactionId ?? ""),
					row.accountName,
					row.amount,
				])
				.sort(),
		).toEqual([
			["Plain", "Checking", -500],
			["Reversed with Payee", "Savings", 500],
			["Reversed", "Savings", 500],
			["Split", "Checking", -500],
			["Swapped", "Checking", -500],
		]);
	});

	describe("a backup older than the posting history", () => {
		it.each([2, 3, 4])(
			"still restores a formatVersion %i backup, with its schedules but no posting history",
			async (version) => {
				const { budget } = seedPostedMarchRent();
				const contents = JSON.stringify(
					backupAtVersion(JSON.parse(backupOf(budget.id)), version),
				);

				const preview = await service.preview({ source: SOURCE, contents });
				expect(preview.canCommit).toBe(true);
				expect(preview.warnings.map(({ code }) => code)).toContain(
					"scheduledTransactionOccurrences_missing",
				);
				expect(preview.counts).toMatchObject({
					scheduledTransactions: 1,
					balanceSnapshots: 0,
				});
				const restored = await service.commit(restorerId, {
					source: SOURCE,
					contents,
					name: "From an older backup",
				});

				expect(scheduleView(restored.id)).toEqual(scheduleView(budget.id));
				expect(rentTransactions(restored.id)).toHaveLength(1);
			},
		);

		it("doesn't warn about a missing posting history when there are no schedules", async () => {
			const source = seedWorkedExample(db, ownerId);
			const backup = backupAtVersion(JSON.parse(backupOf(source.budget.id)), 4);
			backup.scheduledTransactions = [];

			const preview = await service.preview({
				source: SOURCE,
				contents: JSON.stringify(backup),
			});

			expect(preview.canCommit).toBe(true);
			expect(preview.warnings.map(({ code }) => code)).not.toContain(
				"scheduledTransactionOccurrences_missing",
			);
		});

		it.each(["scheduledTransactionOccurrences", "accountBalanceSnapshots"])(
			"blocks a formatVersion 4 backup that has a %s section",
			async (section) => {
				const { budget } = seedPostedMarchRent();
				const full = JSON.parse(backupOf(budget.id));
				const backup = backupAtVersion(full, 4);
				backup[section] = full[section];

				const preview = await service.preview({
					source: SOURCE,
					contents: JSON.stringify(backup),
				});

				expect(preview.canCommit).toBe(false);
				expect(preview.errors).toEqual([
					"This backup is damaged: formatVersion 4 backups can't have a Scheduled Transaction posting history or Account Balance Snapshots.",
				]);
			},
		);

		it("doesn't call a current backup that lacks the posting history old", async () => {
			const { budget } = seedPostedMarchRent();
			const backup = JSON.parse(backupOf(budget.id));
			delete backup.scheduledTransactionOccurrences;

			const preview = await service.preview({
				source: SOURCE,
				contents: JSON.stringify(backup),
			});

			expect(preview.canCommit).toBe(false);
			expect(preview.errors[0]).toContain("scheduledTransactionOccurrences");
			expect(preview.warnings).toEqual([]);
		});
	});

	it("blocks a schedule the app itself would never have saved", async () => {
		const { budget, checking } = seedRentBudget();
		schedules.create(budget.id, {
			accountId: checking.id,
			frequency: "monthly",
			nextDate: "2026-03-01",
			amount: -150_000,
			memo: "Rent",
		});
		const backup = JSON.parse(backupOf(budget.id));
		const damage = (change: (row: Record<string, unknown>) => void) => {
			const copy = structuredClone(backup);
			change(copy.scheduledTransactions[0]);
			return service.preview({
				source: SOURCE,
				contents: JSON.stringify(copy),
			});
		};

		expect(
			(
				await damage((row) => {
					row.frequency = "custom_days";
					row.intervalDays = null;
				})
			).errors,
		).toHaveLength(1);
		expect(
			(
				await damage((row) => {
					row.endDate = "2026-02-01";
				})
			).errors,
		).toHaveLength(1);
		expect(
			(
				await damage((row) => {
					row.anchorDay = 40;
				})
			).errors,
		).toHaveLength(1);
		expect((await damage(() => undefined)).canCommit).toBe(true);
	});

	it("blocks a split schedule with a parent category or a top-level transfer", async () => {
		const { budget, checking, rentCategoryId } = seedRentBudget();
		const savings = new AccountService(db).create(budget.id, {
			name: "Savings",
			type: "savings",
			openingBalance: 0,
			openingDate: "2026-01-01",
		});
		schedules.create(budget.id, {
			accountId: checking.id,
			frequency: "monthly",
			nextDate: "2026-03-01",
			amount: -150_000,
			memo: "Rent",
			splits: [
				{ amount: -100_000, categoryId: rentCategoryId },
				{ amount: -50_000, categoryId: rentCategoryId },
			],
		});
		const backup = JSON.parse(backupOf(budget.id));
		const damage = (change: (row: Record<string, unknown>) => void) => {
			const copy = structuredClone(backup);
			change(copy.scheduledTransactions[0]);
			return service.preview({
				source: SOURCE,
				contents: JSON.stringify(copy),
			});
		};

		expect((await damage(() => undefined)).canCommit).toBe(true);
		expect(
			(
				await damage((row) => {
					row.categoryId = rentCategoryId;
				})
			).errors,
		).toEqual([expect.stringContaining("parent category")]);
		expect(
			(
				await damage((row) => {
					row.transferAccountId = savings.id;
				})
			).errors,
		).toEqual([expect.stringContaining("top-level transfer")]);
		expect(
			(
				await damage((row) => {
					row.amount = -150_001;
				})
			).errors,
		).toEqual([expect.stringContaining("must sum")]);
	});

	it("restores a skipped and a linked occurrence, not as posted", async () => {
		const { budget, checking, landlordId } = seedPostedMarchRent();
		const [schedule] = schedules.list(budget.id);
		const bankRow = generateId();
		db.insert(schema.transaction)
			.values({
				id: bankRow,
				accountId: checking.id,
				date: "2026-05-02",
				amount: -150_000,
				payeeId: landlordId,
				memo: "Landlord, from the bank",
			})
			.run();
		schedules.skipOccurrence(budget.id, schedule.id, "2026-04-01");
		schedules.linkOccurrence(
			budget.id,
			schedule.id,
			"2026-05-01",
			bankRow,
			"editor",
		);

		const restored = await restore(budget.id);

		const occurrenceView = (budgetId: string) => {
			const [row] = schedules.list(budgetId);
			return db
				.select()
				.from(schema.scheduledTransactionOccurrence)
				.where(
					eq(
						schema.scheduledTransactionOccurrence.scheduledTransactionId,
						row.id,
					),
				)
				.all()
				.map(({ occurrenceDate, status, linkedTransactionId }) => ({
					occurrenceDate,
					status,
					linked: linkedTransactionId
						? db
								.select({ memo: schema.transaction.memo })
								.from(schema.transaction)
								.where(eq(schema.transaction.id, linkedTransactionId))
								.get()?.memo
						: null,
				}))
				.sort((a, b) => a.occurrenceDate.localeCompare(b.occurrenceDate));
		};
		expect(occurrenceView(budget.id)).toEqual([
			{ occurrenceDate: "2026-03-01", status: "posted", linked: null },
			{ occurrenceDate: "2026-04-01", status: "skipped", linked: null },
			{
				occurrenceDate: "2026-05-01",
				status: "linked",
				linked: "Landlord, from the bank",
			},
		]);
		expect(occurrenceView(restored.id)).toEqual(occurrenceView(budget.id));
		expect(scheduleView(restored.id)).toEqual(scheduleView(budget.id));
	});

	describe("Occurrence Links the app would never have saved", () => {
		function seedLinkedMay() {
			const seeded = seedPostedMarchRent();
			const [schedule] = schedules.list(seeded.budget.id);
			const bankRow = generateId();
			db.insert(schema.transaction)
				.values({
					id: bankRow,
					accountId: seeded.checking.id,
					date: "2026-05-02",
					amount: -150_000,
					payeeId: seeded.landlordId,
					memo: "Landlord, from the bank",
				})
				.run();
			schedules.linkOccurrence(
				seeded.budget.id,
				schedule.id,
				"2026-05-01",
				bankRow,
				"editor",
			);
			return { ...seeded, schedule, bankRow };
		}

		function damaged(
			budgetId: string,
			// biome-ignore lint/suspicious/noExplicitAny: the test edits arbitrary backup JSON
			change: (backup: any) => void,
		) {
			const backup = JSON.parse(backupOf(budgetId));
			change(backup);
			return JSON.stringify(backup);
		}

		async function expectBlocked(contents: string, problem: string) {
			const before = rowCounts(db);
			const preview = await service.preview({ source: SOURCE, contents });
			expect(preview.canCommit).toBe(false);
			expect(preview.errors).not.toEqual([]);
			for (const error of preview.errors) expect(error).toContain(problem);
			await expect(
				service.commit(restorerId, {
					source: SOURCE,
					contents,
					name: "Damaged",
				}),
			).rejects.toMatchObject({
				name: "MigrationImportError",
				status: 422,
				message: expect.stringContaining(problem),
			});
			expect(rowCounts(db)).toEqual(before);
		}

		const linkedRow = (backup: {
			scheduledTransactionOccurrences: unknown[];
		}) =>
			(
				backup.scheduledTransactionOccurrences as Record<string, unknown>[]
			).find((row) => row.status === "linked") as Record<string, unknown>;

		it("blocks two occurrences of one schedule that Link the same transaction", async () => {
			const { budget } = seedLinkedMay();
			const contents = damaged(budget.id, (backup) => {
				backup.scheduledTransactionOccurrences.push({
					...linkedRow(backup),
					occurrenceDate: "2026-06-01",
				});
			});

			await expectBlocked(contents, "another occurrence's Link");
		});

		it("blocks occurrences of two schedules that Link the same transaction", async () => {
			const { budget, checking, landlordId } = seedLinkedMay();
			const other = schedules.create(budget.id, {
				accountId: checking.id,
				frequency: "monthly",
				nextDate: "2026-07-01",
				amount: -150_000,
				payeeId: landlordId,
				memo: "Rent, second unit",
			});
			const contents = damaged(budget.id, (backup) => {
				backup.scheduledTransactionOccurrences.push({
					...linkedRow(backup),
					scheduledTransactionId: other.id,
				});
			});

			await expectBlocked(contents, "another occurrence's Link");
		});

		it("blocks a Link to a transaction posted from a Scheduled Transaction", async () => {
			const { budget } = seedLinkedMay();
			const [posted] = rentTransactions(budget.id);
			const contents = damaged(budget.id, (backup) => {
				linkedRow(backup).linkedTransactionId = posted.id;
			});

			await expectBlocked(contents, "posted from a Scheduled Transaction");
		});

		it("restores a linked occurrence whose transaction was deleted", async () => {
			const { budget } = seedLinkedMay();
			const contents = damaged(budget.id, (backup) => {
				linkedRow(backup).linkedTransactionId = null;
			});

			expect(await service.preview({ source: SOURCE, contents })).toMatchObject(
				{
					canCommit: true,
					errors: [],
				},
			);
			const restored = await service.commit(restorerId, {
				source: SOURCE,
				contents,
				name: "Restored",
			});
			const [row] = schedules.list(restored.id);
			expect(
				db
					.select({
						status: schema.scheduledTransactionOccurrence.status,
						linkedTransactionId:
							schema.scheduledTransactionOccurrence.linkedTransactionId,
					})
					.from(schema.scheduledTransactionOccurrence)
					.where(
						eq(
							schema.scheduledTransactionOccurrence.scheduledTransactionId,
							row.id,
						),
					)
					.all()
					.filter(({ status }) => status === "linked"),
			).toEqual([{ status: "linked", linkedTransactionId: null }]);
		});
	});

	it("blocks a schedule or split line that transfers to its own account", async () => {
		const { budget, checking, rentCategoryId } = seedRentBudget();
		schedules.create(budget.id, {
			accountId: checking.id,
			frequency: "monthly",
			nextDate: "2026-03-01",
			amount: -150_000,
			memo: "Rent",
			splits: [
				{ amount: -100_000, categoryId: rentCategoryId },
				{ amount: -50_000, categoryId: rentCategoryId },
			],
		});
		const backup = JSON.parse(backupOf(budget.id));
		const damage = (change: (copy: typeof backup) => void) => {
			const copy = structuredClone(backup);
			change(copy);
			return service.preview({
				source: SOURCE,
				contents: JSON.stringify(copy),
			});
		};

		expect(
			(
				await damage((copy) => {
					copy.scheduledTransactionSplits[0].categoryId = null;
					copy.scheduledTransactionSplits[0].transferAccountId = checking.id;
				})
			).errors,
		).toEqual([
			expect.stringContaining("transfers to its schedule's own account"),
		]);

		const plainBackup = structuredClone(backup);
		plainBackup.scheduledTransactionSplits = [];
		plainBackup.scheduledTransactions[0].transferAccountId = checking.id;
		const preview = await service.preview({
			source: SOURCE,
			contents: JSON.stringify(plainBackup),
		});
		expect(preview.canCommit).toBe(false);
		expect(preview.errors).toEqual([
			expect.stringContaining("transfers to its own account"),
		]);
	});

	it("keeps the createdAt of each Account Balance Snapshot", async () => {
		const { budget, checking } = seedRentBudget();
		new AccountBalanceSnapshotService(db).upsert(budget.id, checking.id, {
			date: "2026-03-01",
			balance: 975_000,
			source: "manual",
		});
		const createdAt = new Date("2026-03-02T09:30:00.000Z");
		db.update(schema.accountBalanceSnapshot)
			.set({ createdAt })
			.where(eq(schema.accountBalanceSnapshot.accountId, checking.id))
			.run();

		const restored = await restore(budget.id);

		const rows = db
			.select({ createdAt: schema.accountBalanceSnapshot.createdAt })
			.from(schema.accountBalanceSnapshot)
			.innerJoin(
				schema.financialAccount,
				eq(schema.accountBalanceSnapshot.accountId, schema.financialAccount.id),
			)
			.where(eq(schema.financialAccount.budgetId, restored.id))
			.all();
		expect(rows).toEqual([{ createdAt }]);
	});

	it("blocks a backup whose schedule or occurrence points at something missing", async () => {
		const { budget, checking } = seedRentBudget();
		schedules.create(budget.id, {
			accountId: checking.id,
			frequency: "monthly",
			nextDate: "2026-03-01",
			amount: -150_000,
			memo: "Rent",
		});
		schedules.catchUp(budget.id, new Date("2026-03-01T18:00:00Z"));
		const backup = JSON.parse(backupOf(budget.id));
		const before = rowCounts(db);

		const missingCategory = structuredClone(backup);
		missingCategory.scheduledTransactions[0].categoryId = "gone";
		const orphanOccurrence = structuredClone(backup);
		orphanOccurrence.scheduledTransactionOccurrences[0].scheduledTransactionId =
			"gone";
		const orphanSnapshot = structuredClone(backup);
		orphanSnapshot.accountBalanceSnapshots = [
			{ accountId: "gone", date: "2026-03-01", balance: 1, source: "manual" },
		];

		const missingLink = structuredClone(backup);
		Object.assign(missingLink.scheduledTransactionOccurrences[0], {
			status: "linked",
			linkedTransactionId: "gone",
		});

		for (const damaged of [
			missingCategory,
			orphanOccurrence,
			orphanSnapshot,
			missingLink,
		]) {
			const preview = await service.preview({
				source: SOURCE,
				contents: JSON.stringify(damaged),
			});
			expect(preview.canCommit).toBe(false);
			expect(preview.errors).toHaveLength(1);
			await expect(
				service.commit(restorerId, {
					source: SOURCE,
					contents: JSON.stringify(damaged),
					name: "Damaged",
				}),
			).rejects.toThrow();
		}
		expect(rowCounts(db)).toEqual(before);
	});

	it("restores a formatVersion 7 backup without valuationMode or cashSettlementBalance and round-trips formatVersion 8 Investment Accounts", async () => {
		const source = seedWorkedExample(db, ownerId);
		const v7 = backupAtVersion(JSON.parse(backupOf(source.budget.id)), 7);
		const v7Preview = await service.preview({
			source: SOURCE,
			contents: JSON.stringify(v7),
		});
		expect(v7Preview.canCommit).toBe(true);
		const restoredV7 = await service.commit(restorerId, {
			source: SOURCE,
			contents: JSON.stringify(v7),
			name: "From v7",
		});
		const v7Accounts = db
			.select()
			.from(schema.financialAccount)
			.where(eq(schema.financialAccount.budgetId, restoredV7.id))
			.all();
		expect(v7Accounts.every((a) => a.valuationMode === "holdings")).toBe(true);
		expect(v7Accounts.every((a) => a.cashSettlementBalance === 0)).toBe(true);

		const v8 = JSON.parse(backupOf(source.budget.id));
		v8.accounts.push({
			id: "inv-acc-1",
			budgetId: source.budget.id,
			name: "Crypto Wallet",
			type: "inv_crypto",
			onBudget: false,
			closed: false,
			notes: "Cold storage",
			valuationMode: "balance_only",
			cashSettlementBalance: 2500,
			sortOrder: 99,
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString(),
		});
		const v8Preview = await service.preview({
			source: SOURCE,
			contents: JSON.stringify(v8),
		});
		expect(v8Preview.canCommit).toBe(true);
		const restoredV8 = await service.commit(restorerId, {
			source: SOURCE,
			contents: JSON.stringify(v8),
			name: "From v8",
		});
		const restoredInv = db
			.select()
			.from(schema.financialAccount)
			.where(eq(schema.financialAccount.budgetId, restoredV8.id))
			.all()
			.find((a) => a.name === "Crypto Wallet");
		expect(restoredInv).toMatchObject({
			type: "inv_crypto",
			onBudget: false,
			valuationMode: "balance_only",
			cashSettlementBalance: 2500,
		});

		const invalidOnBudgetInv = structuredClone(v8);
		invalidOnBudgetInv.accounts[
			invalidOnBudgetInv.accounts.length - 1
		].onBudget = true;
		const invalidPreview = await service.preview({
			source: SOURCE,
			contents: JSON.stringify(invalidOnBudgetInv),
		});
		expect(invalidPreview.canCommit).toBe(false);
		expect(invalidPreview.errors[0]).toContain(
			"Investment accounts must be off-budget",
		);
	});

	describe("Investment Holdings", () => {
		function seedBrokerage(budgetId: string) {
			const accountId = generateId();
			db.insert(schema.financialAccount)
				.values({
					id: accountId,
					budgetId,
					name: "Crypto Wallet",
					type: "inv_crypto",
					onBudget: false,
					valuationMode: "holdings",
					cashSettlementBalance: 2_500,
					sortOrder: 5,
				})
				.run();
			db.insert(schema.investmentHolding)
				.values({
					id: generateId(),
					accountId,
					symbol: "BTC",
					name: "Bitcoin",
					assetClass: "crypto",
					quantity: "0.12345678",
					averageCostBasis: 6_000_000,
					quoteCurrency: "USD",
					pricingSource: "manual",
					manualPrice: 8_000_000,
					externalHoldingId: "ext-btc",
				})
				.run();
			return accountId;
		}

		it("round-trips Holdings so the restored account keeps its working balance", async () => {
			const source = seedWorkedExample(db, ownerId);
			seedBrokerage(source.budget.id);
			const sourceBalance = new AccountService(db)
				.list(source.budget.id)
				.find((a) => a.name === "Crypto Wallet")?.workingBalance;
			// $9,876.54 of Bitcoin + $25.00 cash settlement.
			expect(sourceBalance).toBe(990_154);

			const contents = backupOf(source.budget.id);
			expect(JSON.parse(contents).investmentHoldings).toHaveLength(1);
			const preview = await service.preview({ source: SOURCE, contents });
			expect(preview.canCommit).toBe(true);
			expect(preview.counts).toMatchObject({
				investmentAccounts: 1,
				investmentHoldings: 1,
			});
			expect(
				preview.accounts.find((a) => a.name === "Crypto Wallet")?.family,
			).toBe("investment");

			const restored = await service.commit(restorerId, {
				source: SOURCE,
				contents,
				name: "Restored",
			});
			const restoredAccount = new AccountService(db)
				.list(restored.id)
				.find((a) => a.name === "Crypto Wallet");
			expect(restoredAccount).toMatchObject({
				valuationMode: "holdings",
				cashSettlementBalance: 2_500,
				workingBalance: 990_154,
			});
			const holdings = db
				.select()
				.from(schema.investmentHolding)
				.where(
					eq(schema.investmentHolding.accountId, restoredAccount?.id ?? ""),
				)
				.all();
			expect(holdings).toHaveLength(1);
			expect(holdings[0]).toMatchObject({
				symbol: "BTC",
				name: "Bitcoin",
				assetClass: "crypto",
				quantity: "0.12345678",
				averageCostBasis: 6_000_000,
				pricingSource: "manual",
				manualPrice: 8_000_000,
				externalHoldingId: "ext-btc",
			});
		});

		it("stores Holdings as validation normalized them", async () => {
			const source = seedWorkedExample(db, ownerId);
			seedBrokerage(source.budget.id);
			const backup = JSON.parse(backupOf(source.budget.id));
			Object.assign(backup.investmentHoldings[0], {
				symbol: " btc ",
				name: "  Bitcoin ",
				quoteCurrency: " usd ",
				quantity: "0.50",
			});
			const contents = JSON.stringify(backup);
			expect(
				(await service.preview({ source: SOURCE, contents })).canCommit,
			).toBe(true);
			const restored = await service.commit(restorerId, {
				source: SOURCE,
				contents,
				name: "Restored",
			});
			const account = new AccountService(db)
				.list(restored.id)
				.find((a) => a.name === "Crypto Wallet");
			const [holding] = db
				.select()
				.from(schema.investmentHolding)
				.where(eq(schema.investmentHolding.accountId, account?.id ?? ""))
				.all();
			expect(holding).toMatchObject({
				symbol: "BTC",
				name: "Bitcoin",
				quoteCurrency: "USD",
				quantity: "0.5",
			});
			// 0.5 BTC at $80,000.00 plus $25.00 cash settlement; not FX-unavailable.
			expect(account?.workingBalance).toBe(4_002_500);
		});

		it("reads a formatVersion 7 backup as one with no Holdings, and rejects a v7 file that has the section", async () => {
			const source = seedWorkedExample(db, ownerId);
			const v7 = backupAtVersion(JSON.parse(backupOf(source.budget.id)), 7);
			expect(v7.investmentHoldings).toBeUndefined();
			const preview = await service.preview({
				source: SOURCE,
				contents: JSON.stringify(v7),
			});
			expect(preview.canCommit).toBe(true);
			expect(preview.counts?.investmentHoldings).toBe(0);

			const smuggled = await service.preview({
				source: SOURCE,
				contents: JSON.stringify({ ...v7, investmentHoldings: [] }),
			});
			expect(smuggled.canCommit).toBe(false);
			expect(smuggled.errors[0]).toContain(
				"formatVersion 7 backups can't have Investment Account Holdings",
			);
		});

		it("refuses Holdings on a non-investment account or without a manual price", async () => {
			const source = seedWorkedExample(db, ownerId);
			const brokerageId = seedBrokerage(source.budget.id);
			const backup = JSON.parse(backupOf(source.budget.id));
			const checkingId = backup.accounts.find(
				(a: { name: string }) => a.name === "Checking",
			).id;

			const onChecking = structuredClone(backup);
			onChecking.investmentHoldings[0].accountId = checkingId;
			const checkingPreview = await service.preview({
				source: SOURCE,
				contents: JSON.stringify(onChecking),
			});
			expect(checkingPreview.canCommit).toBe(false);
			expect(checkingPreview.errors.join(" ")).toContain(
				"isn't an Investment Account",
			);

			const unpriced = structuredClone(backup);
			unpriced.investmentHoldings[0].manualPrice = null;
			const unpricedPreview = await service.preview({
				source: SOURCE,
				contents: JSON.stringify(unpriced),
			});
			expect(unpricedPreview.canCommit).toBe(false);
			expect(unpricedPreview.errors.join(" ")).toContain(
				"Manual price is required",
			);

			const orphan = structuredClone(backup);
			orphan.investmentHoldings[0].accountId = `${brokerageId}-missing`;
			const orphanPreview = await service.preview({
				source: SOURCE,
				contents: JSON.stringify(orphan),
			});
			expect(orphanPreview.canCommit).toBe(false);
			expect(orphanPreview.errors.join(" ")).toContain("missing account");
		});
	});

	describe("Loan Accounts", () => {
		const terms = (aprBasisPoints: number) => ({
			aprBasisPoints,
			minimumPayment: 40_000,
			monthlyEscrowFees: 5_000,
			paymentDueDay: 31,
		});

		/** One loan of every type, each with its own APR, and a closed one. */
		function seedLoans(budgetId: string) {
			const accounts = new AccountService(db);
			for (const [index, type] of LOAN_ACCOUNT_TYPES.entries())
				accounts.create(budgetId, {
					name: type,
					type,
					openingBalance: -(index + 1) * 100_000,
					openingDate: "2026-01-01",
					loanTerms: terms((index + 1) * 100),
				});
			const { id } = accounts.create(budgetId, {
				name: "Paid off",
				type: "loan_auto",
				loanTerms: terms(999),
			});
			accounts.update(budgetId, id, { closed: true });
		}

		const loansOf = (budgetId: string) =>
			new AccountService(db)
				.list(budgetId)
				.filter(({ type }) => isLoanAccountType(type))
				.map(({ name, type, onBudget, closed, workingBalance, loanTerms }) => ({
					name,
					type,
					onBudget,
					closed,
					workingBalance,
					loanTerms,
				}));

		it("round-trips every loan type with its terms", async () => {
			const source = seedWorkedExample(db, ownerId);
			seedLoans(source.budget.id);
			const contents = backupOf(source.budget.id);

			const preview = await service.preview({ source: SOURCE, contents });
			expect(preview.errors).toEqual([]);
			expect(preview.counts).toMatchObject({
				loanAccounts: 7,
				trackingAccounts: 0,
			});
			expect(
				preview.accounts.find(({ name }) => name === "Paid off"),
			).toMatchObject({ family: "loan" });

			const restored = await service.commit(restorerId, {
				source: SOURCE,
				contents,
				name: "Restored",
			});
			const loans = loansOf(restored.id);
			expect(loans).toHaveLength(7);
			expect(loans).toEqual(loansOf(source.budget.id));
			expect(loans[0]).toMatchObject({
				type: "loan_mortgage",
				workingBalance: -100_000,
				loanTerms: terms(100),
			});
		});

		describe("auto-interest", () => {
			afterEach(() => vi.useRealTimers());
			const on = (day: string) =>
				vi.setSystemTime(new Date(`${day}T12:00:00Z`));
			const DUE_ON_15 = { aprBasisPoints: 600, paymentDueDay: 15 };

			/** Two loans added on January 15, one with auto-interest off. */
			function backUpLoans() {
				vi.useFakeTimers({ toFake: ["Date"] });
				on("2026-01-15");
				const source = seedWorkedExample(db, ownerId);
				const accounts = new AccountService(db);
				for (const name of ["Off", "On"]) {
					const { id } = accounts.create(source.budget.id, {
						name,
						type: "loan_auto",
						openingBalance: -1_200_000,
						loanTerms: DUE_ON_15,
					});
					if (name === "Off")
						accounts.update(source.budget.id, id, {
							autoInterestEnabled: false,
						});
				}
				return JSON.parse(backupOf(source.budget.id));
			}

			/** Restores on March 20 and catches up then and on April 15. */
			async function restoreLoans(backup: Record<string, unknown>) {
				on("2026-03-20");
				const { id } = await service.commit(restorerId, {
					source: SOURCE,
					contents: JSON.stringify(backup),
					name: "Restored",
				});
				const loans = () => {
					catchUpDuePostings(db, id);
					return new AccountService(db)
						.list(id)
						.filter(({ type }) => isLoanAccountType(type))
						.map(({ name, autoInterestEnabled, workingBalance }) => [
							name,
							autoInterestEnabled,
							workingBalance,
						]);
				};
				const restored = loans();
				on("2026-04-15");
				return { restored, nextMonth: loans() };
			}

			it("round-trips the toggle and posts what came due since the backup", async () => {
				expect(await restoreLoans(backUpLoans())).toEqual({
					restored: [
						["Off", false, -1_200_000],
						["On", true, -1_212_030],
					],
					nextMonth: [
						["Off", false, -1_200_000],
						["On", true, -1_218_090],
					],
				});
			});

			it("restores a formatVersion 12 backup with it on, starting after the restore day", async () => {
				const v12 = backupAtVersion(backUpLoans(), 12);

				expect(await restoreLoans(v12)).toEqual({
					restored: [
						["Off", true, -1_200_000],
						["On", true, -1_200_000],
					],
					nextMonth: [
						["Off", true, -1_206_000],
						["On", true, -1_206_000],
					],
				});
			});
		});

		describe("Paired Category", () => {
			/** The worked example with a $400.00 loan paired with Groceries. */
			function backUpPairedLoan() {
				const source = seedWorkedExample(db, ownerId);
				const group = new CategoryService(db).createGroup(source.budget.id, {
					name: "Debt",
				});
				new AccountService(db).create(source.budget.id, {
					name: "Car Loan",
					type: "loan_auto",
					loanTerms: { minimumPayment: 40_000, paymentDueDay: 15 },
					pairing: {
						newCategory: { groupId: group.id, name: "Car Payment" },
						targetAmount: 45_000,
					},
				});
				return JSON.parse(backupOf(source.budget.id));
			}

			type Rows = Record<string, unknown>[];
			const editRows = (
				backup: Record<string, unknown>,
				section: string,
				changes: Record<string, unknown>,
				matches: (row: Record<string, unknown>) => boolean = () => true,
			) => ({
				...backup,
				[section]: (backup[section] as Rows).map((row) =>
					matches(row) ? { ...row, ...changes } : row,
				),
			});

			async function restore(backup: Record<string, unknown>) {
				const { id } = await service.commit(restorerId, {
					source: SOURCE,
					contents: JSON.stringify(backup),
					name: "Restored",
				});
				const categoryId = new CategoryService(db)
					.listCategories(id)
					.find(({ name }) => name === "Car Payment")?.id;
				const loan = new AccountService(db)
					.list(id)
					.find(({ name }) => name === "Car Loan");
				return { categoryId, loan, id };
			}

			it("round-trips the pairing, which still holds the restored Target", async () => {
				const { id, categoryId = "", loan } = await restore(backUpPairedLoan());

				expect(loan?.pairedCategoryId).toBe(categoryId);
				expect(() =>
					new TargetService(db).delete(id, categoryId, "owner"),
				).toThrow("Car Loan");
			});

			it("restores a formatVersion 14 backup unpaired, with its Target", async () => {
				const v14 = backupAtVersion(backUpPairedLoan(), 14);

				const { id, categoryId, loan } = await restore(v14);

				expect(loan?.pairedCategoryId).toBeNull();
				expect(new TargetService(db).list(id)).toContainEqual(
					expect.objectContaining({ categoryId, amount: 45_000 }),
				);
			});

			it.each<[string, (backup: Record<string, unknown>) => unknown, string]>([
				[
					"in a Forecast Budget",
					(backup) => ({
						...backup,
						budget: { ...(backup.budget as object), mode: "forecast" },
					}),
					"only available in Zero-Based Mode",
				],
				[
					"with a missing Category",
					(backup) =>
						editRows(backup, "loanAccountProfiles", {
							pairedCategoryId: "gone",
						}),
					"refers to a missing Category (gone)",
				],
				[
					"on a closed loan",
					(backup) =>
						editRows(
							backup,
							"accounts",
							{ closed: true },
							({ name }) => name === "Car Loan",
						),
					"A closed loan can't be paired",
				],
				[
					"whose Target is below the minimum",
					(backup) =>
						editRows(backup, "loanAccountProfiles", { minimumPayment: 45_001 }),
					"can't be less than the loan's minimum payment",
				],
				[
					"without a Target",
					(backup) => ({ ...backup, targets: [], targetSnoozes: [] }),
					"has no Target",
				],
				[
					"with a Credit Card Payment Category",
					(backup) =>
						editRows(backup, "loanAccountProfiles", {
							pairedCategoryId: (backup.categories as Rows).find(
								({ linkedAccountId }) => linkedAccountId !== null,
							)?.id,
						}),
					"A Credit Card Payment Category can't be paired",
				],
				[
					"shared by two loans",
					(backup) => {
						const [profile] = backup.loanAccountProfiles as Rows;
						const loan = (backup.accounts as Rows).find(
							({ name }) => name === "Car Loan",
						);
						return {
							...backup,
							accounts: [
								...(backup.accounts as Rows),
								{ ...loan, id: "van", name: "Van" },
							],
							loanAccountProfiles: [profile, { ...profile, accountId: "van" }],
						};
					},
					"Two loans are paired with the same Category",
				],
			])("refuses a pairing %s", async (_case, damage, message) => {
				const preview = await service.preview({
					source: SOURCE,
					contents: JSON.stringify(damage(backUpPairedLoan())),
				});

				expect(preview.canCommit).toBe(false);
				expect(preview.errors.join(" ")).toContain(message);
			});
		});

		describe("credit card terms", () => {
			const CARD_TERMS = { aprBasisPoints: 1999, minimumPayment: 12_000 };

			/** The worked example's Visa with saved terms, backed up. */
			function backUpCard() {
				const source = seedWorkedExample(db, ownerId);
				const accounts = new AccountService(db);
				const visa = accounts
					.list(source.budget.id)
					.find(({ name }) => name === "Visa");
				accounts.update(source.budget.id, visa?.id ?? "", {
					cardTerms: CARD_TERMS,
				});
				return JSON.parse(backupOf(source.budget.id));
			}

			/** Each restored account's card terms, by name. */
			async function restoredCardTerms(backup: Record<string, unknown>) {
				const { id } = await service.commit(restorerId, {
					source: SOURCE,
					contents: JSON.stringify(backup),
					name: "Restored",
				});
				return Object.fromEntries(
					new AccountService(db)
						.list(id)
						.map(({ name, cardTerms }) => [name, cardTerms]),
				);
			}

			const editVisa = (
				backup: Record<string, unknown>,
				changes: Record<string, unknown>,
				name = "Visa",
			) => ({
				...backup,
				accounts: (backup.accounts as Record<string, unknown>[]).map((row) =>
					row.name === name ? { ...row, ...changes } : row,
				),
			});

			it("round-trips them", async () => {
				expect(await restoredCardTerms(backUpCard())).toMatchObject({
					Visa: CARD_TERMS,
					Checking: null,
				});
			});

			it("restores a formatVersion 13 backup, which has none", async () => {
				const v13 = backupAtVersion(backUpCard(), 13);

				expect(await restoredCardTerms(v13)).toMatchObject({ Visa: null });
			});

			it.each<[string, Record<string, unknown>, string, string]>([
				["only an APR", { cardMinimumPayment: null }, "Visa", "minimumPayment"],
				[
					"out of range",
					{ cardAprBasisPoints: 10_001 },
					"Visa",
					"APR cannot exceed 100%",
				],
				[
					"on an account that isn't a card",
					{ cardAprBasisPoints: 1999, cardMinimumPayment: 100 },
					"Checking",
					"Card terms apply only to credit card Budget Accounts",
				],
			])(
				"refuses a backup whose card terms are %s",
				async (_label, changes, name, message) => {
					const preview = await service.preview({
						source: SOURCE,
						contents: JSON.stringify(editVisa(backUpCard(), changes, name)),
					});

					expect(preview.canCommit).toBe(false);
					expect(preview.errors.join(" ")).toContain(message);
				},
			);
		});

		it("restores a formatVersion 11 backup, and rejects a v11 file that has loan profiles", async () => {
			const source = seedWorkedExample(db, ownerId);
			const v11 = backupAtVersion(JSON.parse(backupOf(source.budget.id)), 11);
			expect(v11.loanAccountProfiles).toBeUndefined();

			const restored = await service.commit(restorerId, {
				source: SOURCE,
				contents: JSON.stringify(v11),
				name: "Restored",
			});
			expect(balances(db, restored.id)).toEqual(balances(db, source.budget.id));

			const smuggled = await service.preview({
				source: SOURCE,
				contents: JSON.stringify({ ...v11, loanAccountProfiles: [] }),
			});
			expect(smuggled.canCommit).toBe(false);
			expect(smuggled.errors[0]).toContain(
				"formatVersion 11 backups can't have Loan Account terms",
			);
		});

		it.each<
			[string, (profiles: Record<string, unknown>[]) => unknown[], string]
		>([
			["missing", (rows) => rows.slice(1), "must have loan terms"],
			["duplicated", (rows) => [...rows, rows[0]], "two sets of loan terms"],
			[
				"on a missing account",
				(rows) => [...rows, { ...rows[0], accountId: "gone" }],
				"refer to a missing account (gone)",
			],
			[
				"out of range",
				([first, ...rows]) => [{ ...first, aprBasisPoints: 10_001 }, ...rows],
				"APR cannot exceed 100%",
			],
		])(
			"refuses a backup whose loan terms are %s",
			async (_, damage, message) => {
				const source = seedWorkedExample(db, ownerId);
				seedLoans(source.budget.id);
				const backup = JSON.parse(backupOf(source.budget.id));
				backup.loanAccountProfiles = damage(backup.loanAccountProfiles);

				const preview = await service.preview({
					source: SOURCE,
					contents: JSON.stringify(backup),
				});

				expect(preview.canCommit).toBe(false);
				expect(preview.errors.join(" ")).toContain(message);
			},
		);
	});

	describe("Investment Transactions", () => {
		/** These tests value from manual prices only. */
		const noFx = { refreshBudgetRates: async () => {} };

		/**
		 * A Holdings-mode brokerage with one entry of every kind, one of them on
		 * a Holding that was deleted afterwards.
		 */
		async function seedTrades(budgetId: string) {
			const accountId = new AccountService(db).create(
				budgetId,
				{
					name: "Brokerage",
					type: "inv_brokerage",
					cashSettlementBalance: 1_000_000,
				},
				"owner",
			).id;
			const investments = new InvestmentService(db, { fxRates: noFx });
			const trades = new InvestmentTransactionService(db, { fxRates: noFx });
			const hold = (symbol: string, quoteCurrency = "USD") =>
				investments.createHolding(
					budgetId,
					accountId,
					{
						symbol,
						name: symbol,
						assetClass: "us_equity",
						quantity: "0",
						quoteCurrency,
						pricingSource: "manual",
						manualPrice: 12_000,
					},
					"owner",
				);
			const { id: acme } = await hold("ACME");
			const { id: sold } = await hold("SOLD");
			for (const entry of [
				{ kind: "contribution", totalAmount: 50_000 },
				{ kind: "buy", holdingId: sold, quantity: "1", unitPrice: 500 },
				{
					kind: "buy",
					holdingId: acme,
					quantity: "10.123456789",
					unitPrice: 10_000,
					fees: 500,
					memo: "First lot",
				},
				{ kind: "split", holdingId: acme, quantity: "2" },
				{ kind: "sell", holdingId: acme, quantity: "5", unitPrice: 6_000 },
				{ kind: "dividend", holdingId: acme, totalAmount: 1_250 },
				{ kind: "interest", totalAmount: 75 },
				{ kind: "withdrawal", totalAmount: 20_000 },
			] as const)
				await trades.create(
					budgetId,
					accountId,
					{ date: "2026-03-02", ...entry },
					"owner",
				);
			await investments.deleteHolding(budgetId, accountId, sold, "owner");
			return { accountId, trades };
		}

		const listed = (trades: InvestmentTransactionService, budgetId: string) => {
			const account = new AccountService(db)
				.list(budgetId)
				.find(({ name }) => name === "Brokerage");
			if (!account) throw new Error("Brokerage missing");
			return {
				workingBalance: account.workingBalance,
				rows: trades.list(budgetId, account.id),
			};
		};

		it("round-trips every kind on its Holding without changing the account's value", async () => {
			const source = seedWorkedExample(db, ownerId);
			const { trades } = await seedTrades(source.budget.id);
			const contents = backupOf(source.budget.id);

			const preview = await service.preview({ source: SOURCE, contents });
			expect(preview.errors).toEqual([]);
			expect(preview.counts?.investmentTransactions).toBe(8);

			const restored = await service.commit(restorerId, {
				source: SOURCE,
				contents,
				name: "Restored",
			});
			const before = listed(trades, source.budget.id);
			const after = listed(trades, restored.id);
			expect(after.workingBalance).toBe(before.workingBalance);
			const portable = (rows: typeof before.rows) =>
				rows
					.map(
						({
							id: _id,
							accountId: _accountId,
							holdingId,
							updatedAt: _updatedAt,
							...row
						}) => ({ ...row, onHolding: holdingId !== null }),
					)
					.sort(
						(a, b) =>
							a.kind.localeCompare(b.kind) || a.totalAmount - b.totalAmount,
					);
			expect(portable(after.rows)).toEqual(portable(before.rows));
			expect(after.rows.find(({ memo }) => memo === "First lot")).toMatchObject(
				{
					kind: "buy",
					holdingSymbol: "ACME",
					quantity: "10.123456789",
					unitPrice: 10_000,
					totalAmount: 101_235,
					fees: 500,
					currency: "USD",
				},
			);
			// The entry on the deleted Holding keeps its amounts.
			expect(
				after.rows.find(({ totalAmount }) => totalAmount === 500),
			).toMatchObject({ kind: "buy", holdingId: null });
			const sourceRowIds = new Set(
				before.rows.flatMap(({ id, holdingId }) => [id, holdingId]),
			);
			sourceRowIds.delete(null);
			for (const { id, holdingId } of after.rows) {
				expect(sourceRowIds).not.toContain(id);
				if (holdingId) expect(sourceRowIds).not.toContain(holdingId);
			}
		});

		it("reads a formatVersion 10 backup as one with no Investment Transactions, and rejects a v10 file that has the section", async () => {
			const source = seedWorkedExample(db, ownerId);
			await seedTrades(source.budget.id);
			const v10 = backupAtVersion(JSON.parse(backupOf(source.budget.id)), 10);
			expect(v10.investmentTransactions).toBeUndefined();
			const preview = await service.preview({
				source: SOURCE,
				contents: JSON.stringify(v10),
			});
			expect(preview.canCommit).toBe(true);
			expect(preview.counts).toMatchObject({
				investmentHoldings: 1,
				investmentTransactions: 0,
			});

			const smuggled = await service.preview({
				source: SOURCE,
				contents: JSON.stringify({ ...v10, investmentTransactions: [] }),
			});
			expect(smuggled.canCommit).toBe(false);
			expect(smuggled.errors[0]).toContain(
				"formatVersion 10 backups can't have Investment Transactions",
			);
		});

		it("restores Investment Accounts from every earlier format version that has them", async () => {
			const source = seedWorkedExample(db, ownerId);
			await seedTrades(source.budget.id);
			const current = JSON.parse(backupOf(source.budget.id));
			for (const version of [8, 9, 10]) {
				const restored = await service.commit(restorerId, {
					source: SOURCE,
					contents: JSON.stringify(backupAtVersion(current, version)),
					name: `From v${version}`,
				});
				const account = new AccountService(db)
					.list(restored.id)
					.find(({ name }) => name === "Brokerage");
				expect(account?.workingBalance).toBe(
					listed(
						new InvestmentTransactionService(db, { fxRates: noFx }),
						source.budget.id,
					).workingBalance,
				);
			}
		});
	});
});

describe("Migration Import: account closure dates", () => {
	it("dates closed accounts by their last activity, else the import day, and leaves open ones empty", ({
		onTestFinished,
	}) => {
		vi.useFakeTimers({ toFake: ["Date"] });
		onTestFinished(() => {
			vi.useRealTimers();
		});
		// Still June 14 in the imported Budget's timezone.
		vi.setSystemTime(new Date("2026-06-15T03:00:00Z"));
		const db = createTestDb();
		const userId = insertUser(db, "Ana");
		const closed = (ref: string) =>
			makeAccount({ ref, name: ref, closed: true });
		const entry = (accountRef: string, ref: string, date: string) =>
			makeTransaction({ ref, accountRef, date, categoryRef: null });

		const budget = commitNormalizedImport(
			db,
			userId,
			makeNormalizedImport({
				budget: { timezone: "America/Los_Angeles" },
				accounts: [
					closed("entries"),
					closed("snapshots"),
					closed("snapshot-last"),
					closed("neither"),
					makeAccount({ ref: "open", name: "open" }),
				],
				transactions: [
					entry("entries", "t1", "2026-02-20"),
					entry("entries", "t2", "2026-01-12"),
					entry("snapshot-last", "t3", "2026-01-02"),
					entry("open", "t4", "2026-03-02"),
				],
				balanceSnapshots: [
					makeBalanceSnapshot({ accountRef: "snapshots", date: "2026-03-31" }),
					makeBalanceSnapshot({ accountRef: "snapshots", date: "2026-01-31" }),
					makeBalanceSnapshot({
						accountRef: "snapshot-last",
						date: "2026-04-30",
					}),
					makeBalanceSnapshot({ accountRef: "open", date: "2026-04-30" }),
				],
			}),
			{ name: "Imported" },
		);

		expect(
			Object.fromEntries(
				new AccountService(db)
					.list(budget.id)
					.map(({ name, closedDate }) => [name, closedDate]),
			),
		).toEqual({
			entries: "2026-02-20",
			snapshots: "2026-03-31",
			"snapshot-last": "2026-04-30",
			neither: "2026-06-14",
			open: null,
		});
	});
});
