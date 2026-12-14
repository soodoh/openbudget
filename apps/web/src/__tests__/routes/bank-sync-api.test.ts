import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BudgetRole } from "@/lib/contracts/common";
import { mockConfig } from "../test-config";
import { createTestDb } from "../test-utils";

const KEY = "q6iY8wF0r5bJ1m4v2Zs7Tn9cXeL3dKpQhRjUoGaWbEY=";
const budgetId = "budget-1";

describe("/api/budgets/$budgetId/bank-sync", () => {
	beforeEach(() => {
		vi.resetModules();
	});

	afterEach(() => {
		vi.doUnmock("@/server/config");
		vi.doUnmock("@/lib/auth-middleware");
		vi.doUnmock("@/db");
	});

	async function getOverview(role: BudgetRole): Promise<Response> {
		vi.doMock("@/db", () => ({ db: createTestDb() }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireBudgetAccess: vi.fn(async () => ({
				user: { id: "user-1" },
				budgetRole: role,
			})),
		}));
		const { Route } = await import(
			"@/routes/api/budgets/$budgetId/bank-sync/index"
		);
		const handlers = Route.options.server?.handlers;
		const handler =
			handlers && typeof handlers !== "function" ? handlers.GET : undefined;
		if (typeof handler !== "function") {
			throw new Error("Missing bank-sync GET handler");
		}
		const response = await handler({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/bank-sync`,
			),
			params: { budgetId },
		} as Parameters<typeof handler>[0]);
		if (!(response instanceof Response)) throw new Error("Expected Response");
		return response;
	}

	it("reports Bank Sync as disabled with setup instructions when the key is unset", async () => {
		mockConfig({ encryptionKey: null });

		const response = await getOverview("owner");

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			status: {
				enabled: false,
				reason: "missing_key",
				message: expect.stringContaining("OPENBUDGET_ENCRYPTION_KEY_FILE"),
			},
			permissions: { canConfigure: true, canSync: true },
			connections: [],
			links: [],
		});
	});

	it("reports an invalid key as disabled without echoing the key", async () => {
		const badKey = "correct horse battery staple";
		mockConfig({ encryptionKey: badKey });

		const response = await getOverview("owner");
		const text = await response.text();

		expect(response.status).toBe(200);
		expect(JSON.parse(text).status).toMatchObject({
			enabled: false,
			reason: "invalid_key",
		});
		expect(text).not.toContain(badKey);
	});

	it("reports Bank Sync as enabled without exposing key material", async () => {
		mockConfig({ encryptionKey: KEY });

		const response = await getOverview("owner");
		const text = await response.text();

		expect(JSON.parse(text).status).toEqual({ enabled: true });
		expect(text).not.toContain(KEY);
		expect(text).not.toContain(Buffer.from(KEY, "base64").toString("hex"));
	});

	it.each([
		["owner", { canConfigure: true, canSync: true }],
		["editor", { canConfigure: false, canSync: true }],
		["viewer", { canConfigure: false, canSync: false }],
	] as const)(
		"lets %s open Bank Sync with role-based permissions",
		async (role, permissions) => {
			mockConfig({ encryptionKey: KEY });

			const response = await getOverview(role);

			expect(response.status).toBe(200);
			expect((await response.json()).permissions).toEqual(permissions);
		},
	);

	it.each(["editor", "viewer"] as const)(
		"blocks %s from creating a Plaid Link token or reconnect session",
		async (role) => {
			mockConfig({ encryptionKey: KEY });
			const db = createTestDb();
			const schema = await import("@/db/schema");
			db.insert(schema.user)
				.values({ id: "user-1", name: "Owner", email: "o@example.com" })
				.run();
			db.insert(schema.budget)
				.values({ id: budgetId, name: "Home", createdBy: "user-1" })
				.run();
			vi.doMock("@/db", () => ({ db }));
			vi.doMock("@/lib/auth-middleware", () => ({
				requireBudgetAccess: vi.fn(async () => ({
					user: { id: "user-1" },
					budgetRole: role,
				})),
			}));

			const linkTokenRoute = await import(
				"@/routes/api/budgets/$budgetId/bank-sync/plaid.link-token"
			);
			const linkHandlers = linkTokenRoute.Route.options.server?.handlers;
			const postLinkToken =
				linkHandlers && typeof linkHandlers !== "function"
					? linkHandlers.POST
					: undefined;
			if (typeof postLinkToken !== "function") {
				throw new Error("Missing plaid.link-token POST handler");
			}
			const linkRes = (await postLinkToken({
				request: new Request(
					`http://localhost/api/budgets/${budgetId}/bank-sync/plaid/link-token`,
					{
						method: "POST",
						body: JSON.stringify({
							clientId: "cid",
							secret: "sec_never_echo",
							environment: "sandbox",
						}),
					},
				),
				params: { budgetId },
			} as Parameters<typeof postLinkToken>[0])) as Response;
			expect(linkRes.status).toBe(403);
			expect(await linkRes.text()).not.toContain("sec_never_echo");

			const reconnectSessionRoute = await import(
				"@/routes/api/budgets/$budgetId/bank-sync/connections/$connectionId.reconnect-session"
			);
			const recHandlers = reconnectSessionRoute.Route.options.server?.handlers;
			const postRecSession =
				recHandlers && typeof recHandlers !== "function"
					? recHandlers.POST
					: undefined;
			if (typeof postRecSession !== "function") {
				throw new Error("Missing reconnect-session POST handler");
			}
			const recRes = (await postRecSession({
				request: new Request(
					`http://localhost/api/budgets/${budgetId}/bank-sync/connections/c1/reconnect-session`,
					{ method: "POST" },
				),
				params: { budgetId, connectionId: "c1" },
			} as Parameters<typeof postRecSession>[0])) as Response;
			expect(recRes.status).toBe(403);
		},
	);

	it("returns non-secret Teller Update Mode metadata from reconnect-session for the Owner", async () => {
		mockConfig({ encryptionKey: KEY });
		const db = createTestDb();
		const schema = await import("@/db/schema");
		const { createVault } = await import("@/lib/crypto/vault");
		const vault = createVault({ key: KEY });
		const pemKey = [
			"-----BEGIN PRIVATE KEY-----",
			"MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgN3ZhdWx0LXNlY3JldC1rZXk=",
			"-----END PRIVATE KEY-----",
		].join("\n");
		const pemCert = [
			"-----BEGIN CERTIFICATE-----",
			"MIIBszCCAVmgAwIBAgIUbXRscy10ZXN0LWNlcnRpZmljYXRlMA0GCSqGSIb3DQEB",
			"-----END CERTIFICATE-----",
		].join("\n");
		db.insert(schema.user)
			.values({ id: "user-1", name: "Owner", email: "o@example.com" })
			.run();
		db.insert(schema.budget)
			.values({ id: budgetId, name: "Home", createdBy: "user-1" })
			.run();
		db.insert(schema.bankConnection)
			.values({
				id: "conn-teller",
				budgetId,
				provider: "teller",
				displayName: "Teller (Chase)",
				status: "reconnect_required",
				encryptedCredentials: vault.seal(
					JSON.stringify({
						applicationId: "app_owner_1",
						accessToken: "token_secret_123",
						enrollmentId: "enr_owner_1",
						environment: "development",
						certificate: pemCert,
						privateKey: pemKey,
					}),
				),
			})
			.run();
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireBudgetAccess: vi.fn(async () => ({
				user: { id: "user-1" },
				budgetRole: "owner",
			})),
		}));

		const { Route } = await import(
			"@/routes/api/budgets/$budgetId/bank-sync/connections/$connectionId.reconnect-session"
		);
		const handlers = Route.options.server?.handlers;
		const post =
			handlers && typeof handlers !== "function" ? handlers.POST : undefined;
		if (typeof post !== "function") {
			throw new Error("Missing reconnect-session POST handler");
		}
		const response = (await post({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/bank-sync/connections/conn-teller/reconnect-session`,
				{ method: "POST" },
			),
			params: { budgetId, connectionId: "conn-teller" },
		} as Parameters<typeof post>[0])) as Response;

		const text = await response.text();
		expect(response.status).toBe(200);
		expect(JSON.parse(text)).toEqual({
			provider: "teller",
			applicationId: "app_owner_1",
			environment: "development",
			enrollmentId: "enr_owner_1",
		});
		expect(text).not.toContain("token_secret_123");
		expect(text).not.toContain("N3ZhdWx0");
	});
});
