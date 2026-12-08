import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { BankConnectionService } from "@/lib/bank-sync/bank-connection-service";
import { createVault, type Vault } from "@/lib/crypto/vault";
import type { LookupFn } from "@/lib/net/ssrf";
import { getBankSyncOverview } from "@/lib/services/bank-sync-service";
import { ServiceError } from "@/lib/services/payee-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../../test-utils";

const KEY = "q6iY8wF0r5bJ1m4v2Zs7Tn9cXeL3dKpQhRjUoGaWbEY=";
const ACCESS_URL = "https://demo:s3cret@bridge.example.com/simplefin";
const NEW_ACCESS_URL = "https://demo:n3wsecret@bridge.example.com/simplefin";
const claimUrl = (token: string) =>
	`https://bridge.example.com/simplefin/claim/${token}`;
const setupToken = (token: string) =>
	Buffer.from(claimUrl(token)).toString("base64");

const publicLookup: LookupFn = async () => [
	{ address: "93.184.215.14", family: 4 },
];

const accountSet = {
	errlist: [
		{
			code: "con.auth",
			msg: "First Bank needs you to sign in again.",
			conn_id: "CON-1",
		},
	],
	connections: [
		{
			conn_id: "CON-1",
			name: "First Bank",
			org_id: "ORG-1",
			sfin_url: "https://bridge.example.com/simplefin",
		},
	],
	accounts: [
		{
			id: "ACT-1",
			name: "Everyday Checking",
			conn_id: "CON-1",
			currency: "USD",
			balance: "1234.56",
			"balance-date": 1764547200,
		},
	],
};

/** A fake SimpleFIN bridge: claims tokens once, then serves `/accounts`. */
function fakeBridge() {
	const claims = new Map([
		[claimUrl("FIRST"), ACCESS_URL],
		[claimUrl("SECOND"), NEW_ACCESS_URL],
	]);
	const bridge = {
		validCredentials: new Set([ACCESS_URL, NEW_ACCESS_URL]),
		accountsResponse: (): Response => Response.json(accountSet),
		fetch: vi.fn(async (pinnedUrl: string, init: RequestInit) => {
			// Requests reach the checked address; the bridge reads its name from Host.
			const url = new URL(pinnedUrl);
			url.host = new Headers(init.headers).get("host") ?? url.host;
			if (init.method === "POST") {
				const access = claims.get(url.toString());
				if (!access) return new Response("", { status: 403 });
				claims.delete(url.toString());
				return new Response(access);
			}
			const auth = new Headers(init.headers).get("authorization") ?? "";
			const [user, pass] = Buffer.from(auth.replace("Basic ", ""), "base64")
				.toString()
				.split(":");
			const used = `https://${user}:${pass}@bridge.example.com/simplefin`;
			if (!bridge.validCredentials.has(used)) {
				return new Response("", { status: 403 });
			}
			return bridge.accountsResponse();
		}),
	};
	return bridge;
}

describe("BankConnectionService", () => {
	let db: ReturnType<typeof createTestDb>;
	let vault: Vault;
	let bridge: ReturnType<typeof fakeBridge>;
	let service: BankConnectionService;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(schema.budget)
			.values({ id: "budget", name: "Household", createdBy: "owner" })
			.run();
		db.insert(schema.budget)
			.values({ id: "other", name: "Other", createdBy: "owner" })
			.run();
		vault = createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY });
		bridge = fakeBridge();
		service = new BankConnectionService(db, {
			vault: () => vault,
			provider: { fetch: bridge.fetch, lookup: publicLookup },
		});
	});

	const connectFirst = () =>
		service.connect("budget", "owner", {
			provider: "simplefin",
			setupToken: setupToken("FIRST"),
		});

	async function serviceError(action: () => unknown): Promise<ServiceError> {
		try {
			await action();
		} catch (error) {
			if (error instanceof ServiceError) return error;
			throw error;
		}
		throw new Error("Expected a ServiceError");
	}

	describe("connect", () => {
		it("stores the Access URL only in the vault and lists the reported accounts and errlist", async () => {
			const connection = await connectFirst();

			expect(connection).toMatchObject({
				provider: "simplefin",
				displayName: "SimpleFIN (bridge.example.com)",
				status: "active",
				lastError: null,
				externalAccounts: [
					{
						externalAccountId: "ACT-1",
						name: "Everyday Checking",
						institution: "First Bank",
						currency: "USD",
						balance: 123456,
						balanceDate: "2025-12-01",
					},
				],
				providerErrors: [
					{
						code: "con.auth",
						message: "First Bank needs you to sign in again.",
					},
				],
			});
			const row = db
				.select()
				.from(schema.bankConnection)
				.where(eq(schema.bankConnection.id, connection.id))
				.get();
			expect(row?.encryptedCredentials).not.toContain("s3cret");
			expect(vault.open(row?.encryptedCredentials ?? "")).toBe(ACCESS_URL);
		});

		it("never returns credentials or sync state to the client", async () => {
			const connection = await connectFirst();
			const overview = getBankSyncOverview(db, "budget", "owner", vault);

			const json = JSON.stringify([connection, overview]);
			expect(json).not.toContain("s3cret");
			expect(json).not.toContain("encryptedCredentials");
			expect(json).not.toContain("syncState");
			expect(overview.connections).toEqual([connection]);
		});

		it("lists only this Budget's Bank Connections", async () => {
			await connectFirst();

			expect(
				getBankSyncOverview(db, "other", "owner", vault).connections,
			).toEqual([]);
		});

		it.each(["editor", "viewer"] as const)("refuses %s", async (role) => {
			const error = await serviceError(() =>
				service.connect("budget", role, {
					provider: "simplefin",
					setupToken: setupToken("FIRST"),
				}),
			);

			expect(error.status).toBe(403);
			expect(bridge.fetch).not.toHaveBeenCalled();
		});

		it("is unavailable with setup instructions when the encryption key is missing", async () => {
			vault = createVault({});

			const error = await serviceError(connectFirst);

			expect(error.status).toBe(503);
			expect(error.message).toContain("OPENBUDGET_ENCRYPTION_KEY");
			expect(bridge.fetch).not.toHaveBeenCalled();
		});

		it("rejects a used Setup Token without creating a connection", async () => {
			await connectFirst();

			const error = await serviceError(connectFirst);

			expect(error.status).toBe(422);
			expect(error.message).toMatch(/already been used/);
			expect(service.list("budget")).toHaveLength(1);
		});

		it("rejects a Setup Token for a private-network bridge", async () => {
			service = new BankConnectionService(db, {
				vault: () => vault,
				provider: {
					fetch: bridge.fetch,
					lookup: async () => [{ address: "192.168.1.5", family: 4 }],
				},
			});

			const error = await serviceError(connectFirst);

			expect(error.status).toBe(422);
			expect(bridge.fetch).not.toHaveBeenCalled();
			expect(service.list("budget")).toEqual([]);
		});

		it("keeps the claimed connection, in error, when the first accounts fetch fails", async () => {
			bridge.accountsResponse = () => new Response("", { status: 500 });

			const connection = await connectFirst();

			expect(connection.status).toBe("error");
			expect(connection.lastError).toMatch(/unavailable/);
			expect(connection.lastError).not.toContain("s3cret");
		});
	});

	describe("health check and Reconnect", () => {
		it("sets reconnect_required when the provider rejects the saved credentials", async () => {
			const connection = await connectFirst();
			bridge.validCredentials.delete(ACCESS_URL);

			const checked = await service.refresh("budget", connection.id, "editor");

			expect(checked.status).toBe("reconnect_required");
			expect(checked.lastError).toMatch(/Reconnect/);
			expect(service.list("budget")[0].status).toBe("reconnect_required");
		});

		it("does not let a viewer run the health check", async () => {
			const connection = await connectFirst();

			const error = await serviceError(() =>
				service.refresh("budget", connection.id, "viewer"),
			);

			expect(error.status).toBe(403);
		});

		it("restores active on the same connection with a new Setup Token", async () => {
			const connection = await connectFirst();
			db.update(schema.bankConnection)
				.set({ syncState: { cursor: "kept" } })
				.where(eq(schema.bankConnection.id, connection.id))
				.run();
			bridge.validCredentials.delete(ACCESS_URL);
			await service.refresh("budget", connection.id, "owner");

			const restored = await service.reconnect(
				"budget",
				connection.id,
				"owner",
				{ setupToken: setupToken("SECOND") },
			);

			expect(restored).toMatchObject({
				id: connection.id,
				status: "active",
				lastError: null,
			});
			expect(service.list("budget").map((c) => c.id)).toEqual([connection.id]);
			const row = db
				.select()
				.from(schema.bankConnection)
				.where(eq(schema.bankConnection.id, connection.id))
				.get();
			expect(vault.open(row?.encryptedCredentials ?? "")).toBe(NEW_ACCESS_URL);
			expect(row?.syncState).toEqual({ cursor: "kept" });
		});

		it.each(["editor", "viewer"] as const)(
			"refuses Reconnect for %s",
			async (role) => {
				const connection = await connectFirst();

				const error = await serviceError(() =>
					service.reconnect("budget", connection.id, role, {
						setupToken: setupToken("SECOND"),
					}),
				);

				expect(error.status).toBe(403);
			},
		);

		it("cannot reconnect another Budget's connection", async () => {
			const connection = await connectFirst();

			const error = await serviceError(() =>
				service.reconnect("other", connection.id, "owner", {
					setupToken: setupToken("SECOND"),
				}),
			);

			expect(error.status).toBe(404);
		});
	});

	describe("disconnect", () => {
		it("removes the connection and leaves existing transactions untouched", async () => {
			const connection = await connectFirst();
			db.insert(schema.financialAccount)
				.values({
					id: "checking",
					budgetId: "budget",
					name: "Checking",
					type: "checking",
				})
				.run();
			const ledger = new TransactionService(db);
			const kept = ledger.create("budget", {
				accountId: "checking",
				date: "2025-11-30",
				amount: -3329,
				cleared: true,
			});
			const before = ledger.getById("budget", kept.id);

			service.disconnect("budget", connection.id, "owner");

			expect(service.list("budget")).toEqual([]);
			expect(ledger.getById("budget", kept.id)).toEqual(before);
		});

		it.each(["editor", "viewer"] as const)("refuses %s", async (role) => {
			const connection = await connectFirst();

			const error = await serviceError(() =>
				service.disconnect("budget", connection.id, role),
			);

			expect(error.status).toBe(403);
			expect(service.list("budget")).toHaveLength(1);
		});

		it("cannot disconnect another Budget's connection", async () => {
			const connection = await connectFirst();

			const error = await serviceError(() =>
				service.disconnect("other", connection.id, "owner"),
			);

			expect(error.status).toBe(404);
			expect(service.list("budget")).toHaveLength(1);
		});
	});
});
