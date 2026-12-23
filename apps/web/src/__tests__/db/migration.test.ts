import { Database } from "bun:sqlite";
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { AccountService } from "@/lib/services/account-service";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { BudgetService } from "@/lib/services/budget-service";
import { catchUpDuePostings } from "@/lib/services/due-postings";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { ForecastSettingsService } from "@/lib/services/forecast-settings-service";
import { PayeeService } from "@/lib/services/payee-service";
import { TargetService } from "@/lib/services/target-service";
import journal from "../../../drizzle/meta/_journal.json";

const migrationsFolder = fileURLToPath(
	new URL("../../../drizzle", import.meta.url),
);

function migrateThrough(sqlite: Database, maxIdx: number) {
	const folder = mkdtempSync(join(tmpdir(), "openbudget-migration-"));
	const entries = journal.entries.filter((entry) => entry.idx <= maxIdx);
	try {
		mkdirSync(join(folder, "meta"));
		writeFileSync(
			join(folder, "meta", "_journal.json"),
			JSON.stringify({ ...journal, entries }),
		);
		for (const entry of entries) {
			const filename = `${entry.tag}.sql`;
			copyFileSync(join(migrationsFolder, filename), join(folder, filename));
		}
		migrate(drizzle(sqlite), { migrationsFolder: folder });
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
}

function seedBudget(sqlite: Database, unifiedTargets = false) {
	sqlite.run(`
		INSERT INTO user (id, name, email) VALUES ('u1', 'Test User', 'migration@example.test');
		INSERT INTO budget (id, name, created_by) VALUES ('b1', 'Test Budget', 'u1');
		INSERT INTO financial_account (id, budget_id, name, type) VALUES
			('checking', 'b1', 'Checking', 'checking'), ('credit', 'b1', 'Credit', 'credit_card');
		INSERT INTO category_group (id, budget_id, name) VALUES ('g1', 'b1', 'Housing');
		INSERT INTO category (id, group_id, name) VALUES ('rent', 'g1', 'Rent');
		INSERT INTO monthly_budget (id, category_id, month, assigned) VALUES ('mb1', 'rent', '2026-01', 600);
		INSERT INTO "transaction" (id, account_id, date, amount, category_id)
			VALUES ('t1', 'checking', '2026-01-12', -500, 'rent');
	`);
	sqlite.run(
		unifiedTargets
			? "INSERT INTO target (id, category_id, cadence, rollover_behavior, amount) VALUES ('goal1', 'rent', 'monthly', 'set_aside', 600)"
			: "INSERT INTO target (id, category_id, type, amount) VALUES ('goal1', 'rent', 'monthly_funding', 600)",
	);
}

function expectBudgetAndDefaults(sqlite: Database) {
	expect(
		sqlite
			.query(`
		SELECT u.name AS user_name, b.name AS budget_name, a.name AS account_name,
			g.name AS group_name, c.name AS category_name, c.notes, c.linked_account_id,
			t.amount AS transaction_amount, t.import_id, t.entry_kind, goal.amount AS target_amount,
			mb.assigned
		FROM "transaction" t
		JOIN financial_account a ON t.account_id = a.id
		JOIN budget b ON a.budget_id = b.id
		JOIN user u ON b.created_by = u.id
		JOIN category c ON t.category_id = c.id
		JOIN category_group g ON c.group_id = g.id AND g.budget_id = b.id
		JOIN target goal ON goal.category_id = c.id
		JOIN monthly_budget mb ON mb.category_id = c.id
		WHERE t.id = 't1'
	`)
			.get(),
	).toEqual({
		user_name: "Test User",
		budget_name: "Test Budget",
		account_name: "Checking",
		group_name: "Housing",
		category_name: "Rent",
		notes: null,
		linked_account_id: null,
		transaction_amount: -500,
		import_id: null,
		entry_kind: "normal",
		target_amount: 600,
		assigned: 600,
	});
}

function expectParityConstraints(sqlite: Database) {
	sqlite.run(`
		INSERT INTO category (id, group_id, name) VALUES ('utilities', 'g1', 'Utilities');
		INSERT INTO category (id, group_id, name, notes, linked_account_id)
			VALUES ('payment', 'g1', 'Card Payment', 'Pay in full', 'credit');
		INSERT INTO "transaction" (id, account_id, date, amount, import_id, entry_kind) VALUES
			('t2', 'checking', '2026-01-13', -200, NULL, 'opening'),
			('t3', 'checking', '2026-01-14', -600, 'import-1', 'adjustment'),
			('t4', 'credit', '2026-01-14', -600, 'import-1', 'normal');
		INSERT INTO target (id, category_id, cadence, rollover_behavior, amount) VALUES ('goal2', 'utilities', 'monthly', 'have_balance', 700);
	`);
	expect(
		sqlite
			.query(
				"SELECT id FROM category WHERE linked_account_id IS NULL ORDER BY id",
			)
			.all(),
	).toEqual([{ id: "rent" }, { id: "utilities" }]);
	expect(
		sqlite
			.query(
				`SELECT id FROM "transaction" WHERE account_id = 'checking' AND import_id IS NULL ORDER BY id`,
			)
			.all(),
	).toEqual([{ id: "t1" }, { id: "t2" }]);
	expect(
		sqlite
			.query(
				`SELECT id FROM "transaction" WHERE import_id = 'import-1' ORDER BY id`,
			)
			.all(),
	).toEqual([{ id: "t3" }, { id: "t4" }]);

	expect(() =>
		sqlite.run(
			"UPDATE category SET linked_account_id = 'missing' WHERE id = 'utilities'",
		),
	).toThrow("FOREIGN KEY constraint failed");
	expect(() =>
		sqlite.run(
			"UPDATE category SET linked_account_id = 'credit' WHERE id = 'utilities'",
		),
	).toThrow("UNIQUE constraint failed: category.linked_account_id");
	expect(() =>
		sqlite.run(
			`UPDATE "transaction" SET import_id = 'import-1' WHERE id = 't2'`,
		),
	).toThrow(
		"UNIQUE constraint failed: transaction.account_id, transaction.import_id",
	);
	expect(() =>
		sqlite.run(`UPDATE "transaction" SET entry_kind = NULL WHERE id = 't2'`),
	).toThrow("NOT NULL constraint failed: transaction.entry_kind");
	expect(() =>
		sqlite.run("UPDATE target SET category_id = 'rent' WHERE id = 'goal2'"),
	).toThrow("UNIQUE constraint failed: target.category_id");

	sqlite.run("DELETE FROM financial_account WHERE id = 'credit'");
	expect(
		sqlite
			.query(
				"SELECT notes, linked_account_id FROM category WHERE id = 'payment'",
			)
			.get(),
	).toEqual({ notes: "Pay in full", linked_account_id: null });
	expect(
		sqlite.query(`SELECT id FROM "transaction" WHERE id = 't4'`).get(),
	).toBeNull();

	sqlite.run("DELETE FROM category WHERE id = 'rent'");
	expect(
		sqlite.query(`SELECT category_id FROM "transaction" WHERE id = 't1'`).get(),
	).toEqual({ category_id: null });
	expect(
		sqlite.query("SELECT id FROM target WHERE id = 'goal1'").get(),
	).toBeNull();
	expect(sqlite.query("PRAGMA foreign_key_check").all()).toEqual([]);
}

describe("0001_budget_parity migration", () => {
	it("migrates a fresh database and enforces defaults and constraints", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		const db = drizzle(sqlite);
		migrate(db, { migrationsFolder });
		seedBudget(sqlite, true);
		migrate(db, { migrationsFolder });
		expectBudgetAndDefaults(sqlite);
		expectParityConstraints(sqlite);
	});

	it("migrates a populated 0000 database without losing rows or foreign keys", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		migrateThrough(sqlite, 0);
		seedBudget(sqlite);
		migrate(drizzle(sqlite), { migrationsFolder });
		expectBudgetAndDefaults(sqlite);
		expectParityConstraints(sqlite);
	});

	it("rejects duplicate legacy targets without deleting either row", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		migrateThrough(sqlite, 0);
		seedBudget(sqlite);
		sqlite.run(
			"INSERT INTO target (id, category_id, type, amount) VALUES ('goal2', 'rent', 'balance', 700)",
		);

		expect(() => migrate(drizzle(sqlite), { migrationsFolder })).toThrow(
			expect.objectContaining({
				cause: expect.objectContaining({
					message: "UNIQUE constraint failed: target.category_id",
				}),
			}),
		);
		expect(sqlite.query("SELECT id FROM target ORDER BY id").all()).toEqual([
			{ id: "goal1" },
			{ id: "goal2" },
		]);
		expect(
			sqlite.query("SELECT created_at FROM __drizzle_migrations").all(),
		).toEqual([{ created_at: journal.entries[0].when }]);
	});
});

describe("0002 dual-mode foundation migration", () => {
	it("upgrades a v0.2.0 database with zero data loss and backfills defaults and cc_payment groups", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		migrateThrough(sqlite, 1);
		seedBudget(sqlite);
		sqlite.run(`
			INSERT INTO category_group (id, budget_id, name, sort_order) VALUES
				('g_cc_named', 'b1', 'Credit Card Payments', 1),
				('g_cc_linked', 'b1', 'Cards', 2);
			INSERT INTO category (id, group_id, name, linked_account_id) VALUES
				('cat_card', 'g_cc_linked', 'Credit', 'credit');
		`);

		migrate(drizzle(sqlite), { migrationsFolder });

		expectBudgetAndDefaults(sqlite);
		expect(
			sqlite
				.query("SELECT id, mode, timezone FROM budget WHERE id = 'b1'")
				.get(),
		).toEqual({
			id: "b1",
			mode: "zero_based",
			timezone: "UTC",
		});
		expect(
			sqlite.query("SELECT id, kind FROM category_group ORDER BY id").all(),
		).toEqual([
			{ id: "g1", kind: "expense" },
			{ id: "g_cc_linked", kind: "cc_payment" },
			{ id: "g_cc_named", kind: "cc_payment" },
		]);
		expect(
			sqlite
				.query(
					"SELECT id, linked_account_id FROM category WHERE id = 'cat_card'",
				)
				.get(),
		).toEqual({ id: "cat_card", linked_account_id: "credit" });
		expect(sqlite.query("PRAGMA foreign_key_check").all()).toEqual([]);
	});

	it("enforces defaults and NOT NULL constraints on mode, timezone, and kind", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		migrate(drizzle(sqlite), { migrationsFolder });
		seedBudget(sqlite, true);

		sqlite.run(`
			INSERT INTO budget (id, name, created_by, mode, timezone)
				VALUES ('b2', 'Forecast Budget', 'u1', 'forecast', 'America/New_York');
			INSERT INTO category_group (id, budget_id, name, kind)
				VALUES ('g_inc', 'b2', 'Income', 'income');
		`);

		expect(
			sqlite.query("SELECT id, mode, timezone FROM budget ORDER BY id").all(),
		).toEqual([
			{ id: "b1", mode: "zero_based", timezone: "UTC" },
			{ id: "b2", mode: "forecast", timezone: "America/New_York" },
		]);
		expect(
			sqlite.query("SELECT id, kind FROM category_group ORDER BY id").all(),
		).toEqual([
			{ id: "g1", kind: "expense" },
			{ id: "g_inc", kind: "income" },
		]);

		expect(() =>
			sqlite.run("UPDATE budget SET mode = NULL WHERE id = 'b1'"),
		).toThrow("NOT NULL constraint failed: budget.mode");
		expect(() =>
			sqlite.run("UPDATE budget SET timezone = NULL WHERE id = 'b1'"),
		).toThrow("NOT NULL constraint failed: budget.timezone");
		expect(() =>
			sqlite.run("UPDATE category_group SET kind = NULL WHERE id = 'g1'"),
		).toThrow("NOT NULL constraint failed: category_group.kind");
		expect(sqlite.query("PRAGMA foreign_key_check").all()).toEqual([]);
	});
});

describe("0003 original_statement migration", () => {
	it("upgrades a post-0002 database without data loss and adds nullable original_statement", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		migrateThrough(sqlite, 2);
		seedBudget(sqlite);

		migrate(drizzle(sqlite), { migrationsFolder });
		// Idempotent on re-run
		migrate(drizzle(sqlite), { migrationsFolder });

		expectBudgetAndDefaults(sqlite);
		expect(
			sqlite
				.query(
					`SELECT id, original_statement FROM "transaction" WHERE id = 't1'`,
				)
				.get(),
		).toEqual({
			id: "t1",
			original_statement: null,
		});

		sqlite.run(`
			INSERT INTO "transaction" (id, account_id, date, amount, original_statement) VALUES
				('t_imp', 'checking', '2026-01-15', -1299, 'SQ *BLUE BOTTLE COFFEE #42'),
				('t_man', 'checking', '2026-01-16', -500, NULL);
		`);
		expect(
			sqlite
				.query(
					`SELECT id, original_statement FROM "transaction" WHERE id IN ('t_imp', 't_man') ORDER BY id`,
				)
				.all(),
		).toEqual([
			{ id: "t_imp", original_statement: "SQ *BLUE BOTTLE COFFEE #42" },
			{ id: "t_man", original_statement: null },
		]);
		expect(sqlite.query("PRAGMA foreign_key_check").all()).toEqual([]);
	});
});

describe("0004 tag catalog migration", () => {
	it("upgrades a populated 0003 database without losing existing rows and creates the tag table", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		migrateThrough(sqlite, 3);
		seedBudget(sqlite);

		migrate(drizzle(sqlite), { migrationsFolder });

		expectBudgetAndDefaults(sqlite);
		sqlite.run(
			"INSERT INTO tag (id, budget_id, name) VALUES ('tag1', 'b1', 'Tax')",
		);
		expect(
			sqlite
				.query(
					"SELECT id, budget_id, name, color, is_archived, sort_order FROM tag WHERE id = 'tag1'",
				)
				.get(),
		).toEqual({
			id: "tag1",
			budget_id: "b1",
			name: "Tax",
			color: "slate",
			is_archived: 0,
			sort_order: 0,
		});
		expect(sqlite.query("PRAGMA foreign_key_check").all()).toEqual([]);
	});

	it("enforces tag defaults, uniqueness per budget, NOT NULL constraints, and budget cascade delete", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		migrate(drizzle(sqlite), { migrationsFolder });
		seedBudget(sqlite, true);
		sqlite.run(
			"INSERT INTO budget (id, name, created_by) VALUES ('b2', 'Second Budget', 'u1')",
		);

		sqlite.run(`
			INSERT INTO tag (id, budget_id, name, color, is_archived, sort_order) VALUES
				('t_b1_tax', 'b1', 'Tax', 'purple', 0, 0),
				('t_b1_arch', 'b1', 'Archived', 'orange', 1, 1),
				('t_b2_tax', 'b2', 'Tax', 'blue', 0, 0);
		`);

		expect(() =>
			sqlite.run(
				"INSERT INTO tag (id, budget_id, name) VALUES ('dup', 'b1', 'Tax')",
			),
		).toThrow("UNIQUE constraint failed: tag.budget_id, tag.name");
		expect(() =>
			sqlite.run(
				"INSERT INTO tag (id, budget_id, name) VALUES ('orphan', 'missing', 'Orphan')",
			),
		).toThrow("FOREIGN KEY constraint failed");
		expect(() =>
			sqlite.run("UPDATE tag SET color = NULL WHERE id = 't_b1_tax'"),
		).toThrow("NOT NULL constraint failed: tag.color");
		expect(() =>
			sqlite.run("UPDATE tag SET is_archived = NULL WHERE id = 't_b1_tax'"),
		).toThrow("NOT NULL constraint failed: tag.is_archived");
		expect(() =>
			sqlite.run("UPDATE tag SET sort_order = NULL WHERE id = 't_b1_tax'"),
		).toThrow("NOT NULL constraint failed: tag.sort_order");

		sqlite.run("DELETE FROM budget WHERE id = 'b1'");
		expect(sqlite.query("SELECT id FROM tag ORDER BY id").all()).toEqual([
			{ id: "t_b2_tax" },
		]);
		expect(sqlite.query("PRAGMA foreign_key_check").all()).toEqual([]);
	});
});

describe("0005 transaction is_hidden migration", () => {
	it("upgrades a populated 0004 database with zero data loss and defaults is_hidden to false", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		migrateThrough(sqlite, 4);
		seedBudget(sqlite);
		sqlite.run(`
			INSERT INTO "transaction" (id, account_id, date, amount, entry_kind) VALUES
				('t_open', 'checking', '2026-01-01', 100000, 'opening'),
				('t_adj', 'checking', '2026-01-31', 500, 'adjustment');
		`);

		migrate(drizzle(sqlite), { migrationsFolder });
		// Re-running migrate must be idempotent.
		migrate(drizzle(sqlite), { migrationsFolder });

		expectBudgetAndDefaults(sqlite);
		expect(
			sqlite
				.query(
					`SELECT id, entry_kind, is_hidden FROM "transaction" ORDER BY id`,
				)
				.all(),
		).toEqual([
			{ id: "t1", entry_kind: "normal", is_hidden: 0 },
			{ id: "t_adj", entry_kind: "adjustment", is_hidden: 0 },
			{ id: "t_open", entry_kind: "opening", is_hidden: 0 },
		]);
		expect(sqlite.query("PRAGMA foreign_key_check").all()).toEqual([]);
	});

	it("enforces NOT NULL and persists boolean is_hidden values on transaction", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		migrate(drizzle(sqlite), { migrationsFolder });
		seedBudget(sqlite, true);

		sqlite.run(`
			INSERT INTO "transaction" (id, account_id, date, amount, is_hidden)
				VALUES ('t_hidden', 'checking', '2026-01-15', -2500, 1);
		`);

		expect(
			sqlite.query(`SELECT id, is_hidden FROM "transaction" ORDER BY id`).all(),
		).toEqual([
			{ id: "t1", is_hidden: 0 },
			{ id: "t_hidden", is_hidden: 1 },
		]);

		expect(() =>
			sqlite.run(`UPDATE "transaction" SET is_hidden = NULL WHERE id = 't1'`),
		).toThrow("NOT NULL constraint failed: transaction.is_hidden");
		expect(sqlite.query("PRAGMA foreign_key_check").all()).toEqual([]);
	});
});

describe("0006 tracking account subtypes and notes migration", () => {
	it.each([
		["v0.2.0 (0001)", 1],
		["post-0005", 5],
	] as const)(
		"migrates legacy tracking accounts by working balance sign from %s and adds nullable notes",
		(_label, startIdx) => {
			const sqlite = new Database(":memory:");
			try {
				sqlite.run("PRAGMA foreign_keys = ON");
				migrateThrough(sqlite, startIdx);
				seedBudget(sqlite);
				sqlite.run(`
				INSERT INTO financial_account (id, budget_id, name, type, on_budget, closed) VALUES
					('tr_pos', 'b1', 'Home Equity', 'tracking', 0, 0),
					('tr_zero_empty', 'b1', 'Empty Asset', 'tracking', 0, 0),
					('tr_zero_net', 'b1', 'Balanced Asset', 'tracking', 0, 0),
					('tr_neg', 'b1', 'Car Loan', 'tracking', 0, 0),
					('tr_closed_neg', 'b1', 'Old Debt', 'tracking', 0, 1);
				INSERT INTO "transaction" (id, account_id, date, amount) VALUES
					('tx_pos_1', 'tr_pos', '2026-01-01', 25000000),
					('tx_pos_2', 'tr_pos', '2026-01-10', -500000),
					('tx_zero_1', 'tr_zero_net', '2026-01-01', 10000),
					('tx_zero_2', 'tr_zero_net', '2026-01-02', -10000),
					('tx_neg_1', 'tr_neg', '2026-01-01', -1500000),
					('tx_neg_2', 'tr_neg', '2026-01-15', 50000),
					('tx_closed_1', 'tr_closed_neg', '2025-12-01', -20000);
			`);

				migrate(drizzle(sqlite), { migrationsFolder });

				expectBudgetAndDefaults(sqlite);
				expect(
					sqlite
						.query(
							"SELECT id, type, on_budget, closed, notes FROM financial_account ORDER BY id",
						)
						.all(),
				).toEqual([
					{
						id: "checking",
						type: "checking",
						on_budget: 1,
						closed: 0,
						notes: null,
					},
					{
						id: "credit",
						type: "credit_card",
						on_budget: 1,
						closed: 0,
						notes: null,
					},
					{
						id: "tr_closed_neg",
						type: "other_liability",
						on_budget: 0,
						closed: 1,
						notes: null,
					},
					{
						id: "tr_neg",
						type: "other_liability",
						on_budget: 0,
						closed: 0,
						notes: null,
					},
					{
						id: "tr_pos",
						type: "other_asset",
						on_budget: 0,
						closed: 0,
						notes: null,
					},
					{
						id: "tr_zero_empty",
						type: "other_asset",
						on_budget: 0,
						closed: 0,
						notes: null,
					},
					{
						id: "tr_zero_net",
						type: "other_asset",
						on_budget: 0,
						closed: 0,
						notes: null,
					},
				]);
				expect(
					sqlite
						.query(
							`SELECT count(*) AS count FROM "transaction" WHERE account_id LIKE 'tr_%'`,
						)
						.get(),
				).toEqual({ count: 7 });

				sqlite.run(
					"UPDATE financial_account SET notes = '123 Main St' WHERE id = 'tr_pos'",
				);
				expect(
					sqlite
						.query("SELECT notes FROM financial_account WHERE id = 'tr_pos'")
						.get(),
				).toEqual({ notes: "123 Main St" });
				expect(sqlite.query("PRAGMA foreign_key_check").all()).toEqual([]);
			} finally {
				sqlite.close();
			}
		},
	);
});

describe("0007 review queue core migration", () => {
	it("migrates v0.2.0 approved booleans to review_status, drops approved, and preserves rows and foreign keys", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		migrateThrough(sqlite, 6);
		seedBudget(sqlite);
		sqlite.run(`
			INSERT INTO "transaction" (id, account_id, date, amount, approved, entry_kind) VALUES
				('t_unapproved', 'checking', '2026-01-13', -1200, 0, 'normal'),
				('t_approved', 'checking', '2026-01-14', -2500, 1, 'normal'),
				('t_opening', 'checking', '2026-01-01', 10000, 0, 'opening'),
				('t_adjustment', 'checking', '2026-01-15', 50, 0, 'adjustment');
			INSERT INTO transaction_split (id, transaction_id, category_id, amount, memo) VALUES
				('sp1', 't_unapproved', 'rent', -1200, 'Split preserved');
		`);

		migrate(drizzle(sqlite), { migrationsFolder });

		expectBudgetAndDefaults(sqlite);

		const columns = (
			sqlite.query(`PRAGMA table_info("transaction")`).all() as Array<{
				name: string;
			}>
		).map((col) => col.name);
		expect(columns).not.toContain("approved");
		expect(columns).toContain("review_status");
		expect(columns).toContain("reviewer_id");
		expect(columns).toContain("review_note");

		expect(
			sqlite
				.query(
					`SELECT id, review_status, reviewer_id, review_note FROM "transaction" ORDER BY id`,
				)
				.all(),
		).toEqual([
			{
				id: "t1",
				review_status: "reviewed",
				reviewer_id: null,
				review_note: null,
			},
			{
				id: "t_adjustment",
				review_status: "reviewed",
				reviewer_id: null,
				review_note: null,
			},
			{
				id: "t_approved",
				review_status: "reviewed",
				reviewer_id: null,
				review_note: null,
			},
			{
				id: "t_opening",
				review_status: "reviewed",
				reviewer_id: null,
				review_note: null,
			},
			{
				id: "t_unapproved",
				review_status: "needs_review",
				reviewer_id: null,
				review_note: null,
			},
		]);
		expect(
			sqlite
				.query("SELECT id, transaction_id, amount FROM transaction_split")
				.all(),
		).toEqual([{ id: "sp1", transaction_id: "t_unapproved", amount: -1200 }]);
		expect(sqlite.query("PRAGMA foreign_key_check").all()).toEqual([]);
	});

	it("enforces review_status default/NOT NULL and reviewer_id FK with ON DELETE SET NULL", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		migrate(drizzle(sqlite), { migrationsFolder });
		seedBudget(sqlite, true);

		sqlite.run(`
			INSERT INTO user (id, name, email) VALUES ('u2', 'Partner', 'partner@example.test');
			INSERT INTO "transaction" (id, account_id, date, amount, review_status, reviewer_id, review_note)
				VALUES ('t_review', 'checking', '2026-01-16', -4200, 'needs_review', 'u2', 'Check receipt');
		`);

		expect(
			sqlite
				.query(
					`SELECT review_status, reviewer_id, review_note FROM "transaction" WHERE id = 't1'`,
				)
				.get(),
		).toEqual({
			review_status: "reviewed",
			reviewer_id: null,
			review_note: null,
		});

		expect(
			sqlite
				.query(
					`SELECT review_status, reviewer_id, review_note FROM "transaction" WHERE id = 't_review'`,
				)
				.get(),
		).toEqual({
			review_status: "needs_review",
			reviewer_id: "u2",
			review_note: "Check receipt",
		});

		expect(() =>
			sqlite.run(
				`UPDATE "transaction" SET review_status = NULL WHERE id = 't1'`,
			),
		).toThrow("NOT NULL constraint failed: transaction.review_status");

		expect(() =>
			sqlite.run(
				`UPDATE "transaction" SET reviewer_id = 'missing-user' WHERE id = 't_review'`,
			),
		).toThrow("FOREIGN KEY constraint failed");

		sqlite.run("DELETE FROM user WHERE id = 'u2'");
		expect(
			sqlite
				.query(
					`SELECT id, review_status, reviewer_id, review_note FROM "transaction" WHERE id = 't_review'`,
				)
				.get(),
		).toEqual({
			id: "t_review",
			review_status: "needs_review",
			reviewer_id: null,
			review_note: "Check receipt",
		});
		expect(sqlite.query("PRAGMA foreign_key_check").all()).toEqual([]);
	});
});

describe("0008 account_balance_snapshot migration", () => {
	it.each([
		["v0.2.0 (0001)", 1],
		["post-0007", 7],
	] as const)(
		"adds account_balance_snapshot table cleanly from %s without losing existing data",
		(_label, startIdx) => {
			const sqlite = new Database(":memory:");
			try {
				sqlite.run("PRAGMA foreign_keys = ON");
				migrateThrough(sqlite, startIdx);
				seedBudget(sqlite);
				sqlite.run(`
					INSERT INTO financial_account (id, budget_id, name, type, on_budget)
						VALUES ('home', 'b1', 'Primary Home', 'real_estate', 0);
				`);

				migrate(drizzle(sqlite), { migrationsFolder });
				// Re-running migrate must be idempotent.
				migrate(drizzle(sqlite), { migrationsFolder });

				expectBudgetAndDefaults(sqlite);

				sqlite.run(`
					INSERT INTO account_balance_snapshot (id, account_id, date, balance)
						VALUES ('snap_1', 'home', '2026-01-01', 42500000);
					INSERT INTO account_balance_snapshot (id, account_id, date, balance, source)
						VALUES
							('snap_2', 'home', '2026-02-01', 43000000, 'csv'),
							('snap_3', 'checking', '2026-01-01', 150000, 'sync');
				`);

				expect(
					sqlite
						.query(
							"SELECT id, account_id, date, balance, source FROM account_balance_snapshot ORDER BY id",
						)
						.all(),
				).toEqual([
					{
						id: "snap_1",
						account_id: "home",
						date: "2026-01-01",
						balance: 42500000,
						source: "manual",
					},
					{
						id: "snap_2",
						account_id: "home",
						date: "2026-02-01",
						balance: 43000000,
						source: "csv",
					},
					{
						id: "snap_3",
						account_id: "checking",
						date: "2026-01-01",
						balance: 150000,
						source: "sync",
					},
				]);

				// Enforces unique index on (account_id, date)
				expect(() =>
					sqlite.run(`
						INSERT INTO account_balance_snapshot (id, account_id, date, balance, source)
							VALUES ('snap_dup', 'home', '2026-01-01', 42600000, 'valuation');
					`),
				).toThrow(
					"UNIQUE constraint failed: account_balance_snapshot.account_id, account_balance_snapshot.date",
				);

				// Enforces NOT NULL and FK constraints
				expect(() =>
					sqlite.run(`
						INSERT INTO account_balance_snapshot (id, account_id, date, balance, source)
							VALUES ('snap_fk', 'missing_account', '2026-03-01', 1000, 'manual');
					`),
				).toThrow("FOREIGN KEY constraint failed");
				expect(() =>
					sqlite.run(
						"UPDATE account_balance_snapshot SET source = NULL WHERE id = 'snap_1'",
					),
				).toThrow(
					"NOT NULL constraint failed: account_balance_snapshot.source",
				);

				// Cascades delete when parent financial_account is removed
				sqlite.run("DELETE FROM financial_account WHERE id = 'home'");
				expect(
					sqlite
						.query("SELECT id FROM account_balance_snapshot ORDER BY id")
						.all(),
				).toEqual([{ id: "snap_3" }]);

				expect(sqlite.query("PRAGMA foreign_key_check").all()).toEqual([]);
			} finally {
				sqlite.close();
			}
		},
	);
});

describe("0009 transaction tags and flag_color retirement migration", () => {
	it("migrates all 6 v0.2.0 flag_color values into budget-scoped colored tags, preserves budget isolation, and drops flag_color", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		migrateThrough(sqlite, 1);
		seedBudget(sqlite);
		sqlite.run(`
			INSERT INTO budget (id, name, created_by) VALUES
				('b2', 'Second Budget', 'u1'),
				('b3', 'Unflagged Budget', 'u1');
			INSERT INTO financial_account (id, budget_id, name, type) VALUES
				('b2_checking', 'b2', 'B2 Checking', 'checking'),
				('b3_checking', 'b3', 'B3 Checking', 'checking');
			UPDATE "transaction" SET flag_color = 'red' WHERE id = 't1';
			INSERT INTO "transaction" (id, account_id, date, amount, flag_color) VALUES
				('t_b1_red_2', 'credit', '2026-01-13', -100, 'red'),
				('t_b1_orange', 'checking', '2026-01-14', -200, 'orange'),
				('t_b1_yellow', 'checking', '2026-01-15', -300, 'yellow'),
				('t_b1_green', 'checking', '2026-01-16', -400, 'green'),
				('t_b1_blue', 'checking', '2026-01-17', -500, 'blue'),
				('t_b1_purple', 'checking', '2026-01-18', -600, 'purple'),
				('t_b1_none', 'checking', '2026-01-19', -700, NULL),
				('t_b2_red', 'b2_checking', '2026-01-20', -800, 'red'),
				('t_b2_blue', 'b2_checking', '2026-01-21', -900, 'blue'),
				('t_b3_none', 'b3_checking', '2026-01-22', -1000, NULL);
		`);

		migrate(drizzle(sqlite), { migrationsFolder });
		// Idempotent on re-run
		migrate(drizzle(sqlite), { migrationsFolder });

		expectBudgetAndDefaults(sqlite);

		// flag_color column is retired from transaction table
		const txColumns = (
			sqlite.query(`PRAGMA table_info("transaction")`).all() as Array<{
				name: string;
			}>
		).map((col) => col.name);
		expect(txColumns).not.toContain("flag_color");

		// Budget b1 got all 6 tags in canonical order
		expect(
			sqlite
				.query(
					"SELECT name, color, is_archived, sort_order FROM tag WHERE budget_id = 'b1' ORDER BY sort_order",
				)
				.all(),
		).toEqual([
			{ name: "Red", color: "red", is_archived: 0, sort_order: 0 },
			{ name: "Orange", color: "orange", is_archived: 0, sort_order: 1 },
			{ name: "Yellow", color: "yellow", is_archived: 0, sort_order: 2 },
			{ name: "Green", color: "green", is_archived: 0, sort_order: 3 },
			{ name: "Blue", color: "blue", is_archived: 0, sort_order: 4 },
			{ name: "Purple", color: "purple", is_archived: 0, sort_order: 5 },
		]);

		// Budget b2 got only Red and Blue; b3 got zero tags
		expect(
			sqlite
				.query(
					"SELECT name, color, sort_order FROM tag WHERE budget_id = 'b2' ORDER BY sort_order",
				)
				.all(),
		).toEqual([
			{ name: "Red", color: "red", sort_order: 0 },
			{ name: "Blue", color: "blue", sort_order: 1 },
		]);
		expect(
			sqlite.query("SELECT id FROM tag WHERE budget_id = 'b3'").all(),
		).toEqual([]);

		// Every flagged transaction is linked to its own budget's matching tag
		expect(
			sqlite
				.query(`
					SELECT tt.transaction_id, a.budget_id AS tx_budget_id, tg.budget_id AS tag_budget_id, tg.name, tg.color
					FROM transaction_tag tt
					JOIN "transaction" t ON t.id = tt.transaction_id
					JOIN financial_account a ON a.id = t.account_id
					JOIN tag tg ON tg.id = tt.tag_id
					ORDER BY tt.transaction_id
				`)
				.all(),
		).toEqual([
			{
				transaction_id: "t1",
				tx_budget_id: "b1",
				tag_budget_id: "b1",
				name: "Red",
				color: "red",
			},
			{
				transaction_id: "t_b1_blue",
				tx_budget_id: "b1",
				tag_budget_id: "b1",
				name: "Blue",
				color: "blue",
			},
			{
				transaction_id: "t_b1_green",
				tx_budget_id: "b1",
				tag_budget_id: "b1",
				name: "Green",
				color: "green",
			},
			{
				transaction_id: "t_b1_orange",
				tx_budget_id: "b1",
				tag_budget_id: "b1",
				name: "Orange",
				color: "orange",
			},
			{
				transaction_id: "t_b1_purple",
				tx_budget_id: "b1",
				tag_budget_id: "b1",
				name: "Purple",
				color: "purple",
			},
			{
				transaction_id: "t_b1_red_2",
				tx_budget_id: "b1",
				tag_budget_id: "b1",
				name: "Red",
				color: "red",
			},
			{
				transaction_id: "t_b1_yellow",
				tx_budget_id: "b1",
				tag_budget_id: "b1",
				name: "Yellow",
				color: "yellow",
			},
			{
				transaction_id: "t_b2_blue",
				tx_budget_id: "b2",
				tag_budget_id: "b2",
				name: "Blue",
				color: "blue",
			},
			{
				transaction_id: "t_b2_red",
				tx_budget_id: "b2",
				tag_budget_id: "b2",
				name: "Red",
				color: "red",
			},
		]);

		expect(sqlite.query("PRAGMA foreign_key_check").all()).toEqual([]);
	});

	it("reuses existing matching budget tags (case-insensitively) without collision and appends new flag tags after existing sort_order", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		migrateThrough(sqlite, 8);
		seedBudget(sqlite);
		sqlite.run(`
			INSERT INTO tag (id, budget_id, name, color, is_archived, sort_order) VALUES
				('existing_tax', 'b1', 'Tax', 'purple', 0, 0),
				('existing_red', 'b1', 'Red', 'pink', 0, 1),
				('existing_blue', 'b1', 'blue', 'teal', 1, 2);
			UPDATE "transaction" SET flag_color = 'red' WHERE id = 't1';
			INSERT INTO "transaction" (id, account_id, date, amount, flag_color) VALUES
				('t_blue', 'checking', '2026-01-13', -100, 'blue'),
				('t_green', 'checking', '2026-01-14', -200, 'green');
		`);

		migrate(drizzle(sqlite), { migrationsFolder });

		const tags = sqlite
			.query(
				"SELECT id, name, color, is_archived, sort_order FROM tag WHERE budget_id = 'b1' ORDER BY sort_order",
			)
			.all() as Array<{
			id: string;
			name: string;
			color: string;
			is_archived: number;
			sort_order: number;
		}>;
		expect(tags).toEqual([
			{
				id: "existing_tax",
				name: "Tax",
				color: "purple",
				is_archived: 0,
				sort_order: 0,
			},
			{
				id: "existing_red",
				name: "Red",
				color: "pink",
				is_archived: 0,
				sort_order: 1,
			},
			{
				id: "existing_blue",
				name: "blue",
				color: "teal",
				is_archived: 1,
				sort_order: 2,
			},
			{
				id: expect.any(String),
				name: "Green",
				color: "green",
				is_archived: 0,
				sort_order: 3,
			},
		]);

		const greenTagId = tags[3].id;
		expect(
			sqlite
				.query(
					"SELECT transaction_id, tag_id FROM transaction_tag ORDER BY transaction_id",
				)
				.all(),
		).toEqual([
			{ transaction_id: "t1", tag_id: "existing_red" },
			{ transaction_id: "t_blue", tag_id: "existing_blue" },
			{ transaction_id: "t_green", tag_id: greenTagId },
		]);
		expect(sqlite.query("PRAGMA foreign_key_check").all()).toEqual([]);
	});

	it("enforces primary keys and cascading deletes across transaction_tag, transaction_split_tag, and scheduled_transaction_tag", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		migrate(drizzle(sqlite), { migrationsFolder });
		seedBudget(sqlite, true);
		sqlite.run(`
			INSERT INTO tag (id, budget_id, name, color) VALUES
				('tag_a', 'b1', 'Tax', 'purple'),
				('tag_b', 'b1', 'Business', 'teal');
			INSERT INTO transaction_split (id, transaction_id, category_id, amount) VALUES
				('sp1', 't1', 'rent', -500);
			INSERT INTO scheduled_transaction (id, account_id, frequency, next_date, amount) VALUES
				('sched1', 'checking', 'monthly', '2026-02-01', -500);
			INSERT INTO transaction_tag (transaction_id, tag_id) VALUES
				('t1', 'tag_a'),
				('t1', 'tag_b');
			INSERT INTO transaction_split_tag (split_id, tag_id) VALUES
				('sp1', 'tag_a'),
				('sp1', 'tag_b');
			INSERT INTO scheduled_transaction_tag (scheduled_transaction_id, tag_id) VALUES
				('sched1', 'tag_a'),
				('sched1', 'tag_b');
		`);

		// Duplicate PKs fail
		expect(() =>
			sqlite.run(
				"INSERT INTO transaction_tag (transaction_id, tag_id) VALUES ('t1', 'tag_a')",
			),
		).toThrow("UNIQUE constraint failed");
		expect(() =>
			sqlite.run(
				"INSERT INTO transaction_split_tag (split_id, tag_id) VALUES ('sp1', 'tag_a')",
			),
		).toThrow("UNIQUE constraint failed");
		expect(() =>
			sqlite.run(
				"INSERT INTO scheduled_transaction_tag (scheduled_transaction_id, tag_id) VALUES ('sched1', 'tag_a')",
			),
		).toThrow("UNIQUE constraint failed");

		// Deleting a tag cascades across all three join tables
		sqlite.run("DELETE FROM tag WHERE id = 'tag_a'");
		expect(
			sqlite.query("SELECT transaction_id, tag_id FROM transaction_tag").all(),
		).toEqual([{ transaction_id: "t1", tag_id: "tag_b" }]);
		expect(
			sqlite.query("SELECT split_id, tag_id FROM transaction_split_tag").all(),
		).toEqual([{ split_id: "sp1", tag_id: "tag_b" }]);
		expect(
			sqlite
				.query(
					"SELECT scheduled_transaction_id, tag_id FROM scheduled_transaction_tag",
				)
				.all(),
		).toEqual([{ scheduled_transaction_id: "sched1", tag_id: "tag_b" }]);

		// Deleting parent rows cascades off join tables while leaving tag intact
		sqlite.run("DELETE FROM transaction_split WHERE id = 'sp1'");
		sqlite.run("DELETE FROM scheduled_transaction WHERE id = 'sched1'");
		sqlite.run(`DELETE FROM "transaction" WHERE id = 't1'`);

		expect(sqlite.query("SELECT * FROM transaction_tag").all()).toEqual([]);
		expect(sqlite.query("SELECT * FROM transaction_split_tag").all()).toEqual(
			[],
		);
		expect(
			sqlite.query("SELECT * FROM scheduled_transaction_tag").all(),
		).toEqual([]);
		expect(sqlite.query("SELECT id FROM tag").all()).toEqual([{ id: "tag_b" }]);
		expect(sqlite.query("PRAGMA foreign_key_check").all()).toEqual([]);
	});
});

describe("0010 scheduled transaction lifecycle migration", () => {
	it("backfills scheduled_transaction lifecycle defaults and anchor_day and enforces transaction.scheduled_transaction_id on delete set null", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		migrateThrough(sqlite, 9);
		seedBudget(sqlite);
		sqlite.run(`
			INSERT INTO scheduled_transaction (id, account_id, frequency, next_date, amount, memo) VALUES
				('sched_jan31', 'checking', 'monthly', '2026-01-31', -1500, 'Rent'),
				('sched_feb05', 'checking', 'weekly', '2026-02-05', -250, 'Coffee');
		`);

		migrate(drizzle(sqlite), { migrationsFolder });
		// Idempotent re-run
		migrate(drizzle(sqlite), { migrationsFolder });

		expect(
			sqlite
				.query(
					"SELECT id, anchor_day, auto_post, status FROM scheduled_transaction ORDER BY id",
				)
				.all(),
		).toEqual([
			{
				id: "sched_feb05",
				anchor_day: 5,
				auto_post: 1,
				status: "active",
			},
			{
				id: "sched_jan31",
				anchor_day: 31,
				auto_post: 1,
				status: "active",
			},
		]);

		// Existing transactions default scheduled_transaction_id to NULL
		expect(
			sqlite
				.query(
					`SELECT id, scheduled_transaction_id FROM "transaction" WHERE id = 't1'`,
				)
				.get(),
		).toEqual({ id: "t1", scheduled_transaction_id: null });

		// Valid FK link works, invalid FK link fails
		sqlite.run(
			`UPDATE "transaction" SET scheduled_transaction_id = 'sched_jan31' WHERE id = 't1'`,
		);
		expect(() =>
			sqlite.run(
				`UPDATE "transaction" SET scheduled_transaction_id = 'missing_sched' WHERE id = 't1'`,
			),
		).toThrow("FOREIGN KEY constraint failed");

		// NOT NULL constraints on auto_post and status
		expect(() =>
			sqlite.run(
				`UPDATE scheduled_transaction SET auto_post = NULL WHERE id = 'sched_jan31'`,
			),
		).toThrow("NOT NULL constraint failed: scheduled_transaction.auto_post");
		expect(() =>
			sqlite.run(
				`UPDATE scheduled_transaction SET status = NULL WHERE id = 'sched_jan31'`,
			),
		).toThrow("NOT NULL constraint failed: scheduled_transaction.status");

		// Deleting the schedule sets transaction.scheduled_transaction_id to NULL without deleting the transaction
		sqlite.run("DELETE FROM scheduled_transaction WHERE id = 'sched_jan31'");
		expect(
			sqlite
				.query(
					`SELECT id, amount, scheduled_transaction_id FROM "transaction" WHERE id = 't1'`,
				)
				.get(),
		).toEqual({
			id: "t1",
			amount: -500,
			scheduled_transaction_id: null,
		});
		expect(sqlite.query("PRAGMA foreign_key_check").all()).toEqual([]);
	});
});

describe("unified Target migration", () => {
	it("preserves v0.2.0 Target payloads and funding rules through public reads", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		migrateThrough(sqlite, 1);
		seedBudget(sqlite);
		sqlite.run(`
			INSERT INTO category (id, group_id, name) VALUES
				('refill', 'g1', 'Refill'), ('balance', 'g1', 'Balance'),
				('dated', 'g1', 'Dated'), ('debt', 'g1', 'Debt');
			UPDATE target SET amount = 900 WHERE category_id = 'rent';
			INSERT INTO target (id, category_id, type, amount, target_date, monthly_contribution) VALUES
				('t-refill', 'refill', 'refill_up_to', 900, NULL, NULL),
				('t-balance', 'balance', 'balance', 900, NULL, NULL),
				('t-dated', 'dated', 'balance_by_date', 1200, '2026-03-15', 100),
				('t-debt', 'debt', 'debt_payoff', 6000, NULL, 700);
			INSERT INTO monthly_budget (id, category_id, month, assigned) VALUES
				('mb-refill', 'refill', '2026-01', 600), ('mb-balance', 'balance', '2026-01', 600),
				('mb-dated', 'dated', '2026-01', 100), ('mb-debt', 'debt', '2026-01', 100);
			INSERT INTO "transaction" (id, account_id, date, amount, category_id) VALUES
				('spend-refill', 'checking', '2026-01-12', -500, 'refill'),
				('spend-balance', 'checking', '2026-01-12', -500, 'balance');
		`);
		const db = drizzle(sqlite, { schema });
		migrate(db, { migrationsFolder });

		const targets = new TargetService(db).list("b1");
		expect(targets).toHaveLength(5);
		expect(targets).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					id: "goal1",
					type: "monthly_funding",
					cadence: "monthly",
					rolloverBehavior: "set_aside",
					amount: 900,
				}),
				expect.objectContaining({
					id: "t-refill",
					type: "refill_up_to",
					cadence: "monthly",
					rolloverBehavior: "refill_up_to",
					amount: 900,
				}),
				expect.objectContaining({
					id: "t-balance",
					type: "balance",
					cadence: "monthly",
					rolloverBehavior: "have_balance",
					amount: 900,
				}),
				expect.objectContaining({
					id: "t-dated",
					type: "balance_by_date",
					cadence: "custom",
					rolloverBehavior: "have_balance",
					amount: 1200,
					targetDate: "2026-03-15",
					startMonth: null,
					nextResetDate: null,
					monthlyContribution: 100,
				}),
				expect.objectContaining({
					id: "t-debt",
					type: "debt_payoff",
					cadence: "custom",
					rolloverBehavior: "set_aside",
					amount: 6000,
					targetDate: null,
					monthlyContribution: 700,
				}),
			]),
		);
		const rows = new BudgetGridService(db)
			.getGridData("b1", "2026-01")
			.groups.flatMap((group) => group.categories);
		expect(
			Object.fromEntries(rows.map((row) => [row.id, row.plan.needed])),
		).toEqual({
			rent: 300,
			refill: 300,
			balance: 800,
			dated: 300,
			debt: 600,
		});
		expect(rows.map(({ plan }) => plan.targetSnoozed)).toEqual([
			false,
			false,
			false,
			false,
			false,
		]);
	});
});

describe("Target Snooze migration", () => {
	it("keeps existing Targets active and allows a migrated Target to be snoozed", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		// Migrate up to unified Targets, then seed the pre-snooze data.
		const unifiedTargets = journal.entries.find(({ tag }) =>
			tag.endsWith("_unified_targets"),
		);
		if (!unifiedTargets) throw new Error("Missing unified Targets migration");
		migrateThrough(sqlite, unifiedTargets.idx);
		seedBudget(sqlite, true);
		const db = drizzle(sqlite, { schema });
		migrate(db, { migrationsFolder });

		const targetService = new TargetService(db);
		const grid = new BudgetGridService(db);
		const plan = (month: string) =>
			grid.getGridData("b1", month).groups[0].categories[0].plan;
		expect(plan("2026-02")).toMatchObject({
			targetSnoozed: false,
			needed: 600,
		});
		targetService.setSnoozed("b1", "rent", "2026-02", true, "owner");
		expect(plan("2026-02")).toMatchObject({
			targetSnoozed: true,
			needed: 0,
			targetProgress: { baseline: 600 },
		});
		expect(targetService.list("b1")).toMatchObject([
			{ id: "goal1", amount: 600 },
		]);
	});
});

describe("Reference Monthly Income migration", () => {
	it("leaves existing Budgets without a benchmark", ({ onTestFinished }) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		const unifiedTargets = journal.entries.find(({ tag }) =>
			tag.endsWith("_unified_targets"),
		);
		if (!unifiedTargets) throw new Error("Missing unified Targets migration");
		migrateThrough(sqlite, unifiedTargets.idx);
		seedBudget(sqlite, true);
		sqlite.run(
			"INSERT INTO budget (id, name, mode, created_by) VALUES ('forecast', 'Forecast', 'forecast', 'u1')",
		);
		const db = drizzle(sqlite, { schema });
		migrate(db, { migrationsFolder });

		const budgets = new BudgetService(db);
		expect(budgets.getById("b1")).toMatchObject({
			name: "Test Budget",
			referenceMonthlyIncome: null,
		});
		expect(budgets.getById("forecast")).toMatchObject({
			name: "Forecast",
			referenceMonthlyIncome: null,
		});
	});
});

describe("Payee auto-category mode migration", () => {
	it("puts every existing Payee in auto_learn and keeps its learned category", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		const autoCategoryMode = journal.entries.find(({ tag }) =>
			tag.endsWith("_payee_auto_category_mode"),
		);
		if (!autoCategoryMode)
			throw new Error("Missing Payee auto-category mode migration");
		migrateThrough(sqlite, autoCategoryMode.idx - 1);
		seedBudget(sqlite, true);
		sqlite.run(`
			INSERT INTO payee (id, budget_id, name, auto_category_id) VALUES
				('landlord', 'b1', 'Landlord', 'rent'), ('corner', 'b1', 'Corner Shop', NULL);
		`);
		const db = drizzle(sqlite, { schema });
		migrate(db, { migrationsFolder });

		expect(new PayeeService(db).list("b1")).toMatchObject([
			{ id: "corner", autoCategoryId: null, autoCategoryMode: "auto_learn" },
			{
				id: "landlord",
				autoCategoryId: "rent",
				autoCategoryMode: "auto_learn",
			},
		]);
	});
});

describe("Payee is_hidden migration", () => {
	it("keeps every existing Payee visible in autocomplete", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		const isHidden = journal.entries.find(({ tag }) =>
			tag.endsWith("_payee_is_hidden"),
		);
		if (!isHidden) throw new Error("Missing Payee is_hidden migration");
		migrateThrough(sqlite, isHidden.idx - 1);
		seedBudget(sqlite, true);
		sqlite.run(`
			INSERT INTO payee (id, budget_id, name, auto_category_id) VALUES
				('landlord', 'b1', 'Landlord', 'rent'), ('corner', 'b1', 'Corner Shop', NULL);
		`);
		const db = drizzle(sqlite, { schema });
		migrate(db, { migrationsFolder });

		expect(new PayeeService(db).list("b1")).toMatchObject([
			{ id: "corner", name: "Corner Shop", isHidden: false },
			{ id: "landlord", name: "Landlord", isHidden: false },
		]);
	});
});

describe("Flex Layout migration", () => {
	it("puts existing Forecast Mode budgets in Flex Layout with Flex-bucket Categories and never seeds their Flex Budget", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		const flexLayout = journal.entries.find(({ tag }) =>
			tag.endsWith("_flex_layout"),
		);
		if (!flexLayout) throw new Error("Missing Flex Layout migration");
		migrateThrough(sqlite, flexLayout.idx - 1);
		sqlite.run(`
			INSERT INTO user (id, name, email) VALUES ('u1', 'Test User', 'migration@example.test');
			INSERT INTO budget (id, name, mode, created_by) VALUES ('bf', 'Forecast', 'forecast', 'u1');
			INSERT INTO category_group (id, budget_id, name, kind) VALUES ('g1', 'bf', 'Living', 'expense');
			INSERT INTO category (id, group_id, name) VALUES ('dining', 'g1', 'Dining');
			INSERT INTO forecast_plan_entry (id, budget_id, target_kind, target_key, category_id, entry_kind, month, amount)
				VALUES ('p1', 'bf', 'category', 'category:dining', 'dining', 'from', '2026-01', 30000);
		`);
		const db = drizzle(sqlite, { schema });
		migrate(db, { migrationsFolder });
		const settings = new ForecastSettingsService(db);
		const now = new Date("2026-02-15T12:00:00Z");

		expect(
			new ForecastPlanningService(db).getMonth("bf", "2026-02"),
		).toMatchObject({
			layout: "flex",
			rows: [{ name: "Flex Budget", planned: 0, flexBucket: "flex" }],
		});
		settings.setLayout("bf", { layout: "category" }, "owner", now);
		expect(settings.setLayout("bf", { layout: "flex" }, "owner", now)).toEqual({
			layout: "flex",
			seededFlexBudget: null,
		});
	});
});

describe("Group-Level Budgeting migration", () => {
	it("keeps existing Category Groups By Category with their Categories' Planned amounts", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		const groupScope = journal.entries.find(({ tag }) =>
			tag.endsWith("_group_budgeting_scope"),
		);
		if (!groupScope) throw new Error("Missing Group-Level Budgeting migration");
		migrateThrough(sqlite, groupScope.idx - 1);
		sqlite.run(`
			INSERT INTO user (id, name, email) VALUES ('u1', 'Test User', 'migration@example.test');
			INSERT INTO budget (id, name, mode, forecast_layout, created_by) VALUES ('bf', 'Forecast', 'forecast', 'category', 'u1');
			INSERT INTO category_group (id, budget_id, name, kind) VALUES ('kids', 'bf', 'Kids', 'expense');
			INSERT INTO category (id, group_id, name, flex_bucket) VALUES ('school', 'kids', 'School', 'fixed');
			INSERT INTO forecast_plan_entry (id, budget_id, target_kind, target_key, category_id, entry_kind, month, amount)
				VALUES ('p1', 'bf', 'category', 'category:school', 'school', 'from', '2026-01', 10000);
		`);
		const db = drizzle(sqlite, { schema });
		migrate(db, { migrationsFolder });

		expect(
			new ForecastPlanningService(db).getMonth("bf", "2026-02").rows,
		).toEqual([
			expect.objectContaining({
				target: { kind: "category", categoryId: "school" },
				flexBucket: "fixed",
				planned: 10000,
			}),
		]);
	});
});

describe("account closure date migration", () => {
	it("dates closed accounts by their last activity, else their last update, and leaves open ones empty", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		const closedDate = journal.entries.find(({ tag }) =>
			tag.endsWith("_account_closed_date"),
		);
		if (!closedDate) throw new Error("Missing account closure date migration");
		migrateThrough(sqlite, closedDate.idx - 1);
		const updatedAt = Date.parse("2026-05-09T12:00:00Z");
		sqlite.run(`
			INSERT INTO user (id, name, email) VALUES ('u1', 'Test User', 'migration@example.test');
			INSERT INTO budget (id, name, created_by) VALUES ('b1', 'Test Budget', 'u1');
			INSERT INTO financial_account (id, budget_id, name, type, closed, updated_at) VALUES
				('entries', 'b1', 'Entries', 'checking', 1, ${updatedAt}),
				('snapshots', 'b1', 'Snapshots', 'savings', 1, ${updatedAt}),
				('entry-last', 'b1', 'Entry last', 'savings', 1, ${updatedAt}),
				('snapshot-last', 'b1', 'Snapshot last', 'savings', 1, ${updatedAt}),
				('neither', 'b1', 'Neither', 'cash', 1, ${updatedAt}),
				('open', 'b1', 'Open', 'checking', 0, ${updatedAt});
			INSERT INTO "transaction" (id, account_id, date, amount) VALUES
				('t1', 'entries', '2026-01-12', 500),
				('t2', 'entries', '2026-02-20', -500),
				('t3', 'entry-last', '2026-04-02', 100),
				('t4', 'snapshot-last', '2026-01-02', 100),
				('t5', 'open', '2026-03-02', 100);
			INSERT INTO account_balance_snapshot (id, account_id, date, balance) VALUES
				('s1', 'snapshots', '2026-01-31', 100),
				('s2', 'snapshots', '2026-03-31', 0),
				('s3', 'entry-last', '2026-03-31', 0),
				('s4', 'snapshot-last', '2026-04-30', 0),
				('s5', 'open', '2026-04-30', 0);
		`);
		migrate(drizzle(sqlite), { migrationsFolder });

		expect(
			sqlite
				.query("SELECT id, closed_date FROM financial_account ORDER BY id")
				.values(),
		).toEqual([
			["entries", "2026-02-20"],
			["entry-last", "2026-04-02"],
			["neither", "2026-05-09"],
			["open", null],
			["snapshot-last", "2026-04-30"],
			["snapshots", "2026-03-31"],
		]);
	});
});

describe("loan auto-interest migration", () => {
	it("starts existing loans after the day of the upgrade, off for linked ones", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		const autoInterest = journal.entries.find(({ tag }) =>
			tag.endsWith("_loan_auto_interest"),
		);
		if (!autoInterest) throw new Error("Missing loan auto-interest migration");
		migrateThrough(sqlite, autoInterest.idx - 1);
		sqlite.run(`
			INSERT INTO user (id, name, email) VALUES ('u1', 'Test User', 'migration@example.test');
			INSERT INTO budget (id, name, created_by) VALUES ('b1', 'Test Budget', 'u1');
			INSERT INTO financial_account (id, budget_id, name, type, on_budget) VALUES
				('linked', 'b1', 'Linked', 'loan_auto', 0), ('manual', 'b1', 'Manual', 'loan_auto', 0);
			INSERT INTO loan_account_profile (account_id, apr_basis_points, payment_due_day, updated_at) VALUES
				('linked', 600, 1, 0), ('manual', 600, 1, 0);
			INSERT INTO "transaction" (id, account_id, date, amount) VALUES
				('t1', 'linked', '2020-01-01', -1200000), ('t2', 'manual', '2020-01-01', -1200000);
			INSERT INTO bank_connection (id, budget_id, provider, display_name, encrypted_credentials)
				VALUES ('c1', 'b1', 'simplefin', 'Bank', 'sealed');
			INSERT INTO bank_account_link (id, bank_connection_id, account_id, external_account_id, sync_start_date)
				VALUES ('l1', 'c1', 'linked', 'LOAN', '2020-01-01');
		`);
		const db = drizzle(sqlite, { schema });
		migrate(db, { migrationsFolder });
		const accounts = new AccountService(db);
		const states = () =>
			accounts
				.list("b1")
				.map(({ id, autoInterestEnabled, workingBalance }) => [
					id,
					autoInterestEnabled,
					workingBalance,
				]);

		expect(states()).toEqual([
			["linked", false, -1_200_000],
			["manual", true, -1_200_000],
		]);

		// The first catch-up comes on the due date after the upgrade.
		const upgraded = new Date();
		catchUpDuePostings(
			db,
			"b1",
			new Date(
				Date.UTC(upgraded.getUTCFullYear(), upgraded.getUTCMonth() + 1, 1, 12),
			),
		);
		expect(states()).toEqual([
			["linked", false, -1_200_000],
			["manual", true, -1_206_000],
		]);
	});
});

describe("schedule link on primary rows migration", () => {
	it("keeps each posting's Scheduled Transaction on its primary row and clears it from the transfer counterparts", ({
		onTestFinished,
	}) => {
		const sqlite = new Database(":memory:");
		onTestFinished(() => sqlite.close());
		sqlite.run("PRAGMA foreign_keys = ON");
		const primaryOnly = journal.entries.find(({ tag }) =>
			tag.endsWith("_schedule_link_primary_only"),
		);
		if (!primaryOnly) throw new Error("Missing schedule link migration");
		migrateThrough(sqlite, primaryOnly.idx - 1);
		// Budget "here" posted its rows itself, so each primary was inserted
		// first. Budget "restored" got its rows from a backup, older than the
		// budget and in id order.
		sqlite.run(`
			INSERT INTO user (id, name, email) VALUES ('u1', 'Test User', 'migration@example.test');
			INSERT INTO budget (id, name, created_by, created_at) VALUES
				('here', 'Here', 'u1', 1000), ('restored', 'Restored', 'u1', 5000);
			INSERT INTO financial_account (id, budget_id, name, type) VALUES
				('checking', 'here', 'Checking', 'checking'), ('savings', 'here', 'Savings', 'savings'),
				('r-checking', 'restored', 'Checking', 'checking'), ('r-savings', 'restored', 'Savings', 'savings');
			INSERT INTO scheduled_transaction (id, account_id, transfer_account_id, frequency, next_date, amount) VALUES
				('plain', 'checking', 'savings', 'monthly', '2026-04-01', -100),
				('swapped', 'savings', 'checking', 'monthly', '2026-04-01', -100),
				('rewritten', 'savings', 'checking', 'monthly', '2026-04-01', 100),
				('split', 'savings', NULL, 'monthly', '2026-04-01', -100),
				('bill', 'savings', NULL, 'monthly', '2026-04-01', -100),
				('reversed', 'checking', 'savings', 'monthly', '2026-04-01', -100),
				('r-swapped', 'r-savings', 'r-checking', 'monthly', '2026-04-01', -100),
				('r-zero', 'r-checking', 'r-savings', 'monthly', '2026-04-01', 0);
			INSERT INTO "transaction" (id, account_id, date, amount, scheduled_transaction_id, transfer_transaction_id, created_at) VALUES
				('z-plain-primary', 'checking', '2026-03-01', -100, 'plain', 'a-plain-other', 2000),
				('a-plain-other', 'savings', '2026-03-01', 100, 'plain', 'z-plain-primary', 2000),
				('z-swapped-primary', 'checking', '2026-03-01', -100, 'swapped', 'a-swapped-other', 2000),
				('a-swapped-other', 'savings', '2026-03-01', 100, 'swapped', 'z-swapped-primary', 2000),
				('z-rewritten-primary', 'checking', '2026-03-01', -100, 'rewritten', 'a-rewritten-other', 2000),
				('a-rewritten-other', 'savings', '2026-03-01', 100, 'rewritten', 'z-rewritten-primary', 2000),
				('z-split-primary', 'checking', '2026-03-01', -100, 'split', NULL, 2000),
				('a-split-other', 'savings', '2026-03-01', 60, 'split', 'z-split-primary', 2000),
				('bill-primary', 'checking', '2026-03-01', -100, 'bill', NULL, 2000),
				('converted-primary', 'checking', '2026-02-01', -100, 'bill', 'converted-other', 2000),
				('converted-other', 'savings', '2026-02-01', 100, NULL, 'converted-primary', 2000),
				('reversed-primary', 'savings', '2026-03-01', 100, 'reversed', NULL, 2000),
				('unpaired-primary', 'checking', '2026-01-01', -100, 'plain', NULL, 2000),
				('a-r-swapped-other', 'r-savings', '2026-03-01', 100, 'r-swapped', 'z-r-swapped-primary', 2000),
				('z-r-swapped-primary', 'r-checking', '2026-03-01', -100, 'r-swapped', 'a-r-swapped-other', 2000),
				('a-r-zero-other', 'r-savings', '2026-03-01', 0, 'r-zero', 'z-r-zero-primary', 2000),
				('z-r-zero-primary', 'r-checking', '2026-03-01', 0, 'r-zero', 'a-r-zero-other', 2000);
			INSERT INTO transaction_split (id, transaction_id, transfer_transaction_id, amount) VALUES
				('line-1', 'z-split-primary', 'a-split-other', -60), ('line-2', 'z-split-primary', NULL, -40);
			-- "reversed" posted twice as a plain Savings inflow, once with a Payee,
			-- before it became the matching transfer from Checking.
			INSERT INTO payee (id, budget_id, name) VALUES ('employer', 'here', 'Employer');
			INSERT INTO "transaction" (id, account_id, date, amount, payee_id, scheduled_transaction_id, created_at)
				VALUES ('reversed-payee-primary', 'savings', '2026-02-01', 100, 'employer', 'reversed', 2000);
		`);
		migrate(drizzle(sqlite), { migrationsFolder });

		expect(
			sqlite
				.query(
					`SELECT id, scheduled_transaction_id FROM "transaction" WHERE scheduled_transaction_id IS NOT NULL ORDER BY id`,
				)
				.values(),
		).toEqual([
			["bill-primary", "bill"],
			["converted-primary", "bill"],
			["reversed-payee-primary", "reversed"],
			["reversed-primary", "reversed"],
			["unpaired-primary", "plain"],
			["z-plain-primary", "plain"],
			["z-r-swapped-primary", "r-swapped"],
			["z-r-zero-primary", "r-zero"],
			["z-rewritten-primary", "rewritten"],
			["z-split-primary", "split"],
			["z-swapped-primary", "swapped"],
		]);
	});
});
