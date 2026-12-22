import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { BankAccountLinkService } from "@/lib/bank-sync/account-link-service";
import { SYNC_ENTITY_TYPES, type SyncEntityType } from "@/lib/contracts/common";
import { AccountService } from "@/lib/services/account-service";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TagService } from "@/lib/services/tag-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { providerTransaction } from "../lib/bank-sync/fake-provider";
import { linkedConnection } from "../lib/bank-sync/linked-connection";
import { testConfig } from "../test-config";
import { createTestDb } from "../test-utils";

// Syncs drain the Attachment deletion queue, which reads the instance config.
vi.mock("@/server/config", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/server/config")>()),
	getConfig: () => testConfig(),
}));

type Db = ReturnType<typeof createTestDb>;

const USER_ID = "owner";

function seedUser(db: Db) {
	db.insert(schema.user)
		.values({ id: USER_ID, name: "Owner", email: "owner@example.com" })
		.run();
}

function revisionOf(db: Db, budgetId: string): number {
	const row = db
		.select({ revision: schema.budget.revision })
		.from(schema.budget)
		.where(eq(schema.budget.id, budgetId))
		.get();
	if (!row) throw new Error(`Budget ${budgetId} not found`);
	return row.revision;
}

function tombstonesOf(db: Db, budgetId: string) {
	return db
		.select({
			entityType: schema.syncTombstone.entityType,
			entityId: schema.syncTombstone.entityId,
			deletedRevision: schema.syncTombstone.deletedRevision,
		})
		.from(schema.syncTombstone)
		.where(eq(schema.syncTombstone.budgetId, budgetId))
		.all();
}

const ENTITY_TABLES = SYNC_ENTITY_TYPES;

/** One row of every syncable entity, written with plain SQL like any caller. */
function seedEveryEntity(db: Db, budgetId: string, p: string) {
	db.$client.run(`
		INSERT INTO budget (id, name, created_by) VALUES ('${budgetId}', 'Budget ${p}', '${USER_ID}');
		INSERT INTO financial_account (id, budget_id, name, type) VALUES ('${p}-account', '${budgetId}', 'Checking', 'checking');
		INSERT INTO category_group (id, budget_id, name) VALUES ('${p}-group', '${budgetId}', 'Bills');
		INSERT INTO category (id, group_id, name) VALUES ('${p}-category', '${p}-group', 'Rent');
		INSERT INTO monthly_budget (id, category_id, month, assigned) VALUES ('${p}-monthly', '${p}-category', '2026-01', 600);
		INSERT INTO forecast_plan_entry (id, budget_id, target_kind, target_key, category_id, entry_kind, month, amount)
			VALUES ('${p}-plan', '${budgetId}', 'category', 'category:${p}-category', '${p}-category', 'month', '2026-01', 600);
		INSERT INTO target (id, category_id, cadence, rollover_behavior, amount) VALUES ('${p}-target', '${p}-category', 'monthly', 'set_aside', 600);
		INSERT INTO payee (id, budget_id, name, auto_category_id) VALUES ('${p}-payee', '${budgetId}', 'Landlord', '${p}-category');
		INSERT INTO tag (id, budget_id, name) VALUES ('${p}-tag', '${budgetId}', 'Home');
		INSERT INTO "transaction" (id, account_id, date, amount, category_id, payee_id)
			VALUES ('${p}-transaction', '${p}-account', '2026-01-03', -600, '${p}-category', '${p}-payee');
		INSERT INTO scheduled_transaction (id, account_id, frequency, next_date, amount)
			VALUES ('${p}-scheduled_transaction', '${p}-account', 'monthly', '2026-02-03', -600);
		INSERT INTO goal (id, budget_id, kind, name, target_amount) VALUES ('${p}-goal', '${budgetId}', 'save_up', 'Trip', 600);
	`);
}

const ENTITY_ID_SUFFIX: Record<SyncEntityType, string> = {
	financial_account: "account",
	category_group: "group",
	category: "category",
	monthly_budget: "monthly",
	forecast_plan_entry: "plan",
	target: "target",
	payee: "payee",
	tag: "tag",
	transaction: "transaction",
	scheduled_transaction: "scheduled_transaction",
	goal: "goal",
};

function updatedRevisionOf(db: Db, table: string, id: string): number {
	const row = db.$client
		.query<{ updated_revision: number }, [string]>(
			`SELECT updated_revision FROM "${table}" WHERE id = ?`,
		)
		.get(id);
	if (!row) throw new Error(`${table} ${id} not found`);
	return row.updated_revision;
}

describe("Budget Revision", () => {
	let db: Db;

	beforeEach(() => {
		db = createTestDb();
		seedUser(db);
	});

	it("tombstones a deleted Category with its monthly budgets, then stamps a transaction whose tags changed", () => {
		const budgetId = new BudgetService(db).create(USER_ID, {
			name: "Home",
		}).id;
		const categories = new CategoryService(db);
		const group = categories.createGroup(budgetId, { name: "Bills" });
		const rent = categories.createCategory(budgetId, group.id, {
			name: "Rent",
		});
		const grid = new BudgetGridService(db);
		grid.assignMoney(budgetId, rent.id, "2026-01", 600, USER_ID);
		grid.assignMoney(budgetId, rent.id, "2026-02", 650, USER_ID);
		const monthlyBudgetIds = db
			.select({ id: schema.monthlyBudget.id })
			.from(schema.monthlyBudget)
			.where(eq(schema.monthlyBudget.categoryId, rent.id))
			.all()
			.map(({ id }) => id);
		expect(monthlyBudgetIds).toHaveLength(2);
		const account = new AccountService(db).create(budgetId, {
			name: "Checking",
			type: "checking",
		});
		const tags = new TagService(db);
		const urgent = tags.create(budgetId, { name: "Urgent" });
		const ledger = new TransactionService(db);
		const groceries = ledger.create(budgetId, {
			accountId: account.id,
			date: "2026-01-05",
			amount: -2500,
		});
		const rentPayment = ledger.create(budgetId, {
			accountId: account.id,
			date: "2026-01-06",
			amount: -60000,
		});
		const beforeDelete = revisionOf(db, budgetId);
		expect(beforeDelete).toBeGreaterThan(0);

		categories.deleteCategory(budgetId, rent.id);

		const tombstones = tombstonesOf(db, budgetId);
		expect(
			tombstones
				.map(({ entityType, entityId }) => `${entityType}:${entityId}`)
				.sort(),
		).toEqual(
			[
				`category:${rent.id}`,
				...monthlyBudgetIds.map((id) => `monthly_budget:${id}`),
			].sort(),
		);
		for (const { deletedRevision } of tombstones) {
			expect(deletedRevision).toBeGreaterThan(beforeDelete);
			expect(deletedRevision).toBeLessThanOrEqual(revisionOf(db, budgetId));
		}

		const groceriesBefore = updatedRevisionOf(db, "transaction", groceries.id);
		ledger.update(budgetId, rentPayment.id, { tagIds: [urgent.id] });

		expect(updatedRevisionOf(db, "transaction", rentPayment.id)).toBe(
			revisionOf(db, budgetId),
		);
		expect(updatedRevisionOf(db, "transaction", groceries.id)).toBe(
			groceriesBefore,
		);
	});

	it.each(ENTITY_TABLES)(
		"stamps an updated %s with the new revision and tombstones it on delete",
		(table) => {
			seedEveryEntity(db, "b1", "a");
			const id = `a-${ENTITY_ID_SUFFIX[table]}`;
			const before = revisionOf(db, "b1");
			expect(updatedRevisionOf(db, table, id)).toBeGreaterThan(0);

			db.$client.run(
				`UPDATE "${table}" SET created_at = created_at + 1 WHERE id = ?`,
				[id],
			);
			const afterUpdate = revisionOf(db, "b1");
			expect(afterUpdate).toBeGreaterThan(before);
			expect(updatedRevisionOf(db, table, id)).toBe(afterUpdate);

			db.$client.run(`DELETE FROM "${table}" WHERE id = ?`, [id]);
			expect(revisionOf(db, "b1")).toBeGreaterThan(afterUpdate);
			expect(tombstonesOf(db, "b1").filter((t) => t.entityId === id)).toEqual([
				{
					entityType: table,
					entityId: id,
					deletedRevision: expect.any(Number),
				},
			]);
		},
	);

	it.each([
		{
			parent: "transaction",
			id: "a-transaction",
			insert: `INSERT INTO transaction_split (id, transaction_id, amount, category_id) VALUES ('s1', 'a-transaction', -600, 'a-category')`,
			update: "UPDATE transaction_split SET memo = 'half' WHERE id = 's1'",
			remove: "DELETE FROM transaction_split WHERE id = 's1'",
		},
		{
			parent: "transaction",
			id: "a-transaction",
			insert:
				"INSERT INTO transaction_tag (transaction_id, tag_id) VALUES ('a-transaction', 'a-tag')",
			remove:
				"DELETE FROM transaction_tag WHERE transaction_id = 'a-transaction'",
		},
		{
			parent: "transaction",
			id: "a-transaction",
			setup: `INSERT INTO transaction_split (id, transaction_id, amount) VALUES ('s1', 'a-transaction', -600)`,
			insert:
				"INSERT INTO transaction_split_tag (split_id, tag_id) VALUES ('s1', 'a-tag')",
			remove: "DELETE FROM transaction_split_tag WHERE split_id = 's1'",
		},
		{
			parent: "scheduled_transaction",
			id: "a-scheduled_transaction",
			insert: `INSERT INTO scheduled_transaction_split (id, scheduled_transaction_id, amount) VALUES ('s1', 'a-scheduled_transaction', -600)`,
			update:
				"UPDATE scheduled_transaction_split SET memo = 'half' WHERE id = 's1'",
			remove: "DELETE FROM scheduled_transaction_split WHERE id = 's1'",
		},
		{
			parent: "scheduled_transaction",
			id: "a-scheduled_transaction",
			insert:
				"INSERT INTO scheduled_transaction_tag (scheduled_transaction_id, tag_id) VALUES ('a-scheduled_transaction', 'a-tag')",
			remove: "DELETE FROM scheduled_transaction_tag",
		},
		{
			parent: "scheduled_transaction",
			id: "a-scheduled_transaction",
			setup: `INSERT INTO scheduled_transaction_split (id, scheduled_transaction_id, amount) VALUES ('s1', 'a-scheduled_transaction', -600)`,
			insert:
				"INSERT INTO scheduled_transaction_split_tag (split_id, tag_id) VALUES ('s1', 'a-tag')",
			remove: "DELETE FROM scheduled_transaction_split_tag",
		},
		{
			parent: "target",
			id: "a-target",
			insert:
				"INSERT INTO target_snooze (id, category_id, month) VALUES ('z1', 'a-category', '2026-01')",
			update: "UPDATE target_snooze SET month = '2026-02' WHERE id = 'z1'",
			remove: "DELETE FROM target_snooze WHERE id = 'z1'",
		},
		{
			parent: "goal",
			id: "a-goal",
			insert:
				"INSERT INTO goal_fund_allocation (id, goal_id, account_id, allocation_mode) VALUES ('f1', 'a-goal', 'a-account', 'full_balance')",
			update:
				"UPDATE goal_fund_allocation SET allocation_mode = 'fixed_amount' WHERE id = 'f1'",
			remove: "DELETE FROM goal_fund_allocation WHERE id = 'f1'",
		},
		{
			parent: "goal",
			id: "a-goal",
			insert:
				"INSERT INTO goal_liability_link (id, goal_id, account_id, tracking_path) VALUES ('l1', 'a-goal', 'a-account', 'pay_down_goal')",
			update:
				"UPDATE goal_liability_link SET tracking_path = 'unplanned' WHERE id = 'l1'",
			remove: "DELETE FROM goal_liability_link WHERE id = 'l1'",
		},
	])(
		"counts $insert as a change to its $parent",
		({ parent, id, setup, insert, update, remove }) => {
			seedEveryEntity(db, "b1", "a");
			if (setup) db.$client.run(setup);
			for (const statement of [insert, update, remove]) {
				if (!statement) continue;
				const before = revisionOf(db, "b1");
				db.$client.run(statement);
				const after = revisionOf(db, "b1");
				expect(after, statement).toBeGreaterThan(before);
				expect(updatedRevisionOf(db, parent, id), statement).toBe(after);
			}
		},
	);

	it("never changes another Budget's revision", () => {
		seedEveryEntity(db, "b1", "a");
		seedEveryEntity(db, "b2", "b");
		const other = revisionOf(db, "b2");

		db.$client.run(`
			UPDATE "transaction" SET memo = 'rent' WHERE id = 'a-transaction';
			INSERT INTO transaction_tag (transaction_id, tag_id) VALUES ('a-transaction', 'a-tag');
			DELETE FROM category_group WHERE id = 'a-group';
			DELETE FROM financial_account WHERE id = 'a-account';
		`);

		expect(revisionOf(db, "b2")).toBe(other);
		expect(tombstonesOf(db, "b2")).toEqual([]);
		expect(tombstonesOf(db, "b1").length).toBeGreaterThan(0);
	});

	it("tombstones every row a cascade deletes exactly once, at increasing revisions", () => {
		seedEveryEntity(db, "b1", "a");
		const start = revisionOf(db, "b1");

		db.$client.run("DELETE FROM category_group WHERE id = 'a-group'");
		const afterGroup = revisionOf(db, "b1");
		db.$client.run("DELETE FROM financial_account WHERE id = 'a-account'");
		const afterAccount = revisionOf(db, "b1");

		expect(afterGroup).toBeGreaterThan(start);
		expect(afterAccount).toBeGreaterThan(afterGroup);
		const tombstones = tombstonesOf(db, "b1");
		expect(
			tombstones
				.map(({ entityType, entityId }) => `${entityType}:${entityId}`)
				.sort(),
		).toEqual(
			[
				"category_group:a-group",
				"category:a-category",
				"monthly_budget:a-monthly",
				"target:a-target",
				"forecast_plan_entry:a-plan",
				"financial_account:a-account",
				"transaction:a-transaction",
				"scheduled_transaction:a-scheduled_transaction",
			].sort(),
		);
		for (const t of tombstones) {
			const [low, high] =
				t.entityType === "financial_account" ||
				t.entityType === "transaction" ||
				t.entityType === "scheduled_transaction"
					? [afterGroup, afterAccount]
					: [start, afterGroup];
			expect(t.deletedRevision).toBeGreaterThan(low);
			expect(t.deletedRevision).toBeLessThanOrEqual(high);
		}
		// Rows a cascade nulled out (the Payee's auto-category) count as changes.
		expect(updatedRevisionOf(db, "payee", "a-payee")).toBeGreaterThan(start);
	});

	it.each([
		{
			cascade: "its account is deleted",
			statement: "DELETE FROM financial_account WHERE id = 'a-account'",
		},
		{
			cascade: "the expense Category paying its liability is deleted",
			statement: "DELETE FROM category WHERE id = 'a-category'",
		},
	])("counts a Goal as changed when $cascade", ({ statement }) => {
		seedEveryEntity(db, "b1", "a");
		db.$client.run(
			"INSERT INTO goal_liability_link (id, goal_id, account_id, tracking_path, expense_category_id) VALUES ('l1', 'a-goal', 'a-account', 'pay_down_goal', 'a-category')",
		);
		const before = revisionOf(db, "b1");

		db.$client.run(statement);

		expect(updatedRevisionOf(db, "goal", "a-goal")).toBeGreaterThan(before);
	});

	it("deletes a whole Budget without writing tombstones", () => {
		seedEveryEntity(db, "b1", "a");
		db.$client.run(`
			INSERT INTO transaction_tag (transaction_id, tag_id) VALUES ('a-transaction', 'a-tag');
			INSERT INTO goal_fund_allocation (id, goal_id, account_id, allocation_mode) VALUES ('f1', 'a-goal', 'a-account', 'full_balance');
			INSERT INTO goal_liability_link (id, goal_id, account_id, tracking_path, expense_category_id) VALUES ('l1', 'a-goal', 'a-account', 'pay_down_goal', 'a-category');
		`);

		new BudgetService(db).delete("b1");

		expect(tombstonesOf(db, "b1")).toEqual([]);
		expect(db.select().from(schema.syncTombstone).all()).toEqual([]);
	});

	it("bumps the revision when the Scheduled Transaction tick posts", () => {
		seedEveryEntity(db, "b1", "a");
		const before = revisionOf(db, "b1");

		new ScheduledTransactionService(db).catchUp(
			"b1",
			new Date("2026-02-03T12:00:00Z"),
		);

		const posted = db
			.select({ id: schema.transaction.id })
			.from(schema.transaction)
			.where(
				eq(
					schema.transaction.scheduledTransactionId,
					"a-scheduled_transaction",
				),
			)
			.get();
		if (!posted) throw new Error("The tick posted nothing");
		const after = revisionOf(db, "b1");
		expect(after).toBeGreaterThan(before);
		expect(updatedRevisionOf(db, "transaction", posted.id)).toBeGreaterThan(
			before,
		);
		expect(
			updatedRevisionOf(db, "scheduled_transaction", "a-scheduled_transaction"),
		).toBe(after);
	});

	it("bumps the revision when Bank Sync imports a row", async () => {
		const setup = await linkedConnection({
			linkedAt: new Date("2025-12-01T12:00:00Z"),
		});
		const before = revisionOf(setup.db, "budget");
		setup.bank.state.transactions.push(
			providerTransaction({
				externalTransactionId: "TRN-1",
				date: "2025-12-02",
			}),
		);

		const { completion } = await new BankAccountLinkService(setup.db, {
			...setup.deps,
			now: () => new Date("2025-12-02T09:00:00Z"),
		}).syncNow("budget", "connection", "owner");
		await completion;

		const imported = setup.db
			.select({ id: schema.transaction.id })
			.from(schema.transaction)
			.where(eq(schema.transaction.externalTransactionId, "TRN-1"))
			.get();
		if (!imported) throw new Error("Bank Sync imported nothing");
		expect(revisionOf(setup.db, "budget")).toBeGreaterThan(before);
		expect(
			updatedRevisionOf(setup.db, "transaction", imported.id),
		).toBeGreaterThan(before);
	});
});
