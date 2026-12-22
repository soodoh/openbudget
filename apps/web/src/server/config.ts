/**
 * Instance configuration: the only module that reads `process.env`.
 *
 * `loadConfig` collects every problem before it throws one
 * `InstanceConfigError`, so an operator fixes them all in one pass. Secrets
 * are read only from files named by `OPENBUDGET_*_FILE` variables and live in
 * a store that prints as `[REDACTED]`.
 */
import {
	accessSync,
	constants,
	existsSync,
	mkdirSync,
	readFileSync,
	statSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { decodeVaultKey } from "../lib/crypto/vault-key";
import { normalizeHttpsBaseUrl } from "../lib/net/https-base-url";

export interface OAuthProviderConfig {
	readonly clientId: string;
}

export interface SecretStore {
	getBetterAuthSecret(): string;
	getGoogleClientSecret(): string | null;
	getGithubClientSecret(): string | null;
	/** The Bank Sync encryption key, or null when Bank Sync is off. */
	getEncryptionKey(): string | null;
	getPreviousEncryptionKeys(): readonly string[];
	/** The Bank Sync cron trigger's bearer secret, or null when it is off. */
	getBankSyncCronSecret(): string | null;
	/** The S3 storage driver's secret access key, or null on the local driver. */
	getS3SecretAccessKey(): string | null;
	toJSON(): string;
}

/** The non-secret settings of the S3-compatible driver. */
export interface S3StorageConfig {
	/** Unset means AWS S3 itself. */
	readonly endpoint: string | undefined;
	readonly region: string;
	readonly bucket: string;
	readonly accessKeyId: string;
	/** Address the bucket in the URL path instead of the hostname (MinIO, most self-hosted stores). */
	readonly forcePathStyle: boolean;
}

/** Where Attachment files live: the `s3` driver cannot exist without its settings. */
export type AttachmentStorageConfig =
	| { readonly storageDriver: "local" }
	| { readonly storageDriver: "s3"; readonly s3: S3StorageConfig };

export type AttachmentConfig = AttachmentStorageConfig & {
	/** The largest file one upload may hold. */
	readonly maxBytes: number;
	readonly maxPerTransaction: number;
	/** How often the orphan sweep runs; 0 turns it off. */
	readonly orphanSweepIntervalMs: number;
	/** How old a file with no row must be before the orphan sweep deletes it. */
	readonly orphanSweepGraceMs: number;
};

export interface AppConfig {
	readonly origin: string;
	readonly dataDir: string;
	readonly databasePath: string;
	/** Set only when both the client ID and the client secret file are. */
	readonly google: OAuthProviderConfig | null;
	readonly github: OAuthProviderConfig | null;
	readonly syncSchedulerEnabled: boolean;
	/** 0 turns the Scheduled Transaction tick off. */
	readonly scheduledTransactionTickIntervalMs: number;
	/** Requests per minute per Personal Access Token on `/api/v1`; 0 is no limit. */
	readonly apiRateLimitPerMin: number;
	/** Origins `/api/v1` answers CORS for, normalized; empty means none. */
	readonly apiCorsOrigins: readonly string[];
	/** The instance's Frankfurter FX API, without a trailing slash; a budget may override it. */
	readonly frankfurterBaseUrl: string;
	readonly attachments: AttachmentConfig;
	readonly secrets: SecretStore;
	/** Deprecated variable names in use; logged once at startup. */
	readonly warnings: readonly string[];
}

export interface ConfigIssue {
	readonly variable: string;
	readonly message: string;
}

export class InstanceConfigError extends Error {
	readonly issues: readonly ConfigIssue[];

	constructor(issues: readonly ConfigIssue[]) {
		const lines = issues.map(
			(issue) => `- ${issue.variable}: ${issue.message}`,
		);
		super(`Invalid OpenBudget configuration:\n${lines.join("\n")}`);
		this.name = "InstanceConfigError";
		this.issues = issues;
	}
}

export interface LoadConfigOptions {
	/** Resolves the default data directory and a relative `DATABASE_URL`. */
	readonly cwd?: string;
	/** Where images before 0.3 kept the database; checked so upgrades never start empty. */
	readonly legacyDataDir?: string | null;
}

export const DATABASE_FILE_NAME = "sqlite.db";
export const LEGACY_DATA_DIR = "/app/apps/web/data";
const MIN_CRYPTO_SECRET_LENGTH = 32;
const MAX_SECRET_FILE_BYTES = 64 * 1024;
const MAX_TICK_INTERVAL_MS = 2_147_483_647;
export const DEFAULT_FRANKFURTER_BASE_URL = "https://api.frankfurter.dev";
export const DEFAULT_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const DEFAULT_ATTACHMENT_MAX_PER_TRANSACTION = 5;
export const DEFAULT_ATTACHMENT_ORPHAN_SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** Long enough for any upload to write its row after its file. */
export const DEFAULT_ATTACHMENT_ORPHAN_SWEEP_GRACE_MS = 60 * 60 * 1000;
/**
 * Uploads are read into memory, about three copies at once while parsing
 * (see `readAttachmentUpload`), so one file stays under 1 GiB.
 */
const MAX_ATTACHMENT_BYTES = 1024 * 1024 * 1024;
const CHOWN_COMMAND =
	"docker run --rm -v <volume>:/data alpine chown -R 1000:1000 /data";

const FORBIDDEN_RAW_SECRET_ENV_VARS: readonly {
	readonly rawVar: string;
	readonly fileVar: string;
}[] = [
	{
		rawVar: "OPENBUDGET_BETTER_AUTH_SECRET",
		fileVar: "OPENBUDGET_BETTER_AUTH_SECRET_FILE",
	},
	{
		rawVar: "BETTER_AUTH_SECRET",
		fileVar: "OPENBUDGET_BETTER_AUTH_SECRET_FILE",
	},
	// Better Auth reads these two itself when they are set.
	{
		rawVar: "BETTER_AUTH_SECRETS",
		fileVar: "OPENBUDGET_BETTER_AUTH_SECRET_FILE",
	},
	{ rawVar: "AUTH_SECRET", fileVar: "OPENBUDGET_BETTER_AUTH_SECRET_FILE" },
	{
		rawVar: "OPENBUDGET_GOOGLE_CLIENT_SECRET",
		fileVar: "OPENBUDGET_GOOGLE_CLIENT_SECRET_FILE",
	},
	{
		rawVar: "GOOGLE_CLIENT_SECRET",
		fileVar: "OPENBUDGET_GOOGLE_CLIENT_SECRET_FILE",
	},
	{
		rawVar: "OPENBUDGET_GITHUB_CLIENT_SECRET",
		fileVar: "OPENBUDGET_GITHUB_CLIENT_SECRET_FILE",
	},
	{
		rawVar: "GITHUB_CLIENT_SECRET",
		fileVar: "OPENBUDGET_GITHUB_CLIENT_SECRET_FILE",
	},
	{
		rawVar: "OPENBUDGET_ENCRYPTION_KEY",
		fileVar: "OPENBUDGET_ENCRYPTION_KEY_FILE",
	},
	{
		rawVar: "OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS",
		fileVar: "OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS_FILE",
	},
	{
		rawVar: "OPENBUDGET_BANK_SYNC_CRON_SECRET",
		fileVar: "OPENBUDGET_BANK_SYNC_CRON_SECRET_FILE",
	},
	{
		rawVar: "BANK_SYNC_CRON_SECRET",
		fileVar: "OPENBUDGET_BANK_SYNC_CRON_SECRET_FILE",
	},
	{
		rawVar: "OPENBUDGET_S3_SECRET_ACCESS_KEY",
		fileVar: "OPENBUDGET_S3_SECRET_ACCESS_KEY_FILE",
	},
	// Bun's S3 client reads this one itself when it is set. `AWS_SECRET_ACCESS_KEY`
	// is not refused: the client is always given the configured secret, which wins,
	// and hosts commonly carry AWS credentials for unrelated tools.
	{
		rawVar: "S3_SECRET_ACCESS_KEY",
		fileVar: "OPENBUDGET_S3_SECRET_ACCESS_KEY_FILE",
	},
];

const INSPECT_CUSTOM = Symbol.for("nodejs.util.inspect.custom");

interface SecretValues {
	betterAuthSecret: string;
	googleClientSecret: string | null;
	githubClientSecret: string | null;
	encryptionKey: string | null;
	previousEncryptionKeys: readonly string[];
	bankSyncCronSecret: string | null;
	s3SecretAccessKey: string | null;
}

/** A secret holder that prints as `[REDACTED]` through JSON and `util.inspect`. */
export function createSecretStore(values: SecretValues): SecretStore {
	const previousKeys = Object.freeze([...values.previousEncryptionKeys]);
	const store: SecretStore & { [INSPECT_CUSTOM](): string } = {
		getBetterAuthSecret: () => values.betterAuthSecret,
		getGoogleClientSecret: () => values.googleClientSecret,
		getGithubClientSecret: () => values.githubClientSecret,
		getEncryptionKey: () => values.encryptionKey,
		getPreviousEncryptionKeys: () => previousKeys,
		getBankSyncCronSecret: () => values.bankSyncCronSecret,
		getS3SecretAccessKey: () => values.s3SecretAccessKey,
		toJSON: () => "[REDACTED]",
		[INSPECT_CUSTOM]: () => "[REDACTED]",
	};
	return Object.freeze(store);
}

type Env = Record<string, string | undefined>;

function getTrimmedEnv(env: Env, name: string): string | undefined {
	const trimmed = env[name]?.trim();
	return trimmed ? trimmed : undefined;
}

function hasControlChars(value: string): boolean {
	for (let i = 0; i < value.length; i += 1) {
		const code = value.charCodeAt(i);
		if (code < 0x20 || code === 0x7f) return true;
	}
	return false;
}

/**
 * Reads a non-secret setting under its `OPENBUDGET_*` name, falling back to
 * its deprecated name with a warning. Both set to different values is an issue.
 */
function readSetting(
	env: Env,
	name: string,
	legacyName: string,
	issues: ConfigIssue[],
	warnings: string[],
): string | undefined {
	const value = getTrimmedEnv(env, name);
	const legacy = getTrimmedEnv(env, legacyName);
	if (legacy === undefined) return value;
	if (value !== undefined && value !== legacy) {
		issues.push({
			variable: legacyName,
			message: `Conflicts with ${name}. ${legacyName} is deprecated: remove it and keep ${name}.`,
		});
		return value;
	}
	warnings.push(`${legacyName} is deprecated; rename it to ${name}.`);
	return legacy;
}

function parseOrigin(
	raw: string | undefined,
	variable: string,
	issues: ConfigIssue[],
	/** Appended to the "origin only" message, before its full stop. */
	pathHint = "",
): string | null {
	if (!raw) {
		issues.push({
			variable,
			message:
				"Required: the URL users open OpenBudget at, e.g. https://budget.example.com or http://localhost:3000.",
		});
		return null;
	}
	let parsed: URL;
	try {
		parsed = new URL(raw);
	} catch {
		issues.push({
			variable,
			message: "Must be a valid http:// or https:// origin URL.",
		});
		return null;
	}
	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		issues.push({
			variable,
			message: "Must use the http:// or https:// scheme.",
		});
		return null;
	}
	if (parsed.username || parsed.password) {
		issues.push({
			variable,
			message: "Must not include a username or password.",
		});
		return null;
	}
	if (parsed.pathname !== "/" || raw.includes("?") || raw.includes("#")) {
		issues.push({
			variable,
			message: `Must be an origin only: no path, query string, or fragment${pathHint}.`,
		});
		return null;
	}
	return parsed.origin;
}

function parseBoolean(
	variable: string,
	raw: string | undefined,
	defaultValue: boolean,
	issues: ConfigIssue[],
): boolean {
	if (raw === undefined) return defaultValue;
	const normalized = raw.toLowerCase();
	if (normalized === "true") return true;
	if (normalized === "false") return false;
	issues.push({ variable, message: 'Must be "true" or "false".' });
	return defaultValue;
}

function parseTickInterval(
	variable: string,
	raw: string | undefined,
	issues: ConfigIssue[],
	defaultValue = 0,
): number {
	if (raw === undefined) return defaultValue;
	const parsed = parseBoundedInteger(raw, MAX_TICK_INTERVAL_MS);
	if (parsed === null) {
		issues.push({
			variable,
			message: `Must be 0 (off) or a whole number of milliseconds up to ${MAX_TICK_INTERVAL_MS}.`,
		});
		return defaultValue;
	}
	return parsed;
}

/** A whole number from 0 to `max`, or null when `raw` is anything else. */
function parseBoundedInteger(raw: string, max: number): number | null {
	if (!/^\d+$/.test(raw)) return null;
	const parsed = Number.parseInt(raw, 10);
	return Number.isSafeInteger(parsed) && parsed <= max ? parsed : null;
}

const DEFAULT_API_RATE_LIMIT_PER_MIN = 300;
/** The limiter keeps one timestamp per counted request, so the limit bounds memory. */
const MAX_API_RATE_LIMIT_PER_MIN = 10_000;

function parseRateLimit(
	variable: string,
	raw: string | undefined,
	issues: ConfigIssue[],
): number {
	if (raw === undefined) return DEFAULT_API_RATE_LIMIT_PER_MIN;
	const parsed = parseBoundedInteger(raw, MAX_API_RATE_LIMIT_PER_MIN);
	if (parsed === null) {
		issues.push({
			variable,
			message: `Must be 0 (no limit) or a whole number of requests per minute per token, up to ${MAX_API_RATE_LIMIT_PER_MIN}. Default: ${DEFAULT_API_RATE_LIMIT_PER_MIN}.`,
		});
		return DEFAULT_API_RATE_LIMIT_PER_MIN;
	}
	return parsed;
}

/** A comma-separated list of origins, each normalized; `*` is not accepted. */
function parseOriginList(
	variable: string,
	raw: string | undefined,
	issues: ConfigIssue[],
): readonly string[] {
	if (raw === undefined) return [];
	const origins = new Set<string>();
	for (const item of raw.split(",")) {
		const entry = item.trim();
		if (entry === "") {
			issues.push({
				variable,
				message:
					"Must be origins separated by single commas, e.g. https://app.example.com,http://localhost:5173.",
			});
			continue;
		}
		const entryIssues: ConfigIssue[] = [];
		const origin = parseOrigin(entry, variable, entryIssues);
		for (const issue of entryIssues) {
			issues.push({
				variable,
				message: `${JSON.stringify(entry)}: ${issue.message}`,
			});
		}
		if (origin !== null) origins.add(origin);
	}
	return Object.freeze([...origins]);
}

function parseFrankfurterBaseUrl(
	variable: string,
	raw: string | undefined,
	issues: ConfigIssue[],
): string {
	if (raw === undefined) return DEFAULT_FRANKFURTER_BASE_URL;
	const normalized = normalizeHttpsBaseUrl(raw);
	if (normalized === null) {
		issues.push({
			variable,
			message:
				"Must be an https:// URL without credentials, query or fragment, e.g. https://api.frankfurter.dev.",
		});
		return DEFAULT_FRANKFURTER_BASE_URL;
	}
	return normalized;
}

function parsePositiveInteger(
	variable: string,
	raw: string | undefined,
	options: { defaultValue: number; max: number },
	issues: ConfigIssue[],
): number {
	if (raw === undefined) return options.defaultValue;
	const parsed = /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : Number.NaN;
	if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > options.max) {
		issues.push({
			variable,
			message: `Must be a whole number from 1 to ${options.max}.`,
		});
		return options.defaultValue;
	}
	return parsed;
}

/** A setting the s3 driver cannot start without. */
function readRequiredS3Setting(
	env: Env,
	variable: string,
	issues: ConfigIssue[],
): string | undefined {
	const value = getTrimmedEnv(env, variable);
	if (value === undefined) {
		issues.push({
			variable,
			message: `Required when OPENBUDGET_STORAGE_DRIVER is "s3".`,
		});
	} else if (hasControlChars(value)) {
		issues.push({ variable, message: "Must not hold control characters." });
		return undefined;
	}
	return value;
}

function parseS3Endpoint(
	variable: string,
	raw: string | undefined,
	issues: ConfigIssue[],
): string | undefined {
	if (raw === undefined) return undefined;
	let parsed: URL;
	try {
		parsed = new URL(raw);
	} catch {
		issues.push({
			variable,
			message: "Must be a valid http:// or https:// URL.",
		});
		return undefined;
	}
	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		issues.push({
			variable,
			message: "Must use the http:// or https:// scheme.",
		});
		return undefined;
	}
	if (
		parsed.username ||
		parsed.password ||
		parsed.pathname !== "/" ||
		parsed.search ||
		parsed.hash
	) {
		issues.push({
			variable,
			message:
				"Must be the store's address only: no username, password, path, query or fragment.",
		});
		return undefined;
	}
	return raw.replace(/\/+$/, "");
}

/** The S3 driver's settings and secret, all checked so one pass reports every gap. */
function readS3Storage(
	env: Env,
	issues: ConfigIssue[],
): { s3: S3StorageConfig | undefined; secret: string | null } {
	const secretVar = "OPENBUDGET_S3_SECRET_ACCESS_KEY_FILE";
	// Bun's S3 client adds a session token from these when one is set, even
	// with every other credential passed explicitly, and the store then
	// rejects requests signed with a key that token doesn't belong to.
	for (const variable of ["S3_SESSION_TOKEN", "AWS_SESSION_TOKEN"]) {
		if (env[variable]) {
			issues.push({
				variable,
				message: `Not supported with OPENBUDGET_STORAGE_DRIVER "s3": OpenBudget signs requests with the configured key only, so unset it.`,
			});
		}
	}
	const endpoint = parseS3Endpoint(
		"OPENBUDGET_S3_ENDPOINT",
		getTrimmedEnv(env, "OPENBUDGET_S3_ENDPOINT"),
		issues,
	);
	const region = readRequiredS3Setting(env, "OPENBUDGET_S3_REGION", issues);
	let bucket = readRequiredS3Setting(env, "OPENBUDGET_S3_BUCKET", issues);
	if (bucket?.includes("/")) {
		issues.push({
			variable: "OPENBUDGET_S3_BUCKET",
			message: "Must be the bucket name only, without a slash.",
		});
		bucket = undefined;
	}
	const accessKeyId = readRequiredS3Setting(
		env,
		"OPENBUDGET_S3_ACCESS_KEY_ID",
		issues,
	);
	const forcePathStyle = parseBoolean(
		"OPENBUDGET_S3_FORCE_PATH_STYLE",
		getTrimmedEnv(env, "OPENBUDGET_S3_FORCE_PATH_STYLE"),
		false,
		issues,
	);
	const secretFile = getTrimmedEnv(env, secretVar);
	let secret: string | null = null;
	if (secretFile === undefined) {
		issues.push({
			variable: secretVar,
			message: `Required when OPENBUDGET_STORAGE_DRIVER is "s3": the path of a file holding the secret access key.`,
		});
	} else {
		secret = readSecretFromFile(
			secretVar,
			secretFile,
			{ minLength: 1 },
			issues,
		);
	}
	if (!(region && bucket && accessKeyId)) return { s3: undefined, secret };
	return {
		s3: { endpoint, region, bucket, accessKeyId, forcePathStyle },
		secret,
	};
}

function readAttachmentConfig(
	env: Env,
	issues: ConfigIssue[],
): { attachments: AttachmentConfig; s3SecretAccessKey: string | null } {
	const driverVar = "OPENBUDGET_STORAGE_DRIVER";
	const rawDriver = getTrimmedEnv(env, driverVar) ?? "local";
	if (rawDriver !== "local" && rawDriver !== "s3") {
		issues.push({ variable: driverVar, message: 'Must be "local" or "s3".' });
	}
	const s3 = rawDriver === "s3" ? readS3Storage(env, issues) : undefined;
	// Without its settings the s3 driver has already reported issues, and
	// loading fails before this config is used.
	const storage: AttachmentStorageConfig = s3?.s3
		? { storageDriver: "s3", s3: s3.s3 }
		: { storageDriver: "local" };
	const attachments: AttachmentConfig = {
		...storage,
		maxBytes: parsePositiveInteger(
			"OPENBUDGET_ATTACHMENT_MAX_BYTES",
			getTrimmedEnv(env, "OPENBUDGET_ATTACHMENT_MAX_BYTES"),
			{ defaultValue: DEFAULT_ATTACHMENT_MAX_BYTES, max: MAX_ATTACHMENT_BYTES },
			issues,
		),
		maxPerTransaction: parsePositiveInteger(
			"OPENBUDGET_ATTACHMENT_MAX_PER_TRANSACTION",
			getTrimmedEnv(env, "OPENBUDGET_ATTACHMENT_MAX_PER_TRANSACTION"),
			{
				defaultValue: DEFAULT_ATTACHMENT_MAX_PER_TRANSACTION,
				max: Number.MAX_SAFE_INTEGER,
			},
			issues,
		),
		orphanSweepIntervalMs: parseTickInterval(
			"OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_INTERVAL_MS",
			getTrimmedEnv(env, "OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_INTERVAL_MS"),
			issues,
			DEFAULT_ATTACHMENT_ORPHAN_SWEEP_INTERVAL_MS,
		),
		orphanSweepGraceMs: parsePositiveInteger(
			"OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_GRACE_MS",
			getTrimmedEnv(env, "OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_GRACE_MS"),
			{
				defaultValue: DEFAULT_ATTACHMENT_ORPHAN_SWEEP_GRACE_MS,
				max: Number.MAX_SAFE_INTEGER,
			},
			issues,
		),
	};
	return { attachments, s3SecretAccessKey: s3?.secret ?? null };
}

/** Opens a secret file after the checks every secret file must pass. */
function readSecretFileContent(
	variable: string,
	filePath: string,
	issues: ConfigIssue[],
): string | null {
	if (!isAbsolute(filePath)) {
		issues.push({
			variable,
			message: "Secret file path must be an absolute path.",
		});
		return null;
	}
	let stat: ReturnType<typeof statSync>;
	try {
		stat = statSync(filePath);
	} catch {
		issues.push({
			variable,
			message:
				"Secret file is missing or cannot be accessed by the runtime UID/GID.",
		});
		return null;
	}
	if (!stat.isFile()) {
		issues.push({
			variable,
			message: "Secret file path must point to a regular file.",
		});
		return null;
	}
	if ((stat.mode & 0o444) === 0) {
		issues.push({
			variable,
			message: "Secret file is not readable (no read permission bits set).",
		});
		return null;
	}
	if (stat.size > MAX_SECRET_FILE_BYTES) {
		issues.push({
			variable,
			message: `Secret file exceeds maximum allowed size (${MAX_SECRET_FILE_BYTES} bytes).`,
		});
		return null;
	}
	let content: string;
	try {
		content = readFileSync(filePath, "utf8");
	} catch {
		issues.push({
			variable,
			message: "Secret file could not be read by the runtime UID/GID.",
		});
		return null;
	}
	// Strip only the trailing newlines that editors and secret mounts append.
	const value = content.replace(/(?:\r?\n)+$/, "");
	if (value.trim().length === 0) {
		issues.push({
			variable,
			message: "Secret file is empty or contains only whitespace.",
		});
		return null;
	}
	return value;
}

/** A single-line secret: no surrounding whitespace, no control characters. */
function readSecretFromFile(
	variable: string,
	filePath: string,
	options: { minLength: number },
	issues: ConfigIssue[],
): string | null {
	const value = readSecretFileContent(variable, filePath, issues);
	if (value === null) return null;
	if (value !== value.trim()) {
		issues.push({
			variable,
			message: "Secret file must not have leading or trailing whitespace.",
		});
		return null;
	}
	if (hasControlChars(value)) {
		issues.push({
			variable,
			message:
				"Secret file must contain a single-line value with no control characters.",
		});
		return null;
	}
	if (value.length < options.minLength) {
		issues.push({
			variable,
			message: `Secret value is too short (minimum ${options.minLength} characters required).`,
		});
		return null;
	}
	return value;
}

function readOptionalSecret(
	env: Env,
	variable: string,
	options: { minLength: number },
	issues: ConfigIssue[],
): string | null {
	const filePath = getTrimmedEnv(env, variable);
	if (filePath === undefined) return null;
	return readSecretFromFile(variable, filePath, options, issues);
}

const INVALID_VAULT_KEY =
	"must be base64 or hex that decodes to exactly 32 bytes. Generate one with `openssl rand -base64 32`.";

function readEncryptionKey(env: Env, issues: ConfigIssue[]): string | null {
	const variable = "OPENBUDGET_ENCRYPTION_KEY_FILE";
	const key = readOptionalSecret(
		env,
		variable,
		{ minLength: MIN_CRYPTO_SECRET_LENGTH },
		issues,
	);
	if (key !== null && !decodeVaultKey(key)) {
		issues.push({ variable, message: `The key ${INVALID_VAULT_KEY}` });
		return null;
	}
	return key;
}

/**
 * Retired Bank Sync keys, one per line: the one secret file that may hold
 * several lines. Blank lines are skipped; every other line must be a key.
 */
function readPreviousEncryptionKeys(
	env: Env,
	hasCurrentKeyFile: boolean,
	issues: ConfigIssue[],
): string[] {
	const variable = "OPENBUDGET_ENCRYPTION_PREVIOUS_KEYS_FILE";
	const filePath = getTrimmedEnv(env, variable);
	if (filePath === undefined) return [];
	if (!hasCurrentKeyFile) {
		issues.push({
			variable,
			message:
				"Set OPENBUDGET_ENCRYPTION_KEY_FILE too: retired keys only open values next to a current key.",
		});
	}
	const content = readSecretFileContent(variable, filePath, issues);
	if (content === null) return [];
	const keys: string[] = [];
	const lines = content.split(/\r?\n/);
	for (const [index, line] of lines.entries()) {
		if (line.length === 0) continue;
		if (line !== line.trim() || hasControlChars(line)) {
			issues.push({
				variable,
				message: `Line ${index + 1} must hold one key with no surrounding whitespace or control characters.`,
			});
			return [];
		}
		if (!decodeVaultKey(line)) {
			issues.push({
				variable,
				message: `The key on line ${index + 1} ${INVALID_VAULT_KEY}`,
			});
			return [];
		}
		keys.push(line);
	}
	return keys;
}

/** A sign-in provider turns on only when its client ID and secret file are both set. */
function readOAuthProvider(
	env: Env,
	provider: "GOOGLE" | "GITHUB",
	issues: ConfigIssue[],
	warnings: string[],
): { config: OAuthProviderConfig | null; secret: string | null } {
	const idVar = `OPENBUDGET_${provider}_CLIENT_ID`;
	const secretVar = `OPENBUDGET_${provider}_CLIENT_SECRET_FILE`;
	const clientId = readSetting(
		env,
		idVar,
		`${provider}_CLIENT_ID`,
		issues,
		warnings,
	);
	const secretFile = getTrimmedEnv(env, secretVar);
	if (clientId === undefined && secretFile === undefined) {
		return { config: null, secret: null };
	}
	if (clientId === undefined) {
		issues.push({
			variable: idVar,
			message: `Required when ${secretVar} is set; unset both to turn this sign-in provider off.`,
		});
	} else if (hasControlChars(clientId)) {
		issues.push({
			variable: idVar,
			message: "Must not hold control characters.",
		});
	}
	if (secretFile === undefined) {
		issues.push({
			variable: secretVar,
			message: `Required when ${idVar} is set; unset both to turn this sign-in provider off.`,
		});
		return { config: null, secret: null };
	}
	const secret = readSecretFromFile(
		secretVar,
		secretFile,
		{ minLength: 1 },
		issues,
	);
	if (clientId === undefined || secret === null) {
		return { config: null, secret: null };
	}
	return { config: { clientId }, secret };
}

function readDataLocation(
	env: Env,
	cwd: string,
	issues: ConfigIssue[],
	warnings: string[],
): { dataDir: string; databasePath: string } | null {
	const rawDataDir = env.OPENBUDGET_DATA_DIR?.trim();
	let dataDir = resolve(cwd, "data");
	if (env.OPENBUDGET_DATA_DIR !== undefined) {
		if (!rawDataDir || !isAbsolute(rawDataDir)) {
			issues.push({
				variable: "OPENBUDGET_DATA_DIR",
				message: "Must be a non-empty absolute directory path.",
			});
			return null;
		}
		dataDir = resolve(rawDataDir);
	}
	const databasePath = join(dataDir, DATABASE_FILE_NAME);
	const legacyUrl = getTrimmedEnv(env, "DATABASE_URL");
	if (legacyUrl === undefined) return { dataDir, databasePath };

	const legacyPath = resolve(cwd, legacyUrl);
	if (rawDataDir && legacyPath !== databasePath) {
		issues.push({
			variable: "DATABASE_URL",
			message: `Deprecated, and conflicts with OPENBUDGET_DATA_DIR: the database is ${databasePath}. Remove DATABASE_URL.`,
		});
		return { dataDir, databasePath };
	}
	warnings.push(
		"DATABASE_URL is deprecated; set OPENBUDGET_DATA_DIR to the directory that holds sqlite.db instead.",
	);
	return { dataDir: dirname(legacyPath), databasePath: legacyPath };
}

function uidLabel(): string {
	const uid = process.getuid?.();
	return uid === undefined ? "" : ` (UID ${uid})`;
}

/**
 * The data directory must exist (it is created when missing) and be writable.
 * An empty one next to a database in the pre-0.3 location means the volume is
 * still mounted at the old path: refuse instead of starting a new, empty budget.
 */
function checkDataDir(
	dataDir: string,
	databasePath: string,
	legacyDataDir: string | null,
	issues: ConfigIssue[],
): void {
	const variable = "OPENBUDGET_DATA_DIR";
	try {
		mkdirSync(dataDir, { recursive: true });
		accessSync(dataDir, constants.W_OK | constants.X_OK);
	} catch {
		issues.push({
			variable,
			message: `Data directory "${dataDir}" is not writable by the OpenBudget process${uidLabel()}. The container runs as UID 1000: give the volume to it once with \`${CHOWN_COMMAND}\`.`,
		});
		return;
	}
	if (!legacyDataDir || resolve(legacyDataDir) === dataDir) return;
	const legacyDatabase = join(legacyDataDir, DATABASE_FILE_NAME);
	if (existsSync(legacyDatabase) && !existsSync(databasePath)) {
		issues.push({
			variable,
			message: `Found a database from an older image at ${legacyDatabase}, but ${dataDir} has none. OpenBudget never moves data itself. Mount the same volume at /data instead of ${legacyDataDir}, give it to UID 1000 once with \`${CHOWN_COMMAND}\`, then start again.`,
		});
	}
}

export function loadConfig(
	env: Env = process.env,
	options: LoadConfigOptions = {},
): AppConfig {
	const issues: ConfigIssue[] = [];
	const warnings: string[] = [];
	const cwd = options.cwd ?? process.cwd();
	const legacyDataDir =
		options.legacyDataDir === undefined
			? LEGACY_DATA_DIR
			: options.legacyDataDir;

	for (const { rawVar, fileVar } of FORBIDDEN_RAW_SECRET_ENV_VARS) {
		if (env[rawVar]) {
			issues.push({
				variable: rawVar,
				message: `Raw secrets in environment variables are forbidden; put the value in a read-only file and point ${fileVar} to it instead.`,
			});
		}
	}

	const originRaw = readSetting(
		env,
		"OPENBUDGET_ORIGIN",
		"BETTER_AUTH_URL",
		issues,
		warnings,
	);
	const origin = parseOrigin(
		originRaw,
		"OPENBUDGET_ORIGIN",
		issues,
		" (OpenBudget is served at '/')",
	);

	const location = readDataLocation(env, cwd, issues, warnings);
	if (location) {
		checkDataDir(
			location.dataDir,
			location.databasePath,
			legacyDataDir,
			issues,
		);
	}

	const betterAuthSecretFile = getTrimmedEnv(
		env,
		"OPENBUDGET_BETTER_AUTH_SECRET_FILE",
	);
	let betterAuthSecret: string | null = null;
	if (betterAuthSecretFile === undefined) {
		issues.push({
			variable: "OPENBUDGET_BETTER_AUTH_SECRET_FILE",
			message:
				"Required: the path of a file holding a random secret of at least 32 characters (`openssl rand -base64 48`).",
		});
	} else {
		betterAuthSecret = readSecretFromFile(
			"OPENBUDGET_BETTER_AUTH_SECRET_FILE",
			betterAuthSecretFile,
			{ minLength: MIN_CRYPTO_SECRET_LENGTH },
			issues,
		);
	}

	const google = readOAuthProvider(env, "GOOGLE", issues, warnings);
	const github = readOAuthProvider(env, "GITHUB", issues, warnings);

	const encryptionKey = readEncryptionKey(env, issues);
	const previousEncryptionKeys = readPreviousEncryptionKeys(
		env,
		getTrimmedEnv(env, "OPENBUDGET_ENCRYPTION_KEY_FILE") !== undefined,
		issues,
	);
	const bankSyncCronSecret = readOptionalSecret(
		env,
		"OPENBUDGET_BANK_SYNC_CRON_SECRET_FILE",
		{ minLength: MIN_CRYPTO_SECRET_LENGTH },
		issues,
	);

	const syncSchedulerEnabled = parseBoolean(
		"OPENBUDGET_SYNC_SCHEDULER_ENABLED",
		readSetting(
			env,
			"OPENBUDGET_SYNC_SCHEDULER_ENABLED",
			"SYNC_SCHEDULER_ENABLED",
			issues,
			warnings,
		),
		true,
		issues,
	);
	const scheduledTransactionTickIntervalMs = parseTickInterval(
		"OPENBUDGET_SCHEDULED_TRANSACTION_TICK_INTERVAL_MS",
		readSetting(
			env,
			"OPENBUDGET_SCHEDULED_TRANSACTION_TICK_INTERVAL_MS",
			"SCHEDULED_TRANSACTION_TICK_INTERVAL_MS",
			issues,
			warnings,
		),
		issues,
	);

	const apiRateLimitPerMin = parseRateLimit(
		"OPENBUDGET_API_RATE_LIMIT_PER_MIN",
		getTrimmedEnv(env, "OPENBUDGET_API_RATE_LIMIT_PER_MIN"),
		issues,
	);
	const apiCorsOrigins = parseOriginList(
		"OPENBUDGET_API_CORS_ORIGINS",
		getTrimmedEnv(env, "OPENBUDGET_API_CORS_ORIGINS"),
		issues,
	);

	const frankfurterBaseUrl = parseFrankfurterBaseUrl(
		"OPENBUDGET_FRANKFURTER_BASE_URL",
		readSetting(
			env,
			"OPENBUDGET_FRANKFURTER_BASE_URL",
			"FRANKFURTER_BASE_URL",
			issues,
			warnings,
		),
		issues,
	);

	const { attachments, s3SecretAccessKey } = readAttachmentConfig(env, issues);

	if (issues.length > 0 || !origin || !location || !betterAuthSecret) {
		throw new InstanceConfigError(issues);
	}

	return Object.freeze({
		origin,
		dataDir: location.dataDir,
		databasePath: location.databasePath,
		google: google.config,
		github: github.config,
		syncSchedulerEnabled,
		scheduledTransactionTickIntervalMs,
		apiRateLimitPerMin,
		apiCorsOrigins,
		frankfurterBaseUrl,
		attachments: Object.freeze(attachments),
		secrets: createSecretStore({
			betterAuthSecret,
			googleClientSecret: google.secret,
			githubClientSecret: github.secret,
			encryptionKey,
			previousEncryptionKeys,
			bankSyncCronSecret,
			s3SecretAccessKey,
		}),
		warnings: Object.freeze(warnings),
	});
}

/** The prefix every fail-closed startup error is printed with. */
export const STARTUP_ABORTED = "[openbudget] Startup aborted (fail-closed):";

// The server bundle carries this module in more than one chunk (SSR routes and Nitro
// plugins), so the loaded configuration is shared through a global, logged once.
const INSTANCE_CONFIG = Symbol.for("openbudget.instanceConfig");
const configHolder = globalThis as { [INSTANCE_CONFIG]?: AppConfig };

/**
 * This process's configuration, loaded from `process.env` on first use.
 * Deprecation warnings are logged once; an invalid configuration is logged
 * and thrown, so the server never runs on a partial one.
 */
export function getConfig(): AppConfig {
	const cached = configHolder[INSTANCE_CONFIG];
	if (cached) return cached;
	let config: AppConfig;
	try {
		config = loadConfig(process.env);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error(`${STARTUP_ABORTED}\n${message}`);
		throw error;
	}
	for (const warning of config.warnings) {
		console.warn(`[openbudget] ${warning}`);
	}
	configHolder[INSTANCE_CONFIG] = config;
	return config;
}
