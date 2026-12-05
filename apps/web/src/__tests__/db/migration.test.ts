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

function seedBudget(sqlite: Database) {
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
		INSERT INTO target (id, category_id, type, amount) VALUES ('goal1', 'rent', 'monthly_funding', 600);
	`);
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
		INSERT INTO target (id, category_id, type, amount) VALUES ('goal2', 'utilities', 'balance', 700);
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
		seedBudget(sqlite);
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
		seedBudget(sqlite);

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
		seedBudget(sqlite);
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

describe("0005 transaction tags and flag_color retirement migration", () => {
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
		migrateThrough(sqlite, 4);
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
		seedBudget(sqlite);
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
