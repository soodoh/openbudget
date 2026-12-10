import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";

type SnapshotForeignKey = {
	tableTo: string;
	columnsFrom: string[];
	columnsTo: string[];
	onDelete?: string;
	onUpdate?: string;
};

type Snapshot = {
	tables: Record<string, { foreignKeys: Record<string, SnapshotForeignKey> }>;
};

type Journal = { entries: { idx: number; tag: string }[] };

type ForeignKey = {
	table: string;
	columnsFrom: string[];
	tableTo: string;
	columnsTo: string[];
	onDelete: string;
	onUpdate: string;
};

type ForeignKeyListRow = {
	id: number;
	seq: number;
	table: string;
	from: string;
	to: string | null;
	on_update: string;
	on_delete: string;
};

const ACTION_FIELDS = [
	["onDelete", "ON DELETE"],
	["onUpdate", "ON UPDATE"],
] as const;

function normalizeAction(action: string | undefined) {
	return (action ?? "no action").toLowerCase();
}

function keyOf(fk: ForeignKey) {
	return `${fk.table}(${fk.columnsFrom.join(",")}) -> ${fk.tableTo}(${fk.columnsTo.join(",")})`;
}

function describe(fk: ForeignKey) {
	return `${fk.table}.${fk.columnsFrom.join(",")} -> ${fk.tableTo}.${fk.columnsTo.join(",")}`;
}

function snapshotForeignKeys(snapshot: Snapshot): ForeignKey[] {
	return Object.entries(snapshot.tables).flatMap(([table, { foreignKeys }]) =>
		Object.values(foreignKeys).map((fk) => ({
			table,
			columnsFrom: fk.columnsFrom,
			tableTo: fk.tableTo,
			columnsTo: fk.columnsTo,
			onDelete: normalizeAction(fk.onDelete),
			onUpdate: normalizeAction(fk.onUpdate),
		})),
	);
}

function databaseForeignKeys(sqlite: Database, tables: string[]): ForeignKey[] {
	return tables.flatMap((table) => {
		const rows = sqlite
			.query<ForeignKeyListRow, []>(
				`SELECT * FROM pragma_foreign_key_list('${table.replaceAll("'", "''")}') ORDER BY id, seq`,
			)
			.all();
		const byId = new Map<number, ForeignKeyListRow[]>();
		for (const row of rows) {
			byId.set(row.id, [...(byId.get(row.id) ?? []), row]);
		}
		return [...byId.values()].map((group) => ({
			table,
			columnsFrom: group.map((row) => row.from),
			tableTo: group[0].table,
			columnsTo: group.map((row) => row.to ?? ""),
			onDelete: normalizeAction(group[0].on_delete),
			onUpdate: normalizeAction(group[0].on_update),
		}));
	});
}

function findAddingMigration(
	migrationsFolder: string,
	journal: Journal,
	fk: ForeignKey,
) {
	const adds = fk.columnsFrom.map(
		(column) =>
			new RegExp(
				`ALTER TABLE\\s+[\`"]?${fk.table}[\`"]?\\s+ADD\\s+[\`"]?${column}[\`"]?\\s`,
				"i",
			),
	);
	return [...journal.entries].reverse().find((entry) => {
		const sql = readFileSync(
			join(migrationsFolder, `${entry.tag}.sql`),
			"utf8",
		);
		return adds.some((pattern) => pattern.test(sql));
	})?.tag;
}

/**
 * Applies every migration in `migrationsFolder` to an in-memory database and
 * compares the foreign keys it ends up with against the latest snapshot.
 * drizzle-kit records `onDelete`/`onUpdate` in the snapshot but drops them from
 * `ALTER TABLE ... ADD ... REFERENCES`, and only the SQL reaches real databases.
 * Returns one message per mismatch; empty when they agree.
 */
export function findForeignKeyMismatches(migrationsFolder: string): string[] {
	const journal: Journal = JSON.parse(
		readFileSync(join(migrationsFolder, "meta", "_journal.json"), "utf8"),
	);
	const latest = journal.entries.at(-1);
	if (!latest) {
		throw new Error(`No migration entries found in ${migrationsFolder}.`);
	}
	const snapshot: Snapshot = JSON.parse(
		readFileSync(
			join(
				migrationsFolder,
				"meta",
				`${String(latest.idx).padStart(4, "0")}_snapshot.json`,
			),
			"utf8",
		),
	);

	const sqlite = new Database(":memory:");
	try {
		migrate(drizzle(sqlite), { migrationsFolder });
		const expected = snapshotForeignKeys(snapshot);
		const actual = new Map(
			databaseForeignKeys(sqlite, Object.keys(snapshot.tables)).map((fk) => [
				keyOf(fk),
				fk,
			]),
		);
		const expectedKeys = new Set(expected.map(keyOf));

		const hint = (fk: ForeignKey, action: string, clause: string) => {
			const migration = findAddingMigration(migrationsFolder, journal, fk);
			const where = migration
				? `${migration}.sql`
				: `the migration that adds ${fk.table}.${fk.columnsFrom.join(",")}`;
			return `Fix: add \`${clause} ${action}\` to the \`ADD\` statement in ${where}. drizzle-kit drops it for added columns.`;
		};

		const messages: string[] = [];
		for (const fk of expected) {
			const found = actual.get(keyOf(fk));
			if (!found) {
				messages.push(
					`Foreign key ${describe(fk)} is in the snapshot but missing from the migrated database. ${hint(fk, fk.onDelete, "ON DELETE")}`,
				);
				continue;
			}
			for (const [field, clause] of ACTION_FIELDS) {
				if (found[field] !== fk[field]) {
					messages.push(
						`Foreign key ${describe(fk)}: ${field} expected ${fk[field]}, actual ${found[field]}. ${hint(fk, fk[field], clause)}`,
					);
				}
			}
		}
		for (const [key, fk] of actual) {
			if (!expectedKeys.has(key)) {
				messages.push(
					`Foreign key ${describe(fk)} exists in the migrated database but not in the snapshot.`,
				);
			}
		}
		return messages;
	} finally {
		sqlite.close();
	}
}
