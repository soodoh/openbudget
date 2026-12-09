/**
 * Production entrypoint: validates the configuration fail-closed, then loads
 * the built Nitro server. Any configuration issue prints every problem at once
 * and exits 1 before the server opens the database or listens.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadConfig, STARTUP_ABORTED } from "../src/server/config";

function abort(error: unknown): never {
	const message = error instanceof Error ? error.message : String(error);
	console.error(`${STARTUP_ABORTED}\n${message}`);
	process.exit(1);
}

// Migrations and the default data directory resolve against apps/web.
process.chdir(fileURLToPath(new URL("..", import.meta.url)));

let config: ReturnType<typeof loadConfig>;
try {
	config = loadConfig(process.env);
} catch (error) {
	abort(error);
}

const serverEntry = new URL("../.output/server/index.mjs", import.meta.url);
if (!existsSync(fileURLToPath(serverEntry))) {
	abort(
		new Error(
			`Built server not found at ${fileURLToPath(serverEntry)}. Run \`bun run build\` first.`,
		),
	);
}

console.info(
	`[openbudget] Configuration valid (origin=${config.origin}, data_dir=${config.dataDir}, bank_sync=${config.secrets.getEncryptionKey() ? "on" : "off"}).`,
);

try {
	await import(serverEntry.href);
} catch (error) {
	abort(error);
}
