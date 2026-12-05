import {
	generateSQLiteDrizzleJson,
	generateSQLiteMigration,
} from "drizzle-kit/api";
import journal from "../drizzle/meta/_journal.json";
import * as schema from "../src/db/schema";

const latestEntry = journal.entries.at(-1);
if (!latestEntry) {
	console.error(
		"No Drizzle migration entries found in drizzle/meta/_journal.json.",
	);
	process.exit(1);
}

const snapshotPath = new URL(
	`../drizzle/meta/${String(latestEntry.idx).padStart(4, "0")}_snapshot.json`,
	import.meta.url,
);
const latestSnapshot = await Bun.file(snapshotPath).json();
const currentSnapshot = await generateSQLiteDrizzleJson(schema);
const pendingStatements = await generateSQLiteMigration(
	latestSnapshot,
	currentSnapshot,
);

if (pendingStatements.length > 0) {
	console.error(
		`Drizzle schema drift detected against snapshot ${String(latestEntry.idx).padStart(4, "0")} (${latestEntry.tag}):`,
	);
	for (const statement of pendingStatements) {
		console.error(`  ${statement}`);
	}
	console.error(
		"Run `cd apps/web && bunx drizzle-kit generate --name <migration_name>` to generate the missing migration.",
	);
	process.exit(1);
}

console.log(
	`Drizzle schema matches snapshot ${String(latestEntry.idx).padStart(4, "0")} (${latestEntry.tag}).`,
);
