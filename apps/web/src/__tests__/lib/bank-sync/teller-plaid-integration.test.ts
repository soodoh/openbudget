import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { BankAccountLinkService } from "@/lib/bank-sync/account-link-service";
import { BankConnectionService } from "@/lib/bank-sync/bank-connection-service";
import {
	enterPendingTransaction,
	listPendingTransactions,
} from "@/lib/bank-sync/pending-transactions";
import { syncConnection } from "@/lib/bank-sync/sync-scheduler";
import { createVault, type Vault } from "@/lib/crypto/vault";
import type { LookupFn } from "@/lib/net/ssrf";
import { getBankSyncOverview } from "@/lib/services/bank-sync-service";
import { InvestmentService } from "@/lib/services/investment-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { testConfig } from "../../test-config";
import { createTestDb } from "../../test-utils";

vi.mock("@/server/config", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/server/config")>()),
	getConfig: () => testConfig(),
}));

const KEY = "q6iY8wF0r5bJ1m4v2Zs7Tn9cXeL3dKpQhRjUoGaWbEY=";
const NOW = new Date("2025-12-05T12:00:00Z");
const publicLookup: LookupFn = async () => [
	{ address: "93.184.215.14", family: 4 },
];

const CERT = [
	"-----BEGIN CERTIFICATE-----",
	"MIIBszCCAVmgAwIBAgIUbXRscy10ZXN0LWNlcnRpZmljYXRlMA0GCSqGSIb3DQEB",
	"-----END CERTIFICATE-----",
].join("\n");

const PRIVATE_KEY = [
	"-----BEGIN PRIVATE KEY-----",
	"MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgN3ZhdWx0LXNlY3JldC1rZXk=",
	"-----END PRIVATE KEY-----",
].join("\n");

const PLAID_CLIENT_ID = "plaid_client_abc";
const PLAID_SECRET = "plaid_secret_never_leak_xyz";
const PLAID_ACCESS_TOKEN = "access-sandbox-never-leak-789";

describe("Teller & BYO Plaid end-to-end sync pipeline and RBAC integration", () => {
	let db: ReturnType<typeof createTestDb>;
	let vault: Vault;
	let ledger: TransactionService;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(schema.budget)
			.values({ id: "budget", name: "Household", createdBy: "owner" })
			.run();
		vault = createVault({ key: KEY });
		ledger = new TransactionService(db);
	});

	it("Teller pipeline: resolves ID-changing pending -> posted transitions via ±7-day matcher, repairs MFA via Update Mode without re-uploading PEM key, and never leaks PEM material", async () => {
		let tellerTxFeed = [
			{
				id: "txn_teller_pending_1",
				account_id: "acc_teller_1",
				amount: "-42.50",
				date: "2025-12-02",
				description: "BLUE BOTTLE COFFEE",
				status: "pending",
				details: { counterparty: { name: "Blue Bottle" } },
			},
		];
		let mfaDisconnected = false;
		let activeToken = "token_teller_initial_secret";

		const fetchMock = vi.fn(
			async (pinnedUrl: string, init: BunFetchRequestInit) => {
				const url = new URL(pinnedUrl);
				url.host = new Headers(init.headers).get("host") ?? url.host;
				expect(init.tls).toMatchObject({ cert: CERT, key: PRIVATE_KEY });
				const auth = new Headers(init.headers).get("authorization");
				expect(auth).toBe(
					`Basic ${Buffer.from(`${activeToken}:`).toString("base64")}`,
				);
				if (mfaDisconnected) {
					return Response.json(
						{
							error: {
								code: "enrollment.disconnected.user_action.mfa_required",
								message: "User MFA is required.",
							},
						},
						{ status: 404 },
					);
				}
				if (url.pathname === "/accounts") {
					return Response.json([
						{
							id: "acc_teller_1",
							enrollment_id: "enr_teller_1",
							institution: { id: "chase", name: "Chase" },
							name: "Checking",
							type: "depository",
							currency: "USD",
							status: "open",
						},
					]);
				}
				if (url.pathname === "/accounts/acc_teller_1/balances") {
					return Response.json({
						account_id: "acc_teller_1",
						ledger: "957.50",
						available: "957.50",
					});
				}
				if (url.pathname === "/accounts/acc_teller_1/transactions") {
					return Response.json(tellerTxFeed);
				}
				return new Response("Not Found", { status: 404 });
			},
		);

		const providerDeps = { fetch: fetchMock, lookup: publicLookup };
		const connections = new BankConnectionService(db, {
			vault: () => vault,
			provider: providerDeps,
		});
		const links = new BankAccountLinkService(db, {
			vault: () => vault,
			providerDeps,
			now: () => NOW,
		});

		const connection = await connections.connect("budget", "owner", {
			provider: "teller",
			setupToken: JSON.stringify({
				applicationId: "app_12345",
				accessToken: activeToken,
				enrollmentId: "enr_teller_1",
				environment: "development",
				certificate: CERT,
				privateKey: PRIVATE_KEY,
			}),
		});

		const linked = await links.link("budget", connection.id, "owner", {
			links: [
				{
					externalAccountId: "acc_teller_1",
					target: { kind: "new", name: "Chase Checking", type: "checking" },
					syncStartDate: "2025-12-01",
				},
			],
		});
		const accountId = linked.links[0].accountId;

		// Pending Transaction is visible in Pending Transactions, not in ledger balance.
		const pendingList = listPendingTransactions(db, "budget", { now: NOW });
		expect(pendingList).toHaveLength(1);
		expect(pendingList[0]).toMatchObject({
			amount: -4_250,
			payeeName: "Blue Bottle",
		});

		// User promotes the Pending Transaction via Enter Now; next sync posts under a NEW Teller ID 2 days later.
		const entered = enterPendingTransaction(
			db,
			"budget",
			pendingList[0].id,
			"owner",
			{ now: NOW },
		);
		tellerTxFeed = [
			{
				id: "txn_teller_posted_new_99",
				account_id: "acc_teller_1",
				amount: "-42.50",
				date: "2025-12-04",
				description: "BLUE BOTTLE COFFEE #08",
				status: "posted",
				details: { counterparty: { name: "Blue Bottle" } },
			},
		];

		await syncConnection(db, connection.id, {
			clock: () => NOW,
			deps: { vault: () => vault, providerDeps },
		});

		expect(listPendingTransactions(db, "budget", { now: NOW })).toEqual([]);
		const normalRows = ledger
			.list("budget", { accountId })
			.transactions.filter((row) => row.entryKind === "normal");
		expect(normalRows).toHaveLength(1);
		expect(normalRows[0]).toMatchObject({
			id: entered.id,
			cleared: true,
			matchState: "matched",
			externalTransactionId: "txn_teller_posted_new_99",
		});

		// Disconnected MFA transitions to reconnect_required; Update Mode reconnect session never leaks cert/key/token.
		mfaDisconnected = true;
		await syncConnection(db, connection.id, {
			clock: () => NOW,
			deps: { vault: () => vault, providerDeps },
		});
		expect(connections.list("budget")[0].status).toBe("reconnect_required");

		const session = await connections.createReconnectSession(
			"budget",
			connection.id,
			"owner",
		);
		expect(session).toEqual({
			provider: "teller",
			applicationId: "app_12345",
			environment: "development",
			enrollmentId: "enr_teller_1",
		});
		const serialized = JSON.stringify([
			session,
			getBankSyncOverview(db, "budget", "owner", vault),
		]);
		expect(serialized).not.toContain("N3ZhdWx0");
		expect(serialized).not.toContain(PRIVATE_KEY);
		expect(serialized).not.toContain(CERT);
		expect(serialized).not.toContain(activeToken);

		// Repair via Teller Connect Update Mode (sending only repaired accessToken + enrollmentId, keeping saved PEM in vault).
		mfaDisconnected = false;
		activeToken = "token_teller_repaired_secret";
		const repaired = await connections.reconnect(
			"budget",
			connection.id,
			"owner",
			{
				setupToken: JSON.stringify({
					accessToken: activeToken,
					enrollmentId: "enr_teller_1",
				}),
			},
		);
		expect(repaired.status).toBe("active");
	});

	it("BYO Plaid pipeline: persists /transactions/sync cursor, resolves pending_transaction_id, applies unreconciled modified, guards reconciled rows, honors tombstones, and reconnects in Update Mode without duplicate history", async () => {
		let loginRequired = false;
		const syncCalls: (string | undefined)[] = [];

		const fetchMock = vi.fn(
			async (pinnedUrl: string, init: BunFetchRequestInit) => {
				const url = new URL(pinnedUrl);
				url.host = new Headers(init.headers).get("host") ?? url.host;
				const body = JSON.parse(String(init.body ?? "{}")) as Record<
					string,
					unknown
				>;

				if (url.pathname === "/link/token/create") {
					return Response.json({
						link_token: body.access_token
							? "link-sandbox-update-token"
							: "link-sandbox-init-token",
						expiration: "2026-12-13T15:00:00Z",
					});
				}
				if (url.pathname === "/item/public_token/exchange") {
					return Response.json({
						access_token: PLAID_ACCESS_TOKEN,
						item_id: "item_plaid_1",
					});
				}
				if (loginRequired) {
					return Response.json(
						{
							error_type: "ITEM_ERROR",
							error_code: "ITEM_LOGIN_REQUIRED",
							error_message: "the login details of this item have changed",
						},
						{ status: 400 },
					);
				}
				if (url.pathname === "/accounts/get") {
					return Response.json({
						accounts: [
							{
								account_id: "plaid_acc_1",
								name: "Plaid Checking",
								type: "depository",
								subtype: "checking",
								balances: {
									current: 1000.0,
									available: 950.0,
									iso_currency_code: "USD",
								},
							},
						],
					});
				}
				if (url.pathname === "/transactions/sync") {
					const cursor = body.cursor as string | undefined;
					syncCalls.push(cursor);
					if (!cursor) {
						return Response.json({
							accounts: [],
							added: [
								{
									transaction_id: "plaid_tx_reconciled",
									account_id: "plaid_acc_1",
									amount: 40.0,
									iso_currency_code: "USD",
									date: "2025-12-01",
									name: "ELECTRIC UTILITY",
									pending: false,
								},
								{
									transaction_id: "plaid_tx_unreconciled",
									account_id: "plaid_acc_1",
									amount: 20.0,
									iso_currency_code: "USD",
									date: "2025-12-02",
									name: "DINER",
									pending: false,
								},
								{
									transaction_id: "plaid_tx_to_delete",
									account_id: "plaid_acc_1",
									amount: 15.0,
									iso_currency_code: "USD",
									date: "2025-12-02",
									name: "SPAM CHARGE",
									pending: false,
								},
								{
									transaction_id: "plaid_pend_bistro",
									account_id: "plaid_acc_1",
									amount: 50.0,
									iso_currency_code: "USD",
									date: "2025-12-03",
									name: "BISTRO",
									pending: true,
								},
								{
									transaction_id: "plaid_pend_voided",
									account_id: "plaid_acc_1",
									amount: 1.0,
									iso_currency_code: "USD",
									date: "2025-12-03",
									name: "GAS AUTH HOLD",
									pending: true,
								},
							],
							modified: [],
							removed: [],
							next_cursor: "cursor-v1",
							has_more: false,
						});
					}
					if (cursor === "cursor-v1") {
						return Response.json({
							accounts: [],
							added: [
								{
									transaction_id: "plaid_posted_bistro",
									account_id: "plaid_acc_1",
									amount: 60.0, // Tip added on posting!
									iso_currency_code: "USD",
									date: "2025-12-04",
									name: "BISTRO POSTED",
									pending: false,
									pending_transaction_id: "plaid_pend_bistro",
								},
							],
							modified: [
								{
									transaction_id: "plaid_tx_reconciled",
									account_id: "plaid_acc_1",
									amount: 45.0, // Attempted mutation of reconciled row!
									iso_currency_code: "USD",
									date: "2025-12-01",
									name: "ELECTRIC UTILITY ADJ",
									pending: false,
								},
								{
									transaction_id: "plaid_tx_unreconciled",
									account_id: "plaid_acc_1",
									amount: 25.0, // Legitimate adjustment of unreconciled row!
									iso_currency_code: "USD",
									date: "2025-12-02",
									name: "DINER WITH TIP",
									pending: false,
								},
								{
									transaction_id: "plaid_tx_to_delete",
									account_id: "plaid_acc_1",
									amount: 15.0, // Tombstoned row must stay suppressed!
									iso_currency_code: "USD",
									date: "2025-12-02",
									name: "SPAM CHARGE",
									pending: false,
								},
							],
							removed: [
								{ transaction_id: "plaid_pend_bistro" },
								{ transaction_id: "plaid_pend_voided" },
							],
							next_cursor: "cursor-v2",
							has_more: false,
						});
					}
					return Response.json({
						accounts: [],
						added: [],
						modified: [],
						removed: [{ transaction_id: "plaid_tx_reconciled" }],
						next_cursor: "cursor-v3",
						has_more: false,
					});
				}
				return new Response("Not Found", { status: 404 });
			},
		);

		const providerDeps = { fetch: fetchMock, lookup: publicLookup };
		const connections = new BankConnectionService(db, {
			vault: () => vault,
			provider: providerDeps,
		});
		const links = new BankAccountLinkService(db, {
			vault: () => vault,
			providerDeps,
			now: () => NOW,
		});

		// RBAC: Editor and Viewer cannot create Link tokens or connect.
		for (const role of ["editor", "viewer"] as const) {
			await expect(
				connections.createPlaidLinkToken("budget", role, {
					clientId: PLAID_CLIENT_ID,
					secret: PLAID_SECRET,
					environment: "sandbox",
				}),
			).rejects.toMatchObject({ status: 403 });
		}

		const initToken = await connections.createPlaidLinkToken(
			"budget",
			"owner",
			{
				clientId: PLAID_CLIENT_ID,
				secret: PLAID_SECRET,
				environment: "sandbox",
			},
		);
		expect(initToken.linkToken).toBe("link-sandbox-init-token");

		const connection = await connections.connect("budget", "owner", {
			provider: "plaid",
			setupToken: JSON.stringify({
				clientId: PLAID_CLIENT_ID,
				secret: PLAID_SECRET,
				environment: "sandbox",
				publicToken: "public-sandbox-1",
				institutionName: "Chase",
			}),
		});

		// Link with a 200-day range: cursor provider executes ONE /transactions/sync batch, not 90-day chunks.
		const linked = await links.link("budget", connection.id, "owner", {
			links: [
				{
					externalAccountId: "plaid_acc_1",
					target: { kind: "new", name: "Plaid Checking", type: "checking" },
					syncStartDate: "2025-05-15",
				},
			],
		});
		const accountId = linked.links[0].accountId;
		expect(syncCalls).toEqual([undefined]);

		const storedAfterLink = db
			.select()
			.from(schema.bankConnection)
			.where(eq(schema.bankConnection.id, connection.id))
			.get();
		expect(storedAfterLink?.syncState).toEqual({
			cursors: { plaid_acc_1: "cursor-v1" },
		});
		expect(listPendingTransactions(db, "budget", { now: NOW })).toHaveLength(2);

		// Reconcile ONLY `plaid_tx_reconciled`, and delete `plaid_tx_to_delete` (writing a tombstone).
		const afterFirst = ledger.list("budget", { accountId }).transactions;
		const recRow = afterFirst.find(
			(row) => row.externalTransactionId === "plaid_tx_reconciled",
		);
		const delRow = afterFirst.find(
			(row) => row.externalTransactionId === "plaid_tx_to_delete",
		);
		if (!recRow || !delRow) throw new Error("Expected initial synced rows");

		db.update(schema.transaction)
			.set({ reconciled: true })
			.where(eq(schema.transaction.id, recRow.id))
			.run();
		ledger.delete("budget", delRow.id, "owner");

		// Sync 2 (incremental from cursor-v1 -> cursor-v2).
		await syncConnection(db, connection.id, {
			clock: () => NOW,
			deps: { vault: () => vault, providerDeps },
		});

		expect(syncCalls).toEqual([undefined, "cursor-v1"]);
		// Both Pending Transactions (the posted bistro one and the voided gas one) are gone!
		expect(listPendingTransactions(db, "budget", { now: NOW })).toEqual([]);

		const afterSecond = ledger
			.list("budget", { accountId })
			.transactions.filter((row) => row.entryKind === "normal");
		expect(
			afterSecond.find((r) => r.externalTransactionId === "plaid_tx_reconciled")
				?.amount,
		).toBe(-4_000); // Reconciled row stayed immutable!
		const modifiedUnreconciled = afterSecond.find(
			(r) => r.externalTransactionId === "plaid_tx_unreconciled",
		);
		expect(modifiedUnreconciled).toMatchObject({
			amount: -2_500,
			originalStatement: "DINER WITH TIP",
			reviewStatus: "needs_review",
		});
		const rawModifiedRow = db
			.select({ updatedAt: schema.transaction.updatedAt })
			.from(schema.transaction)
			.where(eq(schema.transaction.id, modifiedUnreconciled?.id ?? ""))
			.get();
		expect(rawModifiedRow?.updatedAt.getTime()).toBe(NOW.getTime());
		expect(
			afterSecond.find(
				(r) => r.externalTransactionId === "plaid_posted_bistro",
			),
		).toMatchObject({
			amount: -6_000,
			cleared: true,
		});
		expect(
			afterSecond.some((r) => r.externalTransactionId === "plaid_tx_to_delete"),
		).toBe(false); // Tombstone honored!
		expect(links.list("budget")[0].warnings).toMatchObject([
			{
				kind: "reconciled_changed",
				externalTransactionId: "plaid_tx_reconciled",
				amount: -4_000,
				providerAmount: -4_500,
			},
		]);

		// Simulate ITEM_LOGIN_REQUIRED -> Reconnect in Plaid Link Update Mode without losing cursor-v2!
		loginRequired = true;
		await syncConnection(db, connection.id, {
			clock: () => NOW,
			deps: { vault: () => vault, providerDeps },
		});
		expect(connections.list("budget")[0]).toMatchObject({
			status: "reconnect_required",
			lastError: expect.stringContaining("ITEM_LOGIN_REQUIRED"),
		});

		for (const role of ["editor", "viewer"] as const) {
			await expect(
				connections.createReconnectSession("budget", connection.id, role),
			).rejects.toMatchObject({ status: 403 });
		}

		loginRequired = false;
		const updateSession = await connections.createReconnectSession(
			"budget",
			connection.id,
			"owner",
		);
		expect(updateSession).toEqual({
			provider: "plaid",
			environment: "sandbox",
			linkToken: "link-sandbox-update-token",
			expiration: "2026-12-13T15:00:00Z",
		});

		const restored = await connections.reconnect(
			"budget",
			connection.id,
			"owner",
			{},
		);
		expect(restored.status).toBe("active");

		// Sync 3 resumes from cursor-v2 (not undefined!), and reconciled removal emits reconciled_removed warning.
		const countBeforeSync3 = afterSecond.length;
		await syncConnection(db, connection.id, {
			clock: () => NOW,
			deps: { vault: () => vault, providerDeps },
		});
		expect(syncCalls).toEqual([undefined, "cursor-v1", "cursor-v2"]);
		const afterThird = ledger
			.list("budget", { accountId })
			.transactions.filter((row) => row.entryKind === "normal");
		expect(afterThird).toHaveLength(countBeforeSync3);
		expect(links.list("budget")[0].warnings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					kind: "reconciled_removed",
					externalTransactionId: "plaid_tx_reconciled",
				}),
			]),
		);

		// Never leak Plaid secret or access token in any DTO or overview.
		const allJson = JSON.stringify([
			initToken,
			connection,
			updateSession,
			restored,
			getBankSyncOverview(db, "budget", "owner", vault),
		]);
		expect(allJson).not.toContain(PLAID_SECRET);
		expect(allJson).not.toContain(PLAID_ACCESS_TOKEN);
	});

	it("BYO Plaid multi-account cursor isolation: per-account Sync Now and later account linking never drop sibling account deltas", async () => {
		const fetchMock = vi.fn(
			async (pinnedUrl: string, init: BunFetchRequestInit) => {
				const url = new URL(pinnedUrl);
				url.host = new Headers(init.headers).get("host") ?? url.host;
				const body = JSON.parse(String(init.body ?? "{}")) as Record<
					string,
					unknown
				>;

				if (url.pathname === "/item/public_token/exchange") {
					return Response.json({
						access_token: PLAID_ACCESS_TOKEN,
						item_id: "item_multi_1",
					});
				}
				if (url.pathname === "/accounts/get") {
					return Response.json({
						accounts: [
							{
								account_id: "plaid_a",
								name: "Checking A",
								type: "depository",
								balances: { current: 500.0, iso_currency_code: "USD" },
							},
							{
								account_id: "plaid_b",
								name: "Savings B",
								type: "depository",
								balances: { current: 800.0, iso_currency_code: "USD" },
							},
						],
					});
				}
				if (url.pathname === "/transactions/sync") {
					const cursor = body.cursor as string | undefined;
					if (!cursor) {
						return Response.json({
							accounts: [],
							added: [
								{
									transaction_id: "tx_a_init",
									account_id: "plaid_a",
									amount: 10.0,
									iso_currency_code: "USD",
									date: "2025-12-01",
									name: "INIT A",
									pending: false,
								},
								{
									transaction_id: "tx_b_init",
									account_id: "plaid_b",
									amount: 20.0,
									iso_currency_code: "USD",
									date: "2025-12-01",
									name: "INIT B",
									pending: false,
								},
							],
							modified: [],
							removed: [],
							next_cursor: "c1",
							has_more: false,
						});
					}
					if (cursor === "c1") {
						return Response.json({
							accounts: [],
							added: [
								{
									transaction_id: "tx_a_delta",
									account_id: "plaid_a",
									amount: 15.0,
									iso_currency_code: "USD",
									date: "2025-12-02",
									name: "DELTA A",
									pending: false,
								},
								{
									transaction_id: "tx_b_delta",
									account_id: "plaid_b",
									amount: 25.0,
									iso_currency_code: "USD",
									date: "2025-12-02",
									name: "DELTA B",
									pending: false,
								},
							],
							modified: [],
							removed: [],
							next_cursor: "c2",
							has_more: false,
						});
					}
					return Response.json({
						accounts: [],
						added: [],
						modified: [],
						removed: [],
						next_cursor: "c2",
						has_more: false,
					});
				}
				return new Response("Not Found", { status: 404 });
			},
		);

		const providerDeps = { fetch: fetchMock, lookup: publicLookup };
		const connections = new BankConnectionService(db, {
			vault: () => vault,
			provider: providerDeps,
		});
		const links = new BankAccountLinkService(db, {
			vault: () => vault,
			providerDeps,
			now: () => NOW,
		});

		const connection = await connections.connect("budget", "owner", {
			provider: "plaid",
			setupToken: JSON.stringify({
				clientId: PLAID_CLIENT_ID,
				secret: PLAID_SECRET,
				environment: "sandbox",
				publicToken: "public-multi-1",
			}),
		});

		// Link Checking A first, then link Savings B afterwards.
		const linkedA = await links.link("budget", connection.id, "owner", {
			links: [
				{
					externalAccountId: "plaid_a",
					target: { kind: "new", name: "Checking A", type: "checking" },
					syncStartDate: "2025-12-01",
				},
			],
		});
		const linkedB = await links.link("budget", connection.id, "owner", {
			links: [
				{
					externalAccountId: "plaid_b",
					target: { kind: "new", name: "Savings B", type: "savings" },
					syncStartDate: "2025-12-01",
				},
			],
		});

		// Per-account sync on Checking A ONLY: must NOT drop Savings B's c1 -> c2 delta!
		await syncConnection(db, connection.id, {
			clock: () => NOW,
			deps: { vault: () => vault, providerDeps },
			linkIds: [linkedA.links[0].id],
		});

		const rowsBBeforeFullSync = ledger
			.list("budget", { accountId: linkedB.links[0].accountId })
			.transactions.filter((r) => r.entryKind === "normal");
		expect(rowsBBeforeFullSync.map((r) => r.externalTransactionId)).toEqual([
			"tx_b_init",
		]);

		// Next connection-wide sync picks up Savings B's c1 -> c2 delta (`tx_b_delta`)!
		await syncConnection(db, connection.id, {
			clock: () => NOW,
			deps: { vault: () => vault, providerDeps },
		});

		const rowsBAfterFullSync = ledger
			.list("budget", { accountId: linkedB.links[0].accountId })
			.transactions.filter((r) => r.entryKind === "normal");
		expect(rowsBAfterFullSync.map((r) => r.externalTransactionId)).toEqual(
			expect.arrayContaining(["tx_b_init", "tx_b_delta"]),
		);
	});

	it("opens Plaid credentials in BankConnectionService for investment holdings sync", async () => {
		const fetchMock = vi.fn(
			async (pinnedUrl: string, init: BunFetchRequestInit) => {
				const url = new URL(pinnedUrl);
				url.host = new Headers(init.headers).get("host") ?? url.host;
				if (url.pathname === "/item/public_token/exchange") {
					return Response.json({
						access_token: PLAID_ACCESS_TOKEN,
						item_id: "item_inv_1",
					});
				}
				if (url.pathname === "/accounts/get") {
					return Response.json({
						accounts: [
							{
								account_id: "inv_1",
								name: "Brokerage",
								type: "investment",
								subtype: "brokerage",
								balances: { current: 1000.0, iso_currency_code: "USD" },
							},
						],
					});
				}
				if (url.pathname === "/investments/holdings/get") {
					return Response.json({
						accounts: [
							{
								account_id: "inv_1",
								name: "Brokerage",
								type: "investment",
								subtype: "brokerage",
								balances: { current: 1000.0, iso_currency_code: "USD" },
							},
						],
						securities: [
							{
								security_id: "sec_1",
								ticker_symbol: "VTI",
								name: "Vanguard Total Stock Market ETF",
								type: "etf",
								iso_currency_code: "USD",
							},
						],
						holdings: [
							{
								account_id: "inv_1",
								security_id: "sec_1",
								quantity: 4,
								institution_price: 250.0,
								institution_value: 1000.0,
								cost_basis: 800.0,
								iso_currency_code: "USD",
							},
						],
					});
				}
				return new Response("Not Found", { status: 404 });
			},
		);

		const connections = new BankConnectionService(db, {
			vault: () => vault,
			provider: { fetch: fetchMock, lookup: publicLookup },
		});
		const connection = await connections.connect("budget", "owner", {
			provider: "plaid",
			setupToken: JSON.stringify({
				clientId: PLAID_CLIENT_ID,
				secret: PLAID_SECRET,
				environment: "sandbox",
				publicToken: "public-inv-1",
			}),
		});

		const holdings = await connections.fetchPlaidInvestmentsHoldings(
			"budget",
			connection.id,
			"editor",
			["inv_1"],
		);
		expect(holdings.holdings).toHaveLength(1);
		expect(holdings.holdings[0]).toMatchObject({
			symbol: "VTI",
			quantity: "4",
			institutionValue: 100_000,
		});
		await expect(
			connections.fetchPlaidInvestmentsHoldings(
				"budget",
				connection.id,
				"viewer",
			),
		).rejects.toMatchObject({ status: 403 });
	});

	it("BYO Plaid Holdings: a linked Investment Account syncs positions over HTTP, and Plaid errors map to connection health without touching them", async () => {
		let failure: Response | null = null;
		let btcQuantity = "0.123456789012345678";
		const account = {
			account_id: "inv_1",
			name: "Brokerage",
			type: "investment",
			subtype: "brokerage",
			balances: { current: 1650.0, iso_currency_code: "USD" },
		};
		const position = {
			account_id: "inv_1",
			iso_currency_code: "USD",
			institution_price_as_of: "2025-12-04",
		};
		const holdingsBody = () =>
			JSON.stringify({
				accounts: [account],
				securities: [
					{
						security_id: "vti",
						ticker_symbol: "VTI",
						name: "VTI",
						type: "etf",
					},
					{
						security_id: "btc",
						ticker_symbol: "BTC",
						name: "Bitcoin",
						type: "cryptocurrency",
					},
					{
						security_id: "usd",
						ticker_symbol: "CUR:USD",
						name: "U S Dollar",
						type: "cash",
						is_cash_equivalent: true,
					},
				],
				holdings: [
					{
						...position,
						security_id: "vti",
						quantity: 2.5,
						institution_price: 250.125,
						institution_value: 625.31,
						cost_basis: 550,
					},
					{
						...position,
						security_id: "btc",
						quantity: "BTC_QUANTITY",
						institution_price: 0.004,
						institution_value: 0,
						cost_basis: null,
					},
					{
						...position,
						security_id: "usd",
						quantity: 150,
						institution_price: 1,
						institution_value: 150,
						cost_basis: 150,
					},
				],
				// Sent as a raw JSON number: float64 can't hold these digits.
			}).replace('"BTC_QUANTITY"', btcQuantity);
		const fetchMock = vi.fn(async (pinnedUrl: string) => {
			switch (new URL(pinnedUrl).pathname) {
				case "/item/public_token/exchange":
					return Response.json({
						access_token: PLAID_ACCESS_TOKEN,
						item_id: "item_inv_1",
					});
				case "/accounts/get":
					return Response.json({ accounts: [account] });
				case "/investments/holdings/get":
					return failure?.clone() ?? new Response(holdingsBody());
				default:
					return new Response("Not Found", { status: 404 });
			}
		});
		const providerDeps = { fetch: fetchMock, lookup: publicLookup };
		const connections = new BankConnectionService(db, {
			vault: () => vault,
			provider: providerDeps,
		});
		const { id: connectionId } = await connections.connect("budget", "owner", {
			provider: "plaid",
			setupToken: JSON.stringify({
				clientId: PLAID_CLIENT_ID,
				secret: PLAID_SECRET,
				environment: "sandbox",
				publicToken: "public-inv-1",
			}),
		});
		const { links: linked } = await new BankAccountLinkService(db, {
			vault: () => vault,
			providerDeps,
			now: () => NOW,
		}).link("budget", connectionId, "owner", {
			links: [
				{
					externalAccountId: "inv_1",
					target: { kind: "new", name: "Brokerage", type: "inv_brokerage" },
				},
			],
		});
		const investments = new InvestmentService(db, { now: () => NOW });
		const detail = () =>
			investments.getAccountDetail("budget", linked[0].accountId);
		const sync = () =>
			syncConnection(db, connectionId, {
				clock: () => NOW,
				deps: { vault: () => vault, providerDeps },
			});

		const synced = await detail();
		expect(synced).toMatchObject({
			valuationMode: "holdings",
			cashSettlementBalance: 15_000,
			holdings: [
				{
					symbol: "BTC",
					assetClass: "crypto",
					quantity: "0.123456789012345678",
				},
				// 2.5 × $250.125 rounds once, at the end.
				{
					symbol: "VTI",
					quantity: "2.5",
					averageCostBasis: 22_000,
					marketValue: 62_531,
				},
			],
		});
		expect(synced.account.workingBalance).toBe(77_531);

		btcQuantity = "0.5";
		for (const { status, body, health } of [
			{
				status: 400,
				body: { error_type: "ITEM_ERROR", error_code: "ITEM_LOGIN_REQUIRED" },
				health: "reconnect_required",
			},
			{
				status: 400,
				body: { error_type: "ITEM_ERROR", error_code: "PRODUCT_NOT_READY" },
				health: "error",
			},
			{
				status: 400,
				body: {
					error_type: "ITEM_ERROR",
					error_code: "PRODUCTS_NOT_SUPPORTED",
				},
				health: "active",
			},
		]) {
			failure = Response.json(body, { status });
			await sync();
			expect(connections.list("budget")[0].status).toBe(health);
			expect(await detail()).toEqual(synced);
		}

		failure = null;
		await sync();
		expect((await detail()).holdings[0]).toMatchObject({
			id: synced.holdings[0].id,
			quantity: "0.5",
		});
	});
});
