import { Database } from "bun:sqlite";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as schema from "../db/schema";

export function createTestDb(): BunSQLiteDatabase<typeof schema> & {
	$client: Database;
} {
	const sqlite = new Database(":memory:");
	const sqliteTyped = sqlite as unknown as { exec(sql: string): void };
	sqliteTyped.exec("PRAGMA foreign_keys = ON;");
	const db = drizzle(sqlite, { schema });
	migrate(db, { migrationsFolder: "./drizzle" });
	return db;
}

/** Every app table's row count, to assert that an operation wrote nothing. */
export function rowCounts(db: {
	$client: { query(sql: string): { all(): unknown[] } };
}): Record<string, number> {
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
