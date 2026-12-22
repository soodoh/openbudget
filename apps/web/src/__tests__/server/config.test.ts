import { randomBytes } from "node:crypto";
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	type ConfigIssue,
	InstanceConfigError,
	type LoadConfigOptions,
	loadConfig,
} from "@/server/config";

const KEY_A = randomBytes(32).toString("base64");
const KEY_B = randomBytes(32).toString("hex");
const isRoot = process.getuid?.() === 0;

let root: string;
let dataDir: string;
let betterAuthSecret: string;
let betterAuthSecretFile: string;

function secretFile(name: string, content: string, mode = 0o400): string {
	const path = join(root, "secrets", name);
	writeFileSync(path, content, { mode: 0o600 });
	chmodSync(path, mode);
	return path;
}

function baseEnv(): Record<string, string> {
	return {
		OPENBUDGET_ORIGIN: "http://localhost:3000",
		OPENBUDGET_DATA_DIR: dataDir,
		OPENBUDGET_BETTER_AUTH_SECRET_FILE: betterAuthSecretFile,
	};
}

function load(
	env: Record<string, string | undefined>,
	options: LoadConfigOptions = {},
) {
	return loadConfig(env, { cwd: root, legacyDataDir: null, ...options });
}

function issuesOf(
	env: Record<string, string | undefined>,
	options?: LoadConfigOptions,
): ConfigIssue[] {
	try {
		load(env, options);
	} catch (error) {
		if (error instanceof InstanceConfigError) return [...error.issues];
		throw error;
	}
	throw new Error("Expected an InstanceConfigError");
}

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "openbudget-config-"));
	mkdirSync(join(root, "secrets"));
	dataDir = join(root, "data");
	betterAuthSecret = randomBytes(48).toString("base64url");
	betterAuthSecretFile = secretFile(
		"better_auth_secret",
		`${betterAuthSecret}\n`,
	);
});

afterEach(() => {
	chmodSync(join(root, "secrets"), 0o700);
	rmSync(root, { recursive: true, force: true });
});

describe("loadConfig", () => {
	it("loads a minimal configuration with every optional feature off", () => {
		const config = load(baseEnv());

		expect(config).toMatchObject({
			origin: "http://localhost:3000",
			dataDir,
			databasePath: join(dataDir, "sqlite.db"),
			google: null,
			github: null,
			syncSchedulerEnabled: true,
			scheduledTransactionTickIntervalMs: 0,
			warnings: [],
		});
		expect(config.secrets.getBetterAuthSecret()).toBe(betterAuthSecret);
		expect(config.secrets.getEncryptionKey()).toBeNull();
		expect(config.secrets.getBankSyncCronSecret()).toBeNull();
	});

	it("never prints secret values", () => {
		const config = load(baseEnv());

		expect(JSON.stringify(config)).not.toContain(betterAuthSecret);
		expect(inspect(config, { depth: 10 })).not.toContain(betterAuthSecret);
		expect(JSON.stringify(config.secrets)).toBe('"[REDACTED]"');
	});

	it("reports every issue at once in one error", () => {
		expect(() => load({})).toThrow(
			"Invalid OpenBudget configuration:\n- OPENBUDGET_ORIGIN: Required",
		);
		expect(issuesOf({}).map((issue) => issue.variable)).toEqual([
			"OPENBUDGET_ORIGIN",
			"OPENBUDGET_BETTER_AUTH_SECRET_FILE",
		]);
	});

	it.each([
		["BETTER_AUTH_SECRET", "OPENBUDGET_BETTER_AUTH_SECRET_FILE"],
		["OPENBUDGET_BETTER_AUTH_SECRET", "OPENBUDGET_BETTER_AUTH_SECRET_FILE"],
		["GOOGLE_CLIENT_SECRET", "OPENBUDGET_GOOGLE_CLIENT_SECRET_FILE"],
		["GITHUB_CLIENT_SECRET", "OPENBUDGET_GITHUB_CLIENT_SECRET_FILE"],
		["OPENBUDGET_ENCRYPTION_KEY", "OPENBUDGET_ENCRYPTION_KEY_FILE"],
		[
			"OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS",
			"OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS_FILE",
		],
		["BANK_SYNC_CRON_SECRET", "OPENBUDGET_BANK_SYNC_CRON_SECRET_FILE"],
	])("refuses the raw secret %s and points to %s", (rawVar, fileVar) => {
		const value = "raw-secret-value-that-must-never-be-printed";
		let message = "";
		try {
			load({ ...baseEnv(), [rawVar]: value });
		} catch (error) {
			message = error instanceof Error ? error.message : "";
		}

		expect(message).toContain(`- ${rawVar}: Raw secrets`);
		expect(message).toContain(fileVar);
		expect(message).not.toContain(value);
	});

	describe("secret files", () => {
		const variable = "OPENBUDGET_BETTER_AUTH_SECRET_FILE";

		it.each([
			[
				"a relative path",
				() => "secrets/better_auth_secret",
				"must be an absolute path",
			],
			[
				"a missing file",
				() => join(root, "nope"),
				"missing or cannot be accessed",
			],
			["a directory", () => join(root, "secrets"), "regular file"],
			["an empty file", () => secretFile("empty", "\n"), "empty"],
			[
				"a short secret",
				() => secretFile("short", "Sh0rt-s3cret"),
				"minimum 32 characters",
			],
			[
				"surrounding whitespace",
				() => secretFile("spaced", ` ${"x".repeat(40)}`),
				"leading or trailing whitespace",
			],
			[
				"several lines",
				() => secretFile("lines", `${"x".repeat(40)}\n${"y".repeat(40)}`),
				"single-line value",
			],
			[
				"no read permission",
				() => secretFile("unreadable", "x".repeat(40), 0o000),
				"not readable",
			],
		])("rejects %s", (_case, path, message) => {
			const issues = issuesOf({ ...baseEnv(), [variable]: path() });

			expect(issues).toEqual([
				{ variable, message: expect.stringContaining(message) },
			]);
		});

		it("strips trailing newlines only", () => {
			const value = "z".repeat(40);
			const config = load({
				...baseEnv(),
				[variable]: secretFile("crlf", `${value}\r\n\r\n`),
			});

			expect(config.secrets.getBetterAuthSecret()).toBe(value);
		});
	});

	describe("deprecated names", () => {
		it("uses an old name alone and warns once naming the new one", () => {
			const { OPENBUDGET_ORIGIN: _origin, ...env } = baseEnv();
			const config = load({
				...env,
				BETTER_AUTH_URL: "https://budget.example.com/",
				SYNC_SCHEDULER_ENABLED: "false",
				SCHEDULED_TRANSACTION_TICK_INTERVAL_MS: "60000",
			});

			expect(config.origin).toBe("https://budget.example.com");
			expect(config.syncSchedulerEnabled).toBe(false);
			expect(config.scheduledTransactionTickIntervalMs).toBe(60000);
			expect(config.warnings).toEqual([
				"BETTER_AUTH_URL is deprecated; rename it to OPENBUDGET_ORIGIN.",
				"SYNC_SCHEDULER_ENABLED is deprecated; rename it to OPENBUDGET_SYNC_SCHEDULER_ENABLED.",
				"SCHEDULED_TRANSACTION_TICK_INTERVAL_MS is deprecated; rename it to OPENBUDGET_SCHEDULED_TRANSACTION_TICK_INTERVAL_MS.",
			]);
		});

		it("refuses an old name that disagrees with the new one", () => {
			expect(
				issuesOf({ ...baseEnv(), BETTER_AUTH_URL: "http://other:3000" }),
			).toEqual([
				{
					variable: "BETTER_AUTH_URL",
					message: expect.stringContaining("Conflicts with OPENBUDGET_ORIGIN"),
				},
			]);
		});

		it("uses DATABASE_URL as the database path when no data directory is set", () => {
			const { OPENBUDGET_DATA_DIR: _dir, ...env } = baseEnv();
			const config = load({ ...env, DATABASE_URL: "./legacy/budget.db" });

			expect(config.databasePath).toBe(join(root, "legacy/budget.db"));
			expect(config.dataDir).toBe(join(root, "legacy"));
			expect(config.warnings[0]).toContain("DATABASE_URL is deprecated");
		});

		it("refuses DATABASE_URL outside OPENBUDGET_DATA_DIR", () => {
			expect(
				issuesOf({
					...baseEnv(),
					DATABASE_URL: "/app/apps/web/data/sqlite.db",
				}),
			).toEqual([
				{
					variable: "DATABASE_URL",
					message: expect.stringContaining(
						"conflicts with OPENBUDGET_DATA_DIR",
					),
				},
			]);
		});
	});

	describe("origin", () => {
		it.each([
			"ftp://budget.example.com",
			"https://user:pass@budget.example.com",
			"https://budget.example.com/budget",
			"https://budget.example.com/?x=1",
			"not a url",
		])("refuses %s", (origin) => {
			expect(
				issuesOf({ ...baseEnv(), OPENBUDGET_ORIGIN: origin }).map(
					(issue) => issue.variable,
				),
			).toEqual(["OPENBUDGET_ORIGIN"]);
		});
	});

	describe("sign-in providers", () => {
		it("turns a provider on only with both its client ID and secret file", () => {
			const config = load({
				...baseEnv(),
				OPENBUDGET_GOOGLE_CLIENT_ID: "google-id",
				OPENBUDGET_GOOGLE_CLIENT_SECRET_FILE: secretFile("google", "g"),
			});

			expect(config.google).toEqual({ clientId: "google-id" });
			expect(config.secrets.getGoogleClientSecret()).toBe("g");
			expect(config.github).toBeNull();
		});

		it("refuses half a credential set", () => {
			expect(
				issuesOf({
					...baseEnv(),
					GITHUB_CLIENT_ID: "github-id",
					OPENBUDGET_GOOGLE_CLIENT_SECRET_FILE: secretFile("google", "g"),
				}).map((issue) => issue.variable),
			).toEqual([
				"OPENBUDGET_GOOGLE_CLIENT_ID",
				"OPENBUDGET_GITHUB_CLIENT_SECRET_FILE",
			]);
		});
	});

	describe("Bank Sync", () => {
		it("loads the encryption key, retired keys (one per line), and the cron secret", () => {
			const cronSecret = randomBytes(48).toString("base64url");
			const config = load({
				...baseEnv(),
				OPENBUDGET_ENCRYPTION_KEY_FILE: secretFile("key", `${KEY_A}\n`),
				OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS_FILE: secretFile(
					"previous",
					`${KEY_B}\n\n${KEY_A}\n`,
				),
				OPENBUDGET_BANK_SYNC_CRON_SECRET_FILE: secretFile("cron", cronSecret),
			});

			expect(config.secrets.getEncryptionKey()).toBe(KEY_A);
			expect(config.secrets.getPreviousEncryptionKeys()).toEqual([
				KEY_B,
				KEY_A,
			]);
			expect(config.secrets.getBankSyncCronSecret()).toBe(cronSecret);
		});

		it("fails closed on an invalid key instead of turning Bank Sync off", () => {
			const notAKey = "x".repeat(44);
			const issues = issuesOf({
				...baseEnv(),
				OPENBUDGET_ENCRYPTION_KEY_FILE: secretFile("key", notAKey),
			});

			expect(issues).toEqual([
				{
					variable: "OPENBUDGET_ENCRYPTION_KEY_FILE",
					message: expect.stringContaining("decodes to exactly 32 bytes"),
				},
			]);
			expect(JSON.stringify(issues)).not.toContain(notAKey);
		});

		it("refuses retired keys without a current key, and bad lines", () => {
			expect(
				issuesOf({
					...baseEnv(),
					OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS_FILE: secretFile(
						"previous",
						`${KEY_A}\nshort\n`,
					),
				}),
			).toEqual([
				{
					variable: "OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS_FILE",
					message: expect.stringContaining(
						"Set OPENBUDGET_ENCRYPTION_KEY_FILE",
					),
				},
				{
					variable: "OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS_FILE",
					message: expect.stringContaining("line 2"),
				},
			]);
		});

		it("refuses a short cron secret", () => {
			expect(
				issuesOf({
					...baseEnv(),
					OPENBUDGET_BANK_SYNC_CRON_SECRET_FILE: secretFile("cron", "short"),
				}),
			).toEqual([
				{
					variable: "OPENBUDGET_BANK_SYNC_CRON_SECRET_FILE",
					message: expect.stringContaining("minimum 32 characters"),
				},
			]);
		});

		it.each([
			["OPENBUDGET_SYNC_SCHEDULER_ENABLED", "yes"],
			["OPENBUDGET_SCHEDULED_TRANSACTION_TICK_INTERVAL_MS", "-1"],
			["OPENBUDGET_SCHEDULED_TRANSACTION_TICK_INTERVAL_MS", "2147483648"],
			["OPENBUDGET_SCHEDULED_TRANSACTION_TICK_INTERVAL_MS", "1.5"],
		])(
			"refuses %s=%s instead of logging and carrying on",
			(variable, value) => {
				expect(
					issuesOf({ ...baseEnv(), [variable]: value }).map(
						(issue) => issue.variable,
					),
				).toEqual([variable]);
			},
		);
	});

	describe("Public API limits", () => {
		it("defaults to 300 requests per minute and no CORS origins", () => {
			expect(load(baseEnv())).toMatchObject({
				apiRateLimitPerMin: 300,
				apiCorsOrigins: [],
			});
		});

		it("reads the limit, where 0 turns the limiter off", () => {
			expect(
				load({ ...baseEnv(), OPENBUDGET_API_RATE_LIMIT_PER_MIN: "60" })
					.apiRateLimitPerMin,
			).toBe(60);
			expect(
				load({ ...baseEnv(), OPENBUDGET_API_RATE_LIMIT_PER_MIN: "0" })
					.apiRateLimitPerMin,
			).toBe(0);
		});

		it("accepts the maximum limit and refuses one above it", () => {
			expect(
				load({ ...baseEnv(), OPENBUDGET_API_RATE_LIMIT_PER_MIN: "10000" })
					.apiRateLimitPerMin,
			).toBe(10_000);
			expect(
				issuesOf({
					...baseEnv(),
					OPENBUDGET_API_RATE_LIMIT_PER_MIN: "10001",
				}),
			).toEqual([
				{
					variable: "OPENBUDGET_API_RATE_LIMIT_PER_MIN",
					message: expect.stringContaining("up to 10000"),
				},
			]);
		});

		it("keeps the OPENBUDGET_ORIGIN path hint, which the CORS list does not carry", () => {
			const [originIssue] = issuesOf({
				...baseEnv(),
				OPENBUDGET_ORIGIN: "http://localhost:3000/app",
			});
			expect(originIssue?.message).toContain("(OpenBudget is served at '/')");
			const [corsIssue] = issuesOf({
				...baseEnv(),
				OPENBUDGET_API_CORS_ORIGINS: "https://app.example.com/path",
			});
			expect(corsIssue?.message).not.toContain("OpenBudget is served");
		});

		it("defaults the Frankfurter FX API and reads an override without its trailing slash", () => {
			expect(load(baseEnv()).frankfurterBaseUrl).toBe(
				"https://api.frankfurter.dev",
			);
			expect(
				load({
					...baseEnv(),
					OPENBUDGET_FRANKFURTER_BASE_URL: " https://fx.example.com/api/ ",
				}).frankfurterBaseUrl,
			).toBe("https://fx.example.com/api");
		});

		it("reads the deprecated FRANKFURTER_BASE_URL with a warning", () => {
			const config = load({
				...baseEnv(),
				FRANKFURTER_BASE_URL: "https://fx.example.com",
			});
			expect(config.frankfurterBaseUrl).toBe("https://fx.example.com");
			expect(config.warnings).toEqual([
				"FRANKFURTER_BASE_URL is deprecated; rename it to OPENBUDGET_FRANKFURTER_BASE_URL.",
			]);
		});

		it.each([
			"http://fx.example.com",
			"not a url",
			"https://user:pass@fx.example.com",
			"https://fx.example.com/?base=EUR",
		])("refuses a Frankfurter base URL of %s", (value) => {
			expect(
				issuesOf({
					...baseEnv(),
					OPENBUDGET_FRANKFURTER_BASE_URL: value,
				}).map((issue) => issue.variable),
			).toEqual(["OPENBUDGET_FRANKFURTER_BASE_URL"]);
		});

		it("names the rejected entry in a CORS origin list", () => {
			const issues = issuesOf({
				...baseEnv(),
				OPENBUDGET_API_CORS_ORIGINS:
					"https://a.example.com,ftp://b.example.com,https://c.example.com",
			});
			expect(issues).toHaveLength(1);
			expect(issues[0]?.message).toContain('"ftp://b.example.com"');
		});

		it.each(["-1", "1.5", "ten", "1e3", "9007199254740993", "3000000"])(
			"refuses a rate limit of %s",
			(value) => {
				expect(
					issuesOf({
						...baseEnv(),
						OPENBUDGET_API_RATE_LIMIT_PER_MIN: value,
					}).map((issue) => issue.variable),
				).toEqual(["OPENBUDGET_API_RATE_LIMIT_PER_MIN"]);
			},
		);

		it("reads a comma-separated origin list, normalized and de-duplicated", () => {
			expect(
				load({
					...baseEnv(),
					OPENBUDGET_API_CORS_ORIGINS:
						" https://app.example.com , http://localhost:5173/,https://app.example.com ",
				}).apiCorsOrigins,
			).toEqual(["https://app.example.com", "http://localhost:5173"]);
		});

		it.each([
			"*",
			"app.example.com",
			"https://app.example.com/path",
			"ftp://app.example.com",
			"https://app.example.com,",
			"https://user:pass@app.example.com",
		])("refuses the CORS origin list %j", (value) => {
			expect(
				issuesOf({ ...baseEnv(), OPENBUDGET_API_CORS_ORIGINS: value }).map(
					(issue) => issue.variable,
				),
			).toEqual(["OPENBUDGET_API_CORS_ORIGINS"]);
		});
	});

	describe("attachments", () => {
		it("stores Attachments on the local driver with 10 MiB and 5-per-transaction limits by default", () => {
			expect(load(baseEnv()).attachments).toEqual({
				storageDriver: "local",
				maxBytes: 10 * 1024 * 1024,
				maxPerTransaction: 5,
				orphanSweepIntervalMs: 24 * 60 * 60 * 1000,
				orphanSweepGraceMs: 60 * 60 * 1000,
			});
		});

		it("reads the orphan sweep interval, where 0 turns the sweep off, and its grace period", () => {
			expect(
				load({
					...baseEnv(),
					OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_INTERVAL_MS: "0",
					OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_GRACE_MS: "7200000",
				}).attachments,
			).toMatchObject({
				orphanSweepIntervalMs: 0,
				orphanSweepGraceMs: 7_200_000,
			});
		});

		it("reads the driver and both limits", () => {
			expect(
				load({
					...baseEnv(),
					OPENBUDGET_STORAGE_DRIVER: "local",
					OPENBUDGET_ATTACHMENT_MAX_BYTES: "2048",
					OPENBUDGET_ATTACHMENT_MAX_PER_TRANSACTION: "12",
				}).attachments,
			).toEqual({
				storageDriver: "local",
				maxBytes: 2048,
				maxPerTransaction: 12,
				orphanSweepIntervalMs: 24 * 60 * 60 * 1000,
				orphanSweepGraceMs: 60 * 60 * 1000,
			});
		});

		describe("s3 driver", () => {
			let s3SecretFile: string;
			const s3Env = (): Record<string, string> => ({
				...baseEnv(),
				OPENBUDGET_STORAGE_DRIVER: "s3",
				OPENBUDGET_S3_ENDPOINT: "https://minio.example.com:9000",
				OPENBUDGET_S3_REGION: "us-east-1",
				OPENBUDGET_S3_BUCKET: "receipts",
				OPENBUDGET_S3_ACCESS_KEY_ID: "AKIAEXAMPLE",
				OPENBUDGET_S3_SECRET_ACCESS_KEY_FILE: s3SecretFile,
			});

			beforeEach(() => {
				s3SecretFile = secretFile("s3_secret_access_key", "s3-secret-value\n");
			});

			it("reads every setting, and the secret through its file", () => {
				const config = load({
					...s3Env(),
					OPENBUDGET_S3_FORCE_PATH_STYLE: "true",
				});

				expect(config.attachments).toEqual({
					storageDriver: "s3",
					s3: {
						endpoint: "https://minio.example.com:9000",
						region: "us-east-1",
						bucket: "receipts",
						accessKeyId: "AKIAEXAMPLE",
						forcePathStyle: true,
					},
					maxBytes: 10 * 1024 * 1024,
					maxPerTransaction: 5,
					orphanSweepIntervalMs: 24 * 60 * 60 * 1000,
					orphanSweepGraceMs: 60 * 60 * 1000,
				});
				expect(config.secrets.getS3SecretAccessKey()).toBe("s3-secret-value");
				expect(JSON.stringify(config)).not.toContain("s3-secret-value");
				expect(inspect(config, { depth: 10 })).not.toContain("s3-secret-value");
			});

			it("needs no endpoint (AWS S3) and addresses buckets by hostname by default", () => {
				const { OPENBUDGET_S3_ENDPOINT: _endpoint, ...env } = s3Env();

				expect(load(env).attachments).toMatchObject({
					storageDriver: "s3",
					s3: {
						endpoint: undefined,
						region: "us-east-1",
						bucket: "receipts",
						accessKeyId: "AKIAEXAMPLE",
						forcePathStyle: false,
					},
				});
			});

			it.each([
				"OPENBUDGET_S3_REGION",
				"OPENBUDGET_S3_BUCKET",
				"OPENBUDGET_S3_ACCESS_KEY_ID",
				"OPENBUDGET_S3_SECRET_ACCESS_KEY_FILE",
			])("reports %s when it is missing", (variable) => {
				const { [variable]: _removed, ...env } = s3Env();

				expect(issuesOf(env)).toEqual([
					{ variable, message: expect.stringContaining("Required") },
				]);
			});

			it("reports every missing setting at once", () => {
				expect(
					issuesOf({
						...baseEnv(),
						OPENBUDGET_STORAGE_DRIVER: "s3",
					}).map((issue) => issue.variable),
				).toEqual([
					"OPENBUDGET_S3_REGION",
					"OPENBUDGET_S3_BUCKET",
					"OPENBUDGET_S3_ACCESS_KEY_ID",
					"OPENBUDGET_S3_SECRET_ACCESS_KEY_FILE",
				]);
			});

			it.each([["OPENBUDGET_S3_SECRET_ACCESS_KEY"], ["S3_SECRET_ACCESS_KEY"]])(
				"refuses the raw secret %s",
				(rawVar) => {
					const value = "raw-s3-secret-that-must-never-be-printed";
					let message = "";
					try {
						load({ ...s3Env(), [rawVar]: value });
					} catch (error) {
						message = error instanceof Error ? error.message : "";
					}

					expect(message).toContain(`- ${rawVar}: Raw secrets`);
					expect(message).toContain("OPENBUDGET_S3_SECRET_ACCESS_KEY_FILE");
					expect(message).not.toContain(value);
				},
			);

			it("refuses a raw secret even on the local driver", () => {
				expect(
					issuesOf({
						...baseEnv(),
						OPENBUDGET_S3_SECRET_ACCESS_KEY: "raw",
					}).map((issue) => issue.variable),
				).toEqual(["OPENBUDGET_S3_SECRET_ACCESS_KEY"]);
			});

			it.each([
				["OPENBUDGET_S3_ENDPOINT", "minio.example.com"],
				["OPENBUDGET_S3_ENDPOINT", "ftp://minio.example.com"],
				["OPENBUDGET_S3_ENDPOINT", "https://key:pass@minio.example.com"],
				["OPENBUDGET_S3_ENDPOINT", "https://minio.example.com/base"],
				["OPENBUDGET_S3_ENDPOINT", "https://minio.example.com/?x=1"],
				["OPENBUDGET_S3_BUCKET", "my/bucket"],
				["OPENBUDGET_S3_FORCE_PATH_STYLE", "yes"],
			])("refuses %s=%s", (variable, value) => {
				expect(
					issuesOf({ ...s3Env(), [variable]: value }).map(
						(issue) => issue.variable,
					),
				).toEqual([variable]);
			});

			it.each([["S3_SESSION_TOKEN"], ["AWS_SESSION_TOKEN"]])(
				"refuses %s while s3 is selected",
				(variable) => {
					expect(
						issuesOf({ ...s3Env(), [variable]: "token" }).map(
							(issue) => issue.variable,
						),
					).toEqual([variable]);
				},
			);

			it("accepts a session token variable on the local driver", () => {
				expect(
					load({ ...baseEnv(), AWS_SESSION_TOKEN: "token" }).attachments
						.storageDriver,
				).toBe("local");
			});

			it("refuses an empty secret file", () => {
				expect(
					issuesOf({
						...s3Env(),
						OPENBUDGET_S3_SECRET_ACCESS_KEY_FILE: secretFile("empty", "\n"),
					}).map((issue) => issue.variable),
				).toEqual(["OPENBUDGET_S3_SECRET_ACCESS_KEY_FILE"]);
			});

			it("ignores the S3 settings on the local driver", () => {
				const config = load({
					...baseEnv(),
					OPENBUDGET_S3_BUCKET: "receipts",
					OPENBUDGET_S3_SECRET_ACCESS_KEY_FILE: "/no/such/file",
				});

				expect(config.attachments.storageDriver).toBe("local");
				expect(config.attachments).not.toHaveProperty("s3");
				expect(config.secrets.getS3SecretAccessKey()).toBeNull();
			});
		});

		it.each([
			["OPENBUDGET_STORAGE_DRIVER", "ftp"],
			["OPENBUDGET_ATTACHMENT_MAX_BYTES", "0"],
			["OPENBUDGET_ATTACHMENT_MAX_BYTES", "10MB"],
			["OPENBUDGET_ATTACHMENT_MAX_BYTES", "-5"],
			["OPENBUDGET_ATTACHMENT_MAX_BYTES", "1073741825"],
			["OPENBUDGET_ATTACHMENT_MAX_PER_TRANSACTION", "0"],
			["OPENBUDGET_ATTACHMENT_MAX_PER_TRANSACTION", "2.5"],
			["OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_INTERVAL_MS", "-1"],
			["OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_INTERVAL_MS", "2147483648"],
			["OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_INTERVAL_MS", "1.5"],
			["OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_GRACE_MS", "0"],
			["OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_GRACE_MS", "1h"],
		])("refuses %s=%s", (variable, value) => {
			expect(
				issuesOf({ ...baseEnv(), [variable]: value }).map(
					(issue) => issue.variable,
				),
			).toEqual([variable]);
		});
	});

	describe("data directory", () => {
		it("refuses a relative OPENBUDGET_DATA_DIR", () => {
			expect(
				issuesOf({ ...baseEnv(), OPENBUDGET_DATA_DIR: "data" }).map(
					(issue) => issue.variable,
				),
			).toEqual(["OPENBUDGET_DATA_DIR"]);
		});

		it.skipIf(isRoot)(
			"refuses a data directory it cannot write, with the chown command",
			() => {
				mkdirSync(dataDir, { mode: 0o500 });
				try {
					expect(issuesOf(baseEnv())).toEqual([
						{
							variable: "OPENBUDGET_DATA_DIR",
							message: expect.stringContaining("chown -R 1000:1000 /data"),
						},
					]);
				} finally {
					chmodSync(dataDir, 0o700);
				}
			},
		);

		it("refuses to start empty while the old layout still holds a database", () => {
			const legacyDataDir = join(root, "legacy");
			mkdirSync(legacyDataDir);
			writeFileSync(join(legacyDataDir, "sqlite.db"), "");

			expect(issuesOf(baseEnv(), { legacyDataDir })).toEqual([
				{
					variable: "OPENBUDGET_DATA_DIR",
					message: expect.stringContaining("Mount the same volume at /data"),
				},
			]);

			mkdirSync(dataDir, { recursive: true });
			writeFileSync(join(dataDir, "sqlite.db"), "");
			expect(load(baseEnv(), { legacyDataDir }).dataDir).toBe(dataDir);
		});
	});
});
