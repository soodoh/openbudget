import {
	cpSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findForeignKeyMismatches } from "../../../scripts/check-foreign-key-actions";

const migrationsFolder = fileURLToPath(
	new URL("../../../drizzle", import.meta.url),
);

function copyMigrations(
	onTestFinished: (cleanup: () => void) => void,
	editMigration?: { file: string; from: string; to: string },
) {
	const folder = mkdtempSync(join(tmpdir(), "openbudget-fk-actions-"));
	onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
	cpSync(migrationsFolder, folder, { recursive: true });
	if (editMigration) {
		const path = join(folder, editMigration.file);
		const sql = readFileSync(path, "utf8");
		expect(sql).toContain(editMigration.from);
		writeFileSync(path, sql.replace(editMigration.from, editMigration.to));
	}
	return folder;
}

describe("findForeignKeyMismatches", () => {
	it("reports nothing for the committed migrations", () => {
		expect(findForeignKeyMismatches(migrationsFolder)).toEqual([]);
	});

	it("names the table, column, expected and actual action when an ON DELETE clause is lost from an ADD statement", ({
		onTestFinished,
	}) => {
		const folder = copyMigrations(onTestFinished, {
			file: "0035_bank_account_link.sql",
			from: "REFERENCES `bank_connection`(`id`) ON DELETE set null;",
			to: "REFERENCES `bank_connection`(`id`);",
		});

		const mismatches = findForeignKeyMismatches(folder);

		expect(mismatches).toHaveLength(1);
		const [message] = mismatches;
		expect(message).toContain("transaction.bank_connection_id");
		expect(message).toContain("bank_connection.id");
		expect(message).toContain("onDelete expected set null, actual no action");
		expect(message).toContain(
			"add `ON DELETE set null` to the `ADD` statement in 0035_bank_account_link.sql. drizzle-kit drops it for added columns.",
		);
	});

	it("reports a wrong action as well as a lost one", ({ onTestFinished }) => {
		const folder = copyMigrations(onTestFinished, {
			file: "0035_bank_account_link.sql",
			from: "ON DELETE set null;",
			to: "ON DELETE cascade;",
		});

		const mismatches = findForeignKeyMismatches(folder);

		expect(mismatches).toHaveLength(1);
		expect(mismatches[0]).toContain(
			"onDelete expected set null, actual cascade",
		);
	});

	it("reports a foreign key that the database has but the snapshot lacks", ({
		onTestFinished,
	}) => {
		const folder = copyMigrations(onTestFinished, {
			file: "0035_bank_account_link.sql",
			from: "ADD `external_transaction_id` text;",
			to: "ADD `external_transaction_id` text REFERENCES `bank_connection`(`id`);",
		});

		const mismatches = findForeignKeyMismatches(folder);

		expect(mismatches).toHaveLength(1);
		expect(mismatches[0]).toContain(
			"transaction.external_transaction_id -> bank_connection.id",
		);
		expect(mismatches[0]).toContain("not in the snapshot");
	});

	it("reports a foreign key that the snapshot has but the database lacks", ({
		onTestFinished,
	}) => {
		const folder = copyMigrations(onTestFinished, {
			file: "0035_bank_account_link.sql",
			from: " REFERENCES `bank_connection`(`id`) ON DELETE set null;",
			to: ";",
		});

		const mismatches = findForeignKeyMismatches(folder);

		expect(mismatches).toHaveLength(1);
		expect(mismatches[0]).toContain("transaction.bank_connection_id");
		expect(mismatches[0]).toContain("missing from the migrated database");
	});
});
