import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { mockConfig } from "../test-config";
import { createTestDb } from "../test-utils";

const KEY = "q6iY8wF0r5bJ1m4v2Zs7Tn9cXeL3dKpQhRjUoGaWbEY=";
const ACCESS_URL = "https://demo:s3cret@bridge.example.com/simplefin";
const CLAIM_URL = "https://bridge.example.com/simplefin/claim/TOKEN";
const SETUP_TOKEN = Buffer.from(CLAIM_URL).toString("base64");
const budgetId = "budget-1";

type Handler = (ctx: {
	request: Request;
	params: Record<string, string>;
}) => Promise<Response>;

/**
 * Route handlers with mocked auth and a fake SimpleFIN bridge behind the
 * real provider: outbound HTTP goes through a stubbed global `fetch`, and DNS
 * through a mocked `node:dns/promises`, so nothing reaches the network.
 */
describe("Bank Connection routes", () => {
	let db: ReturnType<typeof createTestDb>;
	let role: BudgetRole;
	let accountsStatus: number;
	const consoleError = vi.spyOn(console, "error");

	beforeEach(() => {
		vi.resetModules();
		mockConfig({ encryptionKey: KEY });
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "user-1", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(schema.budget)
			.values({ id: budgetId, name: "Household", createdBy: "user-1" })
			.run();
		role = "owner";
		accountsStatus = 200;
		consoleError.mockClear();
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireBudgetAccess: vi.fn(async () => ({
				user: { id: "user-1" },
				budgetRole: role,
			})),
		}));
		vi.doMock("node:dns/promises", () => ({
			lookup: vi.fn(async () => [{ address: "93.184.215.14", family: 4 }]),
		}));
		vi.stubGlobal(
			"fetch",
			vi.fn(async (pinnedUrl: string, init: RequestInit) => {
				// Requests dial the checked address and name the bridge in Host.
				const requested = new URL(pinnedUrl);
				requested.host = new Headers(init.headers).get("host") ?? "";
				const url = requested.toString();
				if (init.method === "POST" && url === CLAIM_URL) {
					return new Response(ACCESS_URL);
				}
				if (url.startsWith("https://bridge.example.com/simplefin/accounts")) {
					if (accountsStatus !== 200) {
						return new Response("", { status: accountsStatus });
					}
					return Response.json({
						errlist: [{ code: "act.failed", msg: "Try again later" }],
						connections: [{ conn_id: "C", name: "First Bank" }],
						accounts: [
							{
								id: "A",
								name: "Checking",
								conn_id: "C",
								currency: "USD",
								balance: "10.00",
								"balance-date": 1764547200,
							},
						],
					});
				}
				throw new Error(`Unexpected request ${url}`);
			}),
		);
	});

	afterEach(() => {
		vi.doUnmock("@/server/config");
		vi.unstubAllGlobals();
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
		vi.doUnmock("node:dns/promises");
	});

	async function handler(
		path: string,
		method: "GET" | "POST" | "PATCH" | "DELETE",
	): Promise<Handler> {
		const modules: Record<string, () => Promise<{ Route: unknown }>> = {
			index: () => import("@/routes/api/budgets/$budgetId/bank-sync/index"),
			connections: () =>
				import("@/routes/api/budgets/$budgetId/bank-sync/connections/index"),
			connection: () =>
				import(
					"@/routes/api/budgets/$budgetId/bank-sync/connections/$connectionId"
				),
			reconnect: () =>
				import(
					"@/routes/api/budgets/$budgetId/bank-sync/connections/$connectionId.reconnect"
				),
			refresh: () =>
				import(
					"@/routes/api/budgets/$budgetId/bank-sync/connections/$connectionId.refresh"
				),
			links: () =>
				import(
					"@/routes/api/budgets/$budgetId/bank-sync/connections/$connectionId.links"
				),
			sync: () =>
				import(
					"@/routes/api/budgets/$budgetId/bank-sync/connections/$connectionId.sync"
				),
			link: () =>
				import(
					"@/routes/api/budgets/$budgetId/bank-sync/connections/$connectionId.links.$linkId"
				),
			syncLink: () =>
				import(
					"@/routes/api/budgets/$budgetId/bank-sync/connections/$connectionId.links.$linkId.sync"
				),
		};
		const { Route } = (await modules[path]()) as {
			Route: { options: { server: { handlers: Record<string, Handler> } } };
		};
		return Route.options.server.handlers[method];
	}

	async function call(
		path: string,
		method: "GET" | "POST" | "PATCH" | "DELETE",
		params: Record<string, string> = {},
		body?: unknown,
	) {
		const run = await handler(path, method);
		return run({
			request: new Request("http://localhost/api", {
				method,
				...(body === undefined
					? {}
					: {
							body: JSON.stringify(body),
							headers: { "content-type": "application/json" },
						}),
			}),
			params: { budgetId, ...params },
		});
	}

	const connect = (
		body: unknown = { provider: "simplefin", setupToken: SETUP_TOKEN },
	) => call("connections", "POST", {}, body);

	it("connects SimpleFIN and lists the connection without credentials", async () => {
		const created = await connect();
		const createdText = await created.text();
		const overview = await call("index", "GET");
		const overviewText = await overview.text();

		expect(created.status).toBe(201);
		expect(JSON.parse(overviewText).connections).toEqual([
			expect.objectContaining({
				status: "active",
				displayName: "SimpleFIN (bridge.example.com)",
				externalAccounts: [expect.objectContaining({ name: "Checking" })],
				providerErrors: [{ code: "act.failed", message: "Try again later" }],
			}),
		]);
		for (const text of [createdText, overviewText]) {
			expect(text).not.toContain("s3cret");
			expect(text).not.toContain(SETUP_TOKEN);
			expect(text).not.toContain("encryptedCredentials");
		}
		expect(JSON.stringify(consoleError.mock.calls)).not.toContain("s3cret");
	});

	it("rejects a missing Setup Token", async () => {
		const response = await connect({ provider: "simplefin", setupToken: " " });

		expect(response.status).toBe(400);
	});

	it.each(["editor", "viewer"] as const)(
		"lets only the Owner connect, not %s",
		async (actor) => {
			role = actor;

			const response = await connect();

			expect(response.status).toBe(403);
		},
	);

	it("reports Connect as unavailable when the encryption key is missing", async () => {
		mockConfig({ encryptionKey: null });

		const response = await connect();

		expect(response.status).toBe(503);
		expect(await response.json()).toMatchObject({
			status: "disabled",
			reason: "missing_key",
			error: expect.stringContaining("OPENBUDGET_ENCRYPTION_KEY_FILE"),
		});
	});

	it("marks the connection reconnect_required on an auth failure and restores it with Reconnect", async () => {
		const { id } = await (await connect()).json();
		accountsStatus = 403;
		role = "editor";

		const checked = await call("refresh", "POST", { connectionId: id });
		expect(checked.status).toBe(200);
		expect((await checked.json()).status).toBe("reconnect_required");

		role = "owner";
		accountsStatus = 200;
		const restored = await call(
			"reconnect",
			"POST",
			{ connectionId: id },
			{ setupToken: SETUP_TOKEN },
		);
		const restoredText = await restored.text();

		expect(restored.status).toBe(200);
		expect(JSON.parse(restoredText)).toMatchObject({ id, status: "active" });
		expect(restoredText).not.toContain("s3cret");
	});

	it("lets only the Owner map accounts, and Editor or Owner (not Viewer) Sync Now", async () => {
		const { id } = await (await connect()).json();
		const link = () =>
			call(
				"links",
				"POST",
				{ connectionId: id },
				{
					links: [
						{
							externalAccountId: "A",
							target: { kind: "new", name: "Checking", type: "checking" },
							syncStartDate: "2025-11-01",
						},
					],
				},
			);

		role = "editor";
		expect((await link()).status).toBe(403);

		role = "owner";
		const linked = await link();
		const linkedText = await linked.text();
		expect(linked.status).toBe(201);
		expect(JSON.parse(linkedText)).toMatchObject({
			links: [
				{
					externalAccountId: "A",
					accountName: "Checking",
					lastSyncedBalance: 1000,
				},
			],
			sync: { ok: true },
		});
		expect((await (await call("index", "GET")).json()).links).toEqual([
			expect.objectContaining({ externalAccountId: "A" }),
		]);

		role = "viewer";
		expect((await call("sync", "POST", { connectionId: id })).status).toBe(403);

		role = "editor";
		const synced = await call("sync", "POST", { connectionId: id });
		const syncedText = await synced.text();
		expect(synced.status).toBe(202);
		expect(JSON.parse(syncedText)).toMatchObject({
			connection: { id, status: "active", syncing: true },
			started: true,
		});
		for (const text of [linkedText, syncedText]) {
			expect(text).not.toContain("s3cret");
		}
	});

	it("answers a second Sync Now within 5 minutes, for the connection or one account, with 429 and Retry-After", async () => {
		const { id } = await (await connect()).json();
		const linked = await call(
			"links",
			"POST",
			{ connectionId: id },
			{
				links: [
					{
						externalAccountId: "A",
						target: { kind: "new", name: "Checking", type: "checking" },
						syncStartDate: "2025-11-01",
					},
				],
			},
		);
		const [{ id: linkId }] = (await linked.json()).links;

		role = "viewer";
		expect(
			(await call("syncLink", "POST", { connectionId: id, linkId })).status,
		).toBe(403);
		role = "editor";
		const first = await call("syncLink", "POST", { connectionId: id, linkId });
		const again = await call("sync", "POST", { connectionId: id });

		expect(first.status).toBe(202);
		expect(again.status).toBe(429);
		expect(again.headers.get("Retry-After")).toBe("300");
		expect(await again.json()).toEqual({
			error: "Sync Now is available again in 5 minutes.",
			retryAfterSeconds: 300,
		});
	});

	it("disconnects for the Owner only", async () => {
		const { id } = await (await connect()).json();
		role = "editor";
		expect(
			(await call("connection", "DELETE", { connectionId: id })).status,
		).toBe(403);

		role = "owner";
		const response = await call("connection", "DELETE", { connectionId: id });

		expect(response.status).toBe(200);
		expect((await (await call("index", "GET")).json()).connections).toEqual([]);
	});

	it("changes the sync frequency for the Owner only", async () => {
		const { id } = await (await connect()).json();
		const change = (syncIntervalMinutes: number) =>
			call(
				"connection",
				"PATCH",
				{ connectionId: id },
				{ syncIntervalMinutes },
			);

		role = "editor";
		const editor = await change(720);
		role = "owner";
		const invalid = await change(1);
		const owner = await change(720);

		expect([editor.status, invalid.status, owner.status]).toEqual([
			403, 400, 200,
		]);
		expect(await owner.json()).toMatchObject({ id, syncIntervalMinutes: 720 });
	});

	it("links a Tracking Account as Balance Only and lets only the Owner change its Sync Mode", async () => {
		const { id } = await (await connect()).json();
		const linked = await call(
			"links",
			"POST",
			{ connectionId: id },
			{
				links: [
					{
						externalAccountId: "A",
						target: { kind: "new", name: "Car", type: "vehicle" },
					},
				],
			},
		);
		const [link] = (await linked.json()).links;
		expect(link.syncMode).toBe("balance_only");
		const change = (syncMode: string) =>
			call(
				"link",
				"PATCH",
				{ connectionId: id, linkId: link.id },
				{ syncMode },
			);

		role = "editor";
		const editor = await change("transactions_and_balance");
		role = "owner";
		const invalid = await change("everything");
		const owner = await change("transactions_and_balance");

		expect([editor.status, invalid.status, owner.status]).toEqual([
			403, 400, 200,
		]);
		expect(await owner.json()).toMatchObject({
			id: link.id,
			syncMode: "transactions_and_balance",
		});
	});

	it("rejects Balance Only for a Budget Account with 422", async () => {
		const { id } = await (await connect()).json();
		const linked = await call(
			"links",
			"POST",
			{ connectionId: id },
			{
				links: [
					{
						externalAccountId: "A",
						target: { kind: "new", name: "Checking", type: "checking" },
						syncMode: "balance_only",
					},
				],
			},
		);

		expect(linked.status).toBe(422);
		expect(await linked.json()).toMatchObject({
			error: expect.stringContaining("Tracking Accounts"),
		});
	});
});
