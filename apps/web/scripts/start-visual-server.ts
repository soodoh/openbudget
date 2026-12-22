/**
 * Launches the built production OpenBudget server for Playwright E2E visual
 * tests against a disposable data directory and a mode-0400 secret file.
 *
 * Background intervals (scheduled transaction ticks and attachment orphan
 * sweeps) are explicitly disabled (`0`) so captures stay deterministic.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const rawPort = process.env.OPENBUDGET_VISUAL_PORT ?? "3200";
const port = /^\d+$/.test(rawPort) ? Number(rawPort) : Number.NaN;
if (!Number.isInteger(port) || port < 1 || port > 65535) {
	console.error(`Invalid OPENBUDGET_VISUAL_PORT: ${rawPort}`);
	process.exit(1);
}

const origin = `http://127.0.0.1:${port}`;
const directory = mkdtempSync(join(tmpdir(), "openbudget-visual-server-"));
let cleanedUp = false;
function cleanupDir(): void {
	if (cleanedUp) {
		return;
	}
	cleanedUp = true;
	rmSync(directory, { recursive: true, force: true });
}

let server: Bun.Subprocess;
try {
	const secretPath = join(directory, "better_auth_secret");

	writeFileSync(secretPath, `${randomBytes(48).toString("base64url")}\n`, {
		mode: 0o600,
	});
	chmodSync(secretPath, 0o400);

	// Never inherit ambient instance settings or raw secret variables from the caller.
	const INSTANCE_ENV =
		/^(OPENBUDGET_|BETTER_AUTH_|AUTH_SECRET$|DATABASE_URL$|GOOGLE_CLIENT_|GITHUB_CLIENT_|BANK_SYNC_|SYNC_SCHEDULER_|SCHEDULED_TRANSACTION_|S3_SECRET_ACCESS_KEY$|S3_SESSION_TOKEN$|AWS_SESSION_TOKEN$|NITRO_PORT$|NITRO_HOST$)/;
	const inheritedEnv = Object.fromEntries(
		Object.entries(process.env).filter(([name]) => !INSTANCE_ENV.test(name)),
	);

	const appDir = fileURLToPath(new URL("..", import.meta.url));
	server = Bun.spawn(["bun", "scripts/start.ts"], {
		cwd: appDir,
		env: {
			...inheritedEnv,
			NODE_ENV: "production",
			HOST: "127.0.0.1",
			PORT: String(port),
			OPENBUDGET_ORIGIN: origin,
			OPENBUDGET_DATA_DIR: join(directory, "data"),
			OPENBUDGET_BETTER_AUTH_SECRET_FILE: secretPath,
			OPENBUDGET_SYNC_SCHEDULER_ENABLED: "false",
			OPENBUDGET_SCHEDULED_TRANSACTION_TICK_INTERVAL_MS: "0",
			OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_INTERVAL_MS: "0",
		},
		stdout: "inherit",
		stderr: "inherit",
	});
} catch (error) {
	cleanupDir();
	throw error;
}

let shutdownRequested = false;
function requestShutdown(signal: NodeJS.Signals): void {
	if (shutdownRequested) {
		return;
	}
	shutdownRequested = true;
	server.kill(signal);
}

process.on("SIGTERM", () => requestShutdown("SIGTERM"));
process.on("SIGINT", () => requestShutdown("SIGINT"));

const exitCode = await server.exited;
cleanupDir();
process.exit(shutdownRequested ? 0 : exitCode);
