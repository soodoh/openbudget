import { vi } from "vitest";
import {
	type AppConfig,
	type AttachmentConfig,
	type AttachmentStorageConfig,
	createSecretStore,
	DEFAULT_ATTACHMENT_MAX_BYTES,
	DEFAULT_ATTACHMENT_MAX_PER_TRANSACTION,
	DEFAULT_ATTACHMENT_ORPHAN_SWEEP_GRACE_MS,
	DEFAULT_ATTACHMENT_ORPHAN_SWEEP_INTERVAL_MS,
	DEFAULT_FRANKFURTER_BASE_URL,
} from "@/server/config";

export interface TestConfigOverrides {
	encryptionKey?: string | null;
	previousEncryptionKeys?: readonly string[];
	bankSyncCronSecret?: string | null;
	s3SecretAccessKey?: string | null;
	syncSchedulerEnabled?: boolean;
	apiRateLimitPerMin?: number;
	apiCorsOrigins?: readonly string[];
	frankfurterBaseUrl?: string;
	dataDir?: string;
	google?: TestOAuthProvider;
	github?: TestOAuthProvider;
	attachments?: Pick<
		Partial<AttachmentConfig>,
		| "maxBytes"
		| "maxPerTransaction"
		| "orphanSweepIntervalMs"
		| "orphanSweepGraceMs"
	> &
		(AttachmentStorageConfig | { storageDriver?: undefined });
}

/** A configured sign-in provider: both halves, as `loadConfig` requires. */
interface TestOAuthProvider {
	clientId: string;
	clientSecret: string;
}

/** An instance configuration built in memory: no env, no secret files. */
export function testConfig(overrides: TestConfigOverrides = {}): AppConfig {
	const chosen = overrides.attachments;
	const storage: AttachmentStorageConfig =
		chosen?.storageDriver === "s3"
			? { storageDriver: "s3", s3: chosen.s3 }
			: { storageDriver: "local" };
	return {
		origin: "http://localhost:3000",
		dataDir: overrides.dataDir ?? "/tmp/openbudget-test",
		databasePath: ":memory:",
		google: overrides.google ? { clientId: overrides.google.clientId } : null,
		github: overrides.github ? { clientId: overrides.github.clientId } : null,
		syncSchedulerEnabled: overrides.syncSchedulerEnabled ?? true,
		scheduledTransactionTickIntervalMs: 0,
		apiRateLimitPerMin: overrides.apiRateLimitPerMin ?? 300,
		apiCorsOrigins: overrides.apiCorsOrigins ?? [],
		frankfurterBaseUrl:
			overrides.frankfurterBaseUrl ?? DEFAULT_FRANKFURTER_BASE_URL,
		attachments: {
			...storage,
			maxBytes: overrides.attachments?.maxBytes ?? DEFAULT_ATTACHMENT_MAX_BYTES,
			maxPerTransaction:
				overrides.attachments?.maxPerTransaction ??
				DEFAULT_ATTACHMENT_MAX_PER_TRANSACTION,
			orphanSweepIntervalMs:
				overrides.attachments?.orphanSweepIntervalMs ??
				DEFAULT_ATTACHMENT_ORPHAN_SWEEP_INTERVAL_MS,
			orphanSweepGraceMs:
				overrides.attachments?.orphanSweepGraceMs ??
				DEFAULT_ATTACHMENT_ORPHAN_SWEEP_GRACE_MS,
		},
		secrets: createSecretStore({
			betterAuthSecret: "test-better-auth-secret-0123456789abcdef",
			googleClientSecret: overrides.google?.clientSecret ?? null,
			githubClientSecret: overrides.github?.clientSecret ?? null,
			encryptionKey: overrides.encryptionKey ?? null,
			previousEncryptionKeys: overrides.previousEncryptionKeys ?? [],
			bankSyncCronSecret: overrides.bankSyncCronSecret ?? null,
			s3SecretAccessKey: overrides.s3SecretAccessKey ?? null,
		}),
		warnings: [],
	};
}

/**
 * Makes `getConfig()` return `testConfig(overrides)` for modules imported after
 * this call; pair it with `vi.resetModules()` and `vi.doUnmock("@/server/config")`.
 */
export function mockConfig(overrides: TestConfigOverrides = {}): void {
	vi.doMock("@/server/config", async (importOriginal) => ({
		...(await importOriginal<typeof import("@/server/config")>()),
		getConfig: () => testConfig(overrides),
	}));
}
