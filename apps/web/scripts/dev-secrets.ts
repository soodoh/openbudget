/**
 * Local development defaults: `bun run dev` generates a random Better Auth
 * secret file on first run (gitignored, read-only) and points the server at
 * it, so no secret value ever lives in `.env`. Production never runs this.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const DEV_ORIGIN = "http://localhost:3000";

/** Writes `<dir>/<name>` with a random value unless it exists; returns its path. */
export function ensureSecretFile(dir: string, name: string): string {
	const path = join(dir, name);
	if (!existsSync(path)) {
		mkdirSync(dir, { recursive: true, mode: 0o700 });
		writeFileSync(path, `${randomBytes(48).toString("base64url")}\n`, {
			mode: 0o600,
		});
		chmodSync(path, 0o400);
	}
	return path;
}

/** Fills in the settings dev needs and the developer left unset. */
export function prepareDevEnvironment(
	env: Record<string, string | undefined>,
	appDir: string,
): void {
	if (!env.OPENBUDGET_ORIGIN && !env.BETTER_AUTH_URL) {
		env.OPENBUDGET_ORIGIN = DEV_ORIGIN;
	}
	env.OPENBUDGET_BETTER_AUTH_SECRET_FILE ??= ensureSecretFile(
		join(appDir, ".secrets"),
		"better_auth_secret",
	);
}
