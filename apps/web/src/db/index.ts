import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { getConfig } from "../server/config";
import * as schema from "./schema";

const sqlite = new Database(getConfig().databasePath);
const sqliteTyped = sqlite as unknown as { exec(sql: string): void };
sqliteTyped.exec("PRAGMA busy_timeout = 5000;");
sqliteTyped.exec("PRAGMA journal_mode = WAL;");
sqliteTyped.exec("PRAGMA foreign_keys = ON;");

export const db = drizzle(sqlite, { schema });

// Auto-migrate on startup (idempotent — no-op if already up-to-date)
migrate(db, { migrationsFolder: "./drizzle" });

/**
 * Whether the database answers a query. Importing this module opened it and
 * ran every migration, so a caller that got here has a migrated database.
 */
export function isDatabaseReady(): boolean {
	try {
		sqlite.query("SELECT 1").get();
		return true;
	} catch {
		return false;
	}
}
