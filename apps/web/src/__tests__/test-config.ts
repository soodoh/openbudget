import { vi } from "vitest";
import {
	type AppConfig,
	type AttachmentConfig,
	createSecretStore,
	DEFAULT_ATTACHMENT_MAX_BYTES,
	DEFAULT_ATTACHMENT_MAX_PER_TRANSACTION,
} from "@/server/config";

export interface TestConfigOverrides {
	encryptionKey?: string | null;
	previousEncryptionKeys?: readonly string[];
	bankSyncCronSecret?: string | null;
	s3SecretAccessKey?: string | null;
	syncSchedulerEnabled?: boolean;
	apiRateLimitPerMin?: number;
	apiCorsOrigins?: readonly string[];
	dataDir?: string;
	attachments?: Partial<AttachmentConfig>;
}

/** An instance configuration built in memory: no env, no secret files. */
export function testConfig(overrides: TestConfigOverrides = {}): AppConfig {
	return {
		origin: "http://localhost:3000",
		dataDir: overrides.dataDir ?? "/tmp/openbudget-test",
		databasePath: ":memory:",
		google: null,
		github: null,
		syncSchedulerEnabled: overrides.syncSchedulerEnabled ?? true,
		scheduledTransactionTickIntervalMs: 0,
		apiRateLimitPerMin: overrides.apiRateLimitPerMin ?? 300,
		apiCorsOrigins: overrides.apiCorsOrigins ?? [],
		attachments: {
			storageDriver: "local",
			maxBytes: DEFAULT_ATTACHMENT_MAX_BYTES,
			maxPerTransaction: DEFAULT_ATTACHMENT_MAX_PER_TRANSACTION,
			...overrides.attachments,
		},
		secrets: createSecretStore({
			betterAuthSecret: "test-better-auth-secret-0123456789abcdef",
			googleClientSecret: null,
			githubClientSecret: null,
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
