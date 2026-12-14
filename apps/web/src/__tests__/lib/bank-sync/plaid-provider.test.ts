import { describe, expect, it, vi } from "vitest";
import {
	getBankSyncProvider,
	isBankSyncProviderAvailable,
} from "@/lib/bank-sync/providers";
import {
	createPlaidLinkToken,
	createPlaidProvider,
} from "@/lib/bank-sync/providers/plaid";
import { BankSyncProviderError } from "@/lib/bank-sync/types";
import type { LookupFn } from "@/lib/net/ssrf";

const CLIENT_ID = "plaid_client_id_abc";
const SECRET = "plaid_super_s3cr3t_key_999";
const PUBLIC_TOKEN = "public-sandbox-token-123";
const ACCESS_TOKEN = "access-sandbox-secret-token-456";
const ITEM_ID = "item_sandbox_789";

const publicLookup: LookupFn = async () => [
	{ address: "93.184.215.14", family: 4 },
];

type FetchCall = [string, BunFetchRequestInit];

function requestedUrl([pinnedUrl, init]: FetchCall): URL {
	const url = new URL(pinnedUrl);
	expect(url.hostname).toBe("93.184.215.14");
	url.host = new Headers(init.headers).get("host") ?? url.host;
	return url;
}

function requestBody([, init]: FetchCall): Record<string, unknown> {
	return JSON.parse(String(init.body ?? "{}"));
}

function makeSetupInput(overrides: Record<string, unknown> = {}): string {
	return JSON.stringify({
		clientId: CLIENT_ID,
		secret: SECRET,
		environment: "sandbox",
		publicToken: PUBLIC_TOKEN,
		institutionName: "Royal Bank",
		...overrides,
	});
}

function harness(
	respond: (
		url: URL,
		body: Record<string, unknown>,
		init: BunFetchRequestInit,
	) => Response | Promise<Response>,
	lookup: LookupFn = publicLookup,
) {
	const fetch = vi.fn(async (pinnedUrl: string, init: BunFetchRequestInit) => {
		const url = requestedUrl([pinnedUrl, init]);
		const body = requestBody([pinnedUrl, init]);
		return respond(url, body, init);
	});
	const deps = { fetch, lookup };
	return {
		fetch,
		deps,
		plaid: getBankSyncProvider("plaid", deps),
	};
}

describe("BYO Plaid Link token creation and public token exchange", () => {
	it("registers plaid as an available Bank Sync provider", () => {
		expect(isBankSyncProviderAvailable("plaid")).toBe(true);
	});

	it("creates an initial Plaid Link token for US/CA transactions with optional investments", async () => {
		const { fetch, deps } = harness((url, body, init) => {
			expect(url.toString()).toBe(
				"https://sandbox.plaid.com/link/token/create",
			);
			expect(new Headers(init.headers).get("plaid-version")).toBe("2020-09-14");
			expect(body).toMatchObject({
				client_id: CLIENT_ID,
				secret: SECRET,
				client_name: "OpenBudget",
				language: "en",
				country_codes: ["US", "CA"],
				user: { client_user_id: "budget-1" },
				products: ["transactions"],
				optional_products: ["investments"],
			});
			expect(body).not.toHaveProperty("access_token");
			return Response.json({
				link_token: "link-sandbox-initial-1",
				expiration: "2026-12-13T12:00:00Z",
				request_id: "req-1",
			});
		});

		const token = await createPlaidLinkToken(
			{
				mode: "initial",
				clientId: CLIENT_ID,
				secret: SECRET,
				environment: "sandbox",
				clientUserId: "budget-1",
			},
			deps,
		);

		expect(token).toEqual({
			linkToken: "link-sandbox-initial-1",
			expiration: "2026-12-13T12:00:00Z",
		});
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it("retries initial /link/token/create once without optional_products when Plaid rejects investments with INVALID_PRODUCT", async () => {
		const payloads: Record<string, unknown>[] = [];
		const { fetch, deps } = harness((_url, body) => {
			payloads.push(body);
			if (body.optional_products) {
				return Response.json(
					{
						error_type: "INVALID_INPUT",
						error_code: "INVALID_PRODUCT",
						error_message:
							'client is not authorized to access the following products: ["investments"]',
					},
					{ status: 400 },
				);
			}
			return Response.json({
				link_token: "link-transactions-only-1",
				expiration: "2026-12-13T12:00:00Z",
			});
		});

		const token = await createPlaidLinkToken(
			{
				mode: "initial",
				clientId: CLIENT_ID,
				secret: SECRET,
				environment: "production",
				clientUserId: "budget-1",
			},
			deps,
		);

		expect(token).toEqual({
			linkToken: "link-transactions-only-1",
			expiration: "2026-12-13T12:00:00Z",
		});
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(payloads[0]).toHaveProperty("optional_products", ["investments"]);
		expect(payloads[1]).not.toHaveProperty("optional_products");
		expect(payloads[1]).toHaveProperty("products", ["transactions"]);
	});

	it("creates an Update Mode Plaid Link token on production using access_token without products", async () => {
		const { deps } = harness((url, body) => {
			expect(url.toString()).toBe(
				"https://production.plaid.com/link/token/create",
			);
			expect(body).toMatchObject({
				client_id: CLIENT_ID,
				secret: SECRET,
				access_token: ACCESS_TOKEN,
				user: { client_user_id: "budget-1" },
			});
			expect(body).not.toHaveProperty("products");
			expect(body).not.toHaveProperty("optional_products");
			return Response.json({
				link_token: "link-production-update-1",
				expiration: "2026-12-13T12:30:00Z",
				request_id: "req-2",
			});
		});

		const token = await createPlaidLinkToken(
			{
				mode: "update",
				clientId: CLIENT_ID,
				secret: SECRET,
				environment: "production",
				accessToken: ACCESS_TOKEN,
				clientUserId: "budget-1",
			},
			deps,
		);

		expect(token).toEqual({
			linkToken: "link-production-update-1",
			expiration: "2026-12-13T12:30:00Z",
		});
	});

	it("exchanges public_token for access_token and item_id and returns vault credentials", async () => {
		const { plaid } = harness((url, body) => {
			expect(url.toString()).toBe(
				"https://sandbox.plaid.com/item/public_token/exchange",
			);
			expect(body).toEqual({
				client_id: CLIENT_ID,
				secret: SECRET,
				public_token: PUBLIC_TOKEN,
			});
			return Response.json({
				access_token: ACCESS_TOKEN,
				item_id: ITEM_ID,
				request_id: "req-3",
			});
		});

		const connected = await plaid.connect(makeSetupInput());

		expect(connected.displayName).toBe("Plaid (Royal Bank)");
		expect(JSON.parse(connected.credentials)).toEqual({
			clientId: CLIENT_ID,
			secret: SECRET,
			environment: "sandbox",
			accessToken: ACCESS_TOKEN,
			itemId: ITEM_ID,
			institutionName: "Royal Bank",
		});
	});

	it("rejects invalid BYO Plaid API keys without echoing the secret", async () => {
		const { plaid } = harness(() =>
			Response.json(
				{
					error_type: "INVALID_INPUT",
					error_code: "INVALID_API_KEYS",
					error_message: `invalid secret ${SECRET}`,
				},
				{ status: 400 },
			),
		);

		const error = await plaid.connect(makeSetupInput()).catch((e) => e);

		expect(error).toBeInstanceOf(BankSyncProviderError);
		expect(error.kind).toBe("setup");
		expect(error.message).not.toContain(SECRET);
		expect(error.message).not.toContain(PUBLIC_TOKEN);
	});
});

describe("BYO Plaid /transactions/sync cursor pagination and sign normalization", () => {
	const storedCredentials = JSON.stringify({
		clientId: CLIENT_ID,
		secret: SECRET,
		environment: "sandbox",
		accessToken: ACCESS_TOKEN,
		itemId: ITEM_ID,
		institutionName: "Royal Bank",
	});

	const plaidAccounts = [
		{
			account_id: "plaid_chk_1",
			name: "Everyday Chequing",
			type: "depository",
			subtype: "checking",
			balances: {
				current: 2450.75,
				available: 2400.0,
				iso_currency_code: "CAD",
				unofficial_currency_code: null,
			},
		},
		{
			account_id: "plaid_cc_1",
			name: "Visa Infinite",
			type: "credit",
			subtype: "credit card",
			balances: {
				current: 615.4,
				available: 9384.6,
				iso_currency_code: "CAD",
				unofficial_currency_code: null,
			},
		},
		{
			account_id: "plaid_inv_1",
			name: "TFSA Direct Investing",
			type: "investment",
			subtype: "tfsa",
			balances: {
				current: 18500.0,
				available: 500.0,
				iso_currency_code: "CAD",
				unofficial_currency_code: null,
			},
		},
	];

	it("calls only /accounts/get when balancesOnly is true and preserves syncState cursor", async () => {
		const { plaid, fetch } = harness((url, body) => {
			expect(url.pathname).toBe("/accounts/get");
			expect(body).toEqual({
				client_id: CLIENT_ID,
				secret: SECRET,
				access_token: ACCESS_TOKEN,
			});
			return Response.json({ accounts: plaidAccounts, request_id: "req-acc" });
		});

		const result = await plaid.fetch({
			credentials: storedCredentials,
			syncState: { cursor: "cursor-existing" },
			balancesOnly: true,
			window: { start: "2025-12-01", end: "2025-12-05" },
		});

		expect(fetch).toHaveBeenCalledTimes(1);
		expect(result.nextSyncState).toEqual({ cursor: "cursor-existing" });
		expect(result.transactions).toEqual([]);
		expect(result.accounts).toEqual([
			{
				externalAccountId: "plaid_chk_1",
				name: "Everyday Chequing",
				institution: "Royal Bank",
				currency: "CAD",
				balance: 245_075,
				availableBalance: 240_000,
				balanceDate: "2025-12-05",
			},
			{
				externalAccountId: "plaid_cc_1",
				name: "Visa Infinite",
				institution: "Royal Bank",
				currency: "CAD",
				balance: -61_540,
				availableBalance: 938_460,
				balanceDate: "2025-12-05",
			},
			{
				externalAccountId: "plaid_inv_1",
				name: "TFSA Direct Investing",
				institution: "Royal Bank",
				currency: "CAD",
				balance: 1_850_000,
				availableBalance: 50_000,
				balanceDate: "2025-12-05",
			},
		]);
		expect(plaid.maxWindowDays).toBeUndefined();
	});

	it("loops /transactions/sync across has_more pages, maps added/modified/removed + pending_transaction_id, and persists final next_cursor", async () => {
		const cursorsSeen: (string | undefined)[] = [];
		const { plaid } = harness((url, body) => {
			if (url.pathname === "/accounts/get") {
				return Response.json({ accounts: plaidAccounts });
			}
			expect(url.pathname).toBe("/transactions/sync");
			expect(body.options).toEqual({ include_original_description: true });
			const cursor = body.cursor as string | undefined;
			cursorsSeen.push(cursor);

			if (!cursor) {
				return Response.json({
					accounts: [plaidAccounts[0], plaidAccounts[1]],
					added: [
						{
							transaction_id: "tx_pend_drop",
							account_id: "plaid_chk_1",
							amount: 10.0,
							iso_currency_code: "CAD",
							date: "2025-12-01",
							name: "TEMP HOLD",
							original_description: "TEMP AUTH HOLD",
							merchant_name: null,
							pending: true,
							pending_transaction_id: null,
						},
						{
							transaction_id: "tx_posted_tip",
							account_id: "plaid_cc_1",
							amount: 60.0,
							iso_currency_code: "CAD",
							date: "2025-12-03",
							name: "BISTRO MTL",
							original_description: "SQ *BISTRO MONTREAL #44",
							merchant_name: "Bistro Montreal",
							pending: false,
							pending_transaction_id: "tx_prior_pending_50",
						},
					],
					modified: [],
					removed: [{ transaction_id: "tx_prior_pending_50" }],
					next_cursor: "cursor-page-1",
					has_more: true,
				});
			}
			return Response.json({
				accounts: [plaidAccounts[0], plaidAccounts[1]],
				added: [
					{
						transaction_id: "tx_paycheck",
						account_id: "plaid_chk_1",
						amount: -3200.5,
						iso_currency_code: "CAD",
						date: "2025-12-04",
						name: "DIRECT DEPOSIT ACME",
						original_description: "PAYROLL DIRECT DEP ACME INC",
						merchant_name: "Acme Inc",
						pending: false,
						pending_transaction_id: null,
					},
				],
				modified: [
					{
						transaction_id: "tx_existing_mod",
						account_id: "plaid_chk_1",
						amount: 45.25,
						iso_currency_code: "CAD",
						date: "2025-12-02",
						name: "GROCERY STORE",
						original_description: "METRO GROCERY #108",
						merchant_name: "Metro",
						pending: false,
						pending_transaction_id: null,
					},
				],
				removed: [
					{ transaction_id: "tx_pend_drop" },
					{ transaction_id: "tx_reconciled_old" },
				],
				next_cursor: "cursor-final-2",
				has_more: false,
			});
		});

		const result = await plaid.fetch({
			credentials: storedCredentials,
			syncState: null,
		});

		expect(cursorsSeen).toEqual([undefined, "cursor-page-1"]);
		expect(result.nextSyncState).toEqual({ cursor: "cursor-final-2" });
		expect(result.accounts).toHaveLength(3);
		expect(result.transactions).toEqual([
			{
				externalTransactionId: "tx_posted_tip",
				externalAccountId: "plaid_cc_1",
				date: "2025-12-03",
				amount: -6_000,
				originalStatement: "SQ *BISTRO MONTREAL #44",
				payeeName: "Bistro Montreal",
				memo: null,
				pending: false,
				pendingExternalTransactionId: "tx_prior_pending_50",
			},
			{
				externalTransactionId: "tx_paycheck",
				externalAccountId: "plaid_chk_1",
				date: "2025-12-04",
				amount: 320_050,
				originalStatement: "PAYROLL DIRECT DEP ACME INC",
				payeeName: "Acme Inc",
				memo: null,
				pending: false,
				pendingExternalTransactionId: null,
			},
			{
				externalTransactionId: "tx_existing_mod",
				externalAccountId: "plaid_chk_1",
				date: "2025-12-02",
				amount: -4_525,
				originalStatement: "METRO GROCERY #108",
				payeeName: "Metro",
				memo: null,
				pending: false,
				pendingExternalTransactionId: null,
				modified: true,
			},
		]);
		expect(result.removedExternalTransactionIds).toEqual([
			"tx_prior_pending_50",
			"tx_pend_drop",
			"tx_reconciled_old",
		]);
	});

	it("restarts pagination from the initial cursor on TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION", async () => {
		let attemptsOnPage2 = 0;
		const cursorsSeen: (string | undefined)[] = [];
		const { plaid } = harness((url, body) => {
			if (url.pathname === "/accounts/get") {
				return Response.json({ accounts: [plaidAccounts[0]] });
			}
			const cursor = body.cursor as string | undefined;
			cursorsSeen.push(cursor);
			if (cursor === "cursor-start") {
				return Response.json({
					accounts: [plaidAccounts[0]],
					added: [
						{
							transaction_id:
								attemptsOnPage2 === 0 ? "tx_stale_attempt" : "tx_clean_attempt",
							account_id: "plaid_chk_1",
							amount: 15.0,
							iso_currency_code: "CAD",
							date: "2025-12-04",
							name: "CAFE",
							pending: false,
						},
					],
					modified: [],
					removed: [],
					next_cursor: "cursor-mid",
					has_more: true,
				});
			}
			attemptsOnPage2 += 1;
			if (attemptsOnPage2 === 1) {
				return Response.json(
					{
						error_type: "TRANSACTIONS_ERROR",
						error_code: "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION",
						error_message: "Underlying data mutated during pagination",
					},
					{ status: 400 },
				);
			}
			return Response.json({
				accounts: [plaidAccounts[0]],
				added: [],
				modified: [],
				removed: [],
				next_cursor: "cursor-done",
				has_more: false,
			});
		});

		const result = await plaid.fetch({
			credentials: storedCredentials,
			syncState: { cursor: "cursor-start" },
		});

		expect(cursorsSeen).toEqual([
			"cursor-start",
			"cursor-mid",
			"cursor-start",
			"cursor-mid",
		]);
		expect(result.transactions.map((row) => row.externalTransactionId)).toEqual(
			["tx_clean_attempt"],
		);
		expect(result.nextSyncState).toEqual({ cursor: "cursor-done" });
	});

	it("flags ITEM_LOGIN_REQUIRED as an auth failure for Plaid Link Update Mode without leaking secrets", async () => {
		const { plaid } = harness(() =>
			Response.json(
				{
					error_type: "ITEM_ERROR",
					error_code: "ITEM_LOGIN_REQUIRED",
					error_message: `login required for ${ACCESS_TOKEN} / ${SECRET}`,
				},
				{ status: 400 },
			),
		);

		const error = await plaid
			.fetch({
				credentials: storedCredentials,
				syncState: { cursor: "cursor-1" },
			})
			.catch((e) => e);

		expect(error).toBeInstanceOf(BankSyncProviderError);
		expect(error.kind).toBe("auth");
		expect(error.message).toContain("ITEM_LOGIN_REQUIRED");
		expect(error.message).not.toContain(SECRET);
		expect(error.message).not.toContain(ACCESS_TOKEN);
	});

	it("preserves legacy { cursor } for unrequested sibling accounts when migrating to { cursors } during a subset sync", async () => {
		const cursorsSeen: (string | undefined)[] = [];
		const { plaid } = harness((url, body) => {
			if (url.pathname === "/accounts/get") {
				return Response.json({
					accounts: [plaidAccounts[0], plaidAccounts[1]],
				});
			}
			const cursor = body.cursor as string | undefined;
			cursorsSeen.push(cursor);
			return Response.json({
				accounts: [plaidAccounts[0], plaidAccounts[1]],
				added: [],
				modified: [],
				removed: [],
				next_cursor: cursor === "cursor-legacy-1" ? "cursor-v2" : "cursor-v3",
				has_more: false,
			});
		});

		// Subset sync on plaid_chk_1 only from legacy { cursor: "cursor-legacy-1" }
		const first = await plaid.fetch({
			credentials: storedCredentials,
			syncState: { cursor: "cursor-legacy-1" },
			transactionAccountIds: ["plaid_chk_1"],
		});

		// Follow-up subset sync on sibling plaid_cc_1 must resume from "cursor-legacy-1", never ""
		await plaid.fetch({
			credentials: storedCredentials,
			syncState: first.nextSyncState,
			transactionAccountIds: ["plaid_cc_1"],
		});

		expect(cursorsSeen).toEqual(["cursor-legacy-1", "cursor-legacy-1"]);
	});

	it("scopes removed transactions by RemovedTransaction.account_id across cursor groups so backfilling from empty cursor does not replay sibling removals", async () => {
		const { plaid } = harness((url, body) => {
			if (url.pathname === "/accounts/get") {
				return Response.json({
					accounts: [plaidAccounts[0], plaidAccounts[1]],
				});
			}
			const cursor = body.cursor as string | undefined;
			if (!cursor) {
				return Response.json({
					accounts: [plaidAccounts[0], plaidAccounts[1]],
					added: [],
					modified: [],
					removed: [
						{
							transaction_id: "tx_removed_sibling_chk",
							account_id: "plaid_chk_1",
						},
						{
							transaction_id: "tx_removed_own_cc",
							account_id: "plaid_cc_1",
						},
					],
					next_cursor: "cursor-v2",
					has_more: false,
				});
			}
			return Response.json({
				accounts: [plaidAccounts[0], plaidAccounts[1]],
				added: [],
				modified: [],
				removed: [],
				next_cursor: "cursor-v2",
				has_more: false,
			});
		});

		const result = await plaid.fetch({
			credentials: storedCredentials,
			syncState: { cursors: { plaid_chk_1: "cursor-v2" } },
			transactionAccountIds: ["plaid_chk_1", "plaid_cc_1"],
		});

		expect(result.removedExternalTransactionIds).toEqual(["tx_removed_own_cc"]);
	});

	it.each([
		["empty next_cursor", ""],
		["unchanged next_cursor", "cursor-stuck"],
	])(
		"guards against has_more: true with %s without looping endlessly",
		async (_label, badNextCursor) => {
			const { plaid, fetch } = harness((url) => {
				if (url.pathname === "/accounts/get") {
					return Response.json({ accounts: [plaidAccounts[0]] });
				}
				return Response.json({
					accounts: [plaidAccounts[0]],
					added: [],
					modified: [],
					removed: [],
					next_cursor: badNextCursor,
					has_more: true,
				});
			});

			const error = await plaid
				.fetch({
					credentials: storedCredentials,
					syncState: { cursor: "cursor-stuck" },
				})
				.catch((e) => e);

			expect(error).toBeInstanceOf(BankSyncProviderError);
			expect(error.kind).toBe("provider");
			// 1 /accounts/get + 1 /transactions/sync
			expect(fetch).toHaveBeenCalledTimes(2);
		},
	);

	it("preserves and advances per-account cursors on unscoped fetches instead of replaying from empty or clobbering cursors", async () => {
		const cursorsSeen: (string | undefined)[] = [];
		const { plaid } = harness((url, body) => {
			if (url.pathname === "/accounts/get") {
				return Response.json({
					accounts: [plaidAccounts[0], plaidAccounts[1]],
				});
			}
			const cursor = body.cursor as string | undefined;
			cursorsSeen.push(cursor);
			if (cursor === "c1") {
				return Response.json({
					accounts: [plaidAccounts[0], plaidAccounts[1]],
					added: [
						{
							transaction_id: "tx_chk_delta",
							account_id: "plaid_chk_1",
							amount: 12.0,
							iso_currency_code: "CAD",
							date: "2025-12-04",
							name: "CHK DELTA",
							pending: false,
						},
						{
							transaction_id: "tx_cc_already_synced",
							account_id: "plaid_cc_1",
							amount: 30.0,
							iso_currency_code: "CAD",
							date: "2025-12-04",
							name: "CC ALREADY SYNCED",
							pending: false,
						},
					],
					modified: [],
					removed: [],
					next_cursor: "c3",
					has_more: false,
				});
			}
			return Response.json({
				accounts: [plaidAccounts[0], plaidAccounts[1]],
				added: [
					{
						transaction_id: "tx_cc_delta",
						account_id: "plaid_cc_1",
						amount: 45.0,
						iso_currency_code: "CAD",
						date: "2025-12-05",
						name: "CC NEW DELTA",
						pending: false,
					},
				],
				modified: [],
				removed: [],
				next_cursor: "c3",
				has_more: false,
			});
		});

		const result = await plaid.fetch({
			credentials: storedCredentials,
			syncState: {
				cursor: "c_old_stale",
				cursors: { plaid_chk_1: "c1", plaid_cc_1: "c2" },
			},
		});

		expect(cursorsSeen).toEqual(["c1", "c2"]);
		expect(result.transactions.map((row) => row.externalTransactionId)).toEqual(
			["tx_chk_delta", "tx_cc_delta"],
		);
		expect(result.nextSyncState).toEqual({
			cursors: {
				plaid_chk_1: "c3",
				plaid_cc_1: "c3",
			},
		});
	});

	it.each([
		[
			"credit card with available credit limit",
			{
				account_id: "plaid_cc_null_current",
				name: "Visa Infinite",
				type: "credit",
				subtype: "credit card",
				balances: {
					current: null,
					available: 9500.0,
					iso_currency_code: "CAD",
					unofficial_currency_code: null,
				},
			},
		],
		[
			"loan with missing current and null available",
			{
				account_id: "plaid_loan_null_current",
				name: "Auto Loan",
				type: "loan",
				subtype: "auto",
				balances: {
					current: null,
					available: null,
					iso_currency_code: "CAD",
					unofficial_currency_code: null,
				},
			},
		],
	])(
		"rejects %s when current is null instead of negating available credit or defaulting to 0, while ignoring unlinked accounts outside externalAccountIds",
		async (_label, badLiabilityAccount) => {
			const depositoryNullCurrent = {
				...plaidAccounts[0],
				balances: {
					...plaidAccounts[0].balances,
					current: null,
					available: 2400.0,
				},
			};
			const accountsWithNullLiability = [
				depositoryNullCurrent,
				badLiabilityAccount,
			];
			const { plaid } = harness((url) => {
				if (url.pathname === "/accounts/get") {
					return Response.json({ accounts: accountsWithNullLiability });
				}
				return Response.json({
					accounts: accountsWithNullLiability,
					added: [
						{
							transaction_id: "tx_chk_ok",
							account_id: "plaid_chk_1",
							amount: 18.5,
							iso_currency_code: "CAD",
							date: "2025-12-05",
							name: "BAKERY",
							pending: false,
						},
					],
					modified: [],
					removed: [],
					next_cursor: "cursor-ok",
					has_more: false,
				});
			});

			// Unlinked credit/loan account with current: null does not break linked checking syncs (balancesOnly or full sync), and depository accounts still fall back to available cash.
			const scopedBalances = await plaid.fetch({
				credentials: storedCredentials,
				syncState: null,
				balancesOnly: true,
				externalAccountIds: ["plaid_chk_1"],
			});
			expect(scopedBalances.accounts).toMatchObject([
				{
					externalAccountId: "plaid_chk_1",
					balance: 240_000,
					availableBalance: 240_000,
				},
			]);

			const scopedSync = await plaid.fetch({
				credentials: storedCredentials,
				syncState: { cursor: "cursor-prev" },
				externalAccountIds: ["plaid_chk_1"],
			});
			expect(scopedSync.accounts).toMatchObject([
				{
					externalAccountId: "plaid_chk_1",
					balance: 240_000,
					availableBalance: 240_000,
				},
			]);
			expect(
				scopedSync.transactions.map((t) => t.externalTransactionId),
			).toEqual(["tx_chk_ok"]);

			// Requesting the credit/loan account itself rejects missing current with a provider error.
			for (const balancesOnly of [true, false]) {
				const error = await plaid
					.fetch({
						credentials: storedCredentials,
						syncState: null,
						balancesOnly,
						externalAccountIds: [badLiabilityAccount.account_id],
					})
					.catch((e) => e);
				expect(error).toBeInstanceOf(BankSyncProviderError);
				expect(error.kind).toBe("provider");
				expect(error.message).toMatch(/current balance/i);
			}
		},
	);
});

describe("BYO Plaid /investments/holdings/get normalized output", () => {
	const storedCredentials = JSON.stringify({
		clientId: CLIENT_ID,
		secret: SECRET,
		environment: "sandbox",
		accessToken: ACCESS_TOKEN,
		itemId: ITEM_ID,
		institutionName: "Fidelity",
	});

	const holdingsRawBody = `{
		"accounts": [
			{
				"account_id": "inv_brk_1",
				"name": "Individual Brokerage",
				"type": "investment",
				"subtype": "brokerage",
				"balances": {
					"current": 15842.34,
					"available": 350.0,
					"iso_currency_code": "USD",
					"unofficial_currency_code": null
				}
			},
			{
				"account_id": "inv_ira_2",
				"name": "Roth IRA",
				"type": "investment",
				"subtype": "roth",
				"balances": {
					"current": 5500.0,
					"available": 500.0,
					"iso_currency_code": "USD",
					"unofficial_currency_code": null
				}
			}
		],
		"securities": [
			{
				"security_id": "sec_vti",
				"ticker_symbol": "VTI",
				"name": "Vanguard Total Stock Market ETF",
				"type": "etf",
				"is_cash_equivalent": false,
				"close_price": 280.5,
				"close_price_as_of": "2025-12-04",
				"iso_currency_code": "USD",
				"unofficial_currency_code": null
			},
			{
				"security_id": "sec_shop_ca",
				"ticker_symbol": "SHOP.TO",
				"name": "Shopify Inc",
				"type": "equity",
				"is_cash_equivalent": false,
				"close_price": 148.2,
				"close_price_as_of": "2025-12-04",
				"iso_currency_code": "CAD",
				"unofficial_currency_code": null
			},
			{
				"security_id": "sec_eth",
				"ticker_symbol": "ETH",
				"name": "Ethereum",
				"type": "cryptocurrency",
				"is_cash_equivalent": false,
				"close_price": 3800.0,
				"close_price_as_of": "2025-12-05",
				"iso_currency_code": "USD",
				"unofficial_currency_code": null
			},
			{
				"security_id": "sec_spaxx",
				"ticker_symbol": "SPAXX",
				"name": "Fidelity Government Money Market",
				"type": "cash",
				"is_cash_equivalent": true,
				"close_price": 1.0,
				"close_price_as_of": "2025-12-05",
				"iso_currency_code": "USD",
				"unofficial_currency_code": null
			},
			{
				"security_id": "sec_cur_usd",
				"ticker_symbol": "CUR:USD",
				"name": "U S Dollar",
				"type": "cash",
				"is_cash_equivalent": true,
				"close_price": 1.0,
				"close_price_as_of": "2025-12-05",
				"iso_currency_code": "USD",
				"unofficial_currency_code": null
			}
		],
		"holdings": [
			{
				"account_id": "inv_brk_1",
				"security_id": "sec_vti",
				"quantity": 42.125,
				"institution_price": 281.0,
				"institution_price_as_of": "2025-12-05",
				"institution_value": 11837.13,
				"cost_basis": 8425.0,
				"iso_currency_code": "USD",
				"unofficial_currency_code": null
			},
			{
				"account_id": "inv_brk_1",
				"security_id": "sec_shop_ca",
				"quantity": 10,
				"institution_price": 148.2,
				"institution_price_as_of": "2025-12-04",
				"institution_value": 1482.0,
				"cost_basis": null,
				"iso_currency_code": "CAD",
				"unofficial_currency_code": null
			},
			{
				"account_id": "inv_brk_1",
				"security_id": "sec_eth",
				"quantity": 12.345678901234567891,
				"institution_price": 3800.0,
				"institution_price_as_of": "2025-12-05",
				"institution_value": 1.22,
				"cost_basis": 0.99,
				"iso_currency_code": "USD",
				"unofficial_currency_code": null
			},
			{
				"account_id": "inv_brk_1",
				"security_id": "sec_spaxx",
				"quantity": 1200,
				"institution_price": 1.0,
				"institution_price_as_of": "2025-12-05",
				"institution_value": 1200.0,
				"cost_basis": 1200.0,
				"iso_currency_code": "USD",
				"unofficial_currency_code": null
			},
			{
				"account_id": "inv_brk_1",
				"security_id": "sec_cur_usd",
				"quantity": 350,
				"institution_price": 1.0,
				"institution_price_as_of": "2025-12-05",
				"institution_value": 350.0,
				"cost_basis": 350.0,
				"iso_currency_code": "USD",
				"unofficial_currency_code": null
			},
			{
				"account_id": "inv_ira_2",
				"security_id": "sec_vti",
				"quantity": 17.793594,
				"institution_price": 281.0,
				"institution_price_as_of": "2025-12-05",
				"institution_value": 5000.0,
				"cost_basis": 4000.0,
				"iso_currency_code": "USD",
				"unofficial_currency_code": null
			}
		],
		"request_id": "req-holdings-1"
	}`;

	it("normalizes Holdings, lossless high-precision decimal quantities, cost basis, asset classes, and non-double-counted cashSettlementBalance", async () => {
		const { deps } = harness((url, body) => {
			expect(url.pathname).toBe("/investments/holdings/get");
			expect(body).toEqual({
				client_id: CLIENT_ID,
				secret: SECRET,
				access_token: ACCESS_TOKEN,
				options: { account_ids: ["inv_brk_1", "inv_ira_2"] },
			});
			return new Response(holdingsRawBody, {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		});
		const plaid = createPlaidProvider(deps);

		const result = await plaid.fetchInvestmentsHoldings({
			credentials: storedCredentials,
			externalAccountIds: ["inv_brk_1", "inv_ira_2"],
		});

		expect(result.accounts).toEqual([
			{
				externalAccountId: "inv_brk_1",
				name: "Individual Brokerage",
				type: "investment",
				subtype: "brokerage",
				currency: "USD",
				balance: 1_584_234,
				// Synthetic CUR:USD ($350) goes into cashSettlementBalance; SPAXX ($1,200) stays a cash_equiv Holding without double-counting.
				cashSettlementBalance: 35_000,
			},
			{
				externalAccountId: "inv_ira_2",
				name: "Roth IRA",
				type: "investment",
				subtype: "roth",
				currency: "USD",
				balance: 550_000,
				// No CUR:USD holding: uninvested cash ($5,500 - $5,000 VTI = $500) is inferred cleanly.
				cashSettlementBalance: 50_000,
			},
		]);
		expect(result.holdings).toEqual([
			{
				externalHoldingId: "inv_brk_1:sec_vti",
				externalAccountId: "inv_brk_1",
				securityId: "sec_vti",
				symbol: "VTI",
				name: "Vanguard Total Stock Market ETF",
				securityType: "etf",
				assetClass: "us_equity",
				isCashEquivalent: false,
				quantity: "42.125",
				quoteCurrency: "USD",
				institutionPrice: 28_100,
				institutionPriceAsOf: "2025-12-05",
				institutionValue: 1_183_713,
				costBasis: 842_500,
				averageCostBasis: 20_000,
				closePrice: 28_050,
				closePriceAsOf: "2025-12-04",
			},
			{
				externalHoldingId: "inv_brk_1:sec_shop_ca",
				externalAccountId: "inv_brk_1",
				securityId: "sec_shop_ca",
				symbol: "SHOP.TO",
				name: "Shopify Inc",
				securityType: "equity",
				assetClass: "intl_equity",
				isCashEquivalent: false,
				quantity: "10",
				quoteCurrency: "CAD",
				institutionPrice: 14_820,
				institutionPriceAsOf: "2025-12-04",
				institutionValue: 148_200,
				costBasis: null,
				averageCostBasis: null,
				closePrice: 14_820,
				closePriceAsOf: "2025-12-04",
			},
			{
				externalHoldingId: "inv_brk_1:sec_eth",
				externalAccountId: "inv_brk_1",
				securityId: "sec_eth",
				symbol: "ETH",
				name: "Ethereum",
				securityType: "cryptocurrency",
				assetClass: "crypto",
				isCashEquivalent: false,
				quantity: "12.345678901234567891",
				quoteCurrency: "USD",
				institutionPrice: 380_000,
				institutionPriceAsOf: "2025-12-05",
				institutionValue: 122,
				costBasis: 99,
				averageCostBasis: 8,
				closePrice: 380_000,
				closePriceAsOf: "2025-12-05",
			},
			{
				externalHoldingId: "inv_brk_1:sec_spaxx",
				externalAccountId: "inv_brk_1",
				securityId: "sec_spaxx",
				symbol: "SPAXX",
				name: "Fidelity Government Money Market",
				securityType: "cash",
				assetClass: "cash_equiv",
				isCashEquivalent: true,
				quantity: "1200",
				quoteCurrency: "USD",
				institutionPrice: 100,
				institutionPriceAsOf: "2025-12-05",
				institutionValue: 120_000,
				costBasis: 120_000,
				averageCostBasis: 100,
				closePrice: 100,
				closePriceAsOf: "2025-12-05",
			},
			{
				externalHoldingId: "inv_ira_2:sec_vti",
				externalAccountId: "inv_ira_2",
				securityId: "sec_vti",
				symbol: "VTI",
				name: "Vanguard Total Stock Market ETF",
				securityType: "etf",
				assetClass: "us_equity",
				isCashEquivalent: false,
				quantity: "17.793594",
				quoteCurrency: "USD",
				institutionPrice: 28_100,
				institutionPriceAsOf: "2025-12-05",
				institutionValue: 500_000,
				costBasis: 400_000,
				averageCostBasis: 22_480,
				closePrice: 28_050,
				closePriceAsOf: "2025-12-04",
			},
		]);
	});

	it("preserves foreign-currency synthetic settlement cash (CUR:CAD in a USD account) as a cash_equiv Holding without mis-inferring USD settlement cash", async () => {
		const { deps } = harness(() =>
			Response.json({
				accounts: [
					{
						account_id: "inv_multi_ccy",
						name: "Multi-Currency Brokerage",
						type: "investment",
						subtype: "brokerage",
						balances: {
							current: 1365.0,
							available: 0,
							iso_currency_code: "USD",
							unofficial_currency_code: null,
						},
					},
				],
				securities: [
					{
						security_id: "sec_vti",
						ticker_symbol: "VTI",
						name: "Vanguard Total Stock Market ETF",
						type: "etf",
						is_cash_equivalent: false,
						iso_currency_code: "USD",
					},
					{
						security_id: "sec_cur_cad",
						ticker_symbol: "CUR:CAD",
						name: "Canadian Dollar",
						type: "cash",
						is_cash_equivalent: true,
						close_price: 1.0,
						close_price_as_of: "2025-12-05",
						iso_currency_code: "CAD",
					},
				],
				holdings: [
					{
						account_id: "inv_multi_ccy",
						security_id: "sec_vti",
						quantity: 4,
						institution_price: 250.0,
						institution_price_as_of: "2025-12-05",
						institution_value: 1000.0,
						cost_basis: 900.0,
						iso_currency_code: "USD",
					},
					{
						account_id: "inv_multi_ccy",
						security_id: "sec_cur_cad",
						quantity: 500,
						institution_price: 1.0,
						institution_price_as_of: "2025-12-05",
						institution_value: 500.0,
						cost_basis: 500.0,
						iso_currency_code: "CAD",
					},
				],
			}),
		);
		const plaid = createPlaidProvider(deps);

		const result = await plaid.fetchInvestmentsHoldings({
			credentials: storedCredentials,
		});

		expect(result.accounts).toEqual([
			{
				externalAccountId: "inv_multi_ccy",
				name: "Multi-Currency Brokerage",
				type: "investment",
				subtype: "brokerage",
				currency: "USD",
				balance: 136_500,
				// Foreign holding present and no CUR:USD reported, so USD cash is not falsely inferred as $1,365 - $1,000 = $365.
				cashSettlementBalance: 0,
			},
		]);
		expect(result.holdings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					externalHoldingId: "inv_multi_ccy:sec_cur_cad",
					securityId: "sec_cur_cad",
					symbol: "CUR:CAD",
					assetClass: "cash_equiv",
					isCashEquivalent: true,
					quantity: "500",
					quoteCurrency: "CAD",
					institutionValue: 50_000,
				}),
			]),
		);
	});

	it("rejects credit or loan accounts with null current balance in /investments/holdings/get instead of negating available credit or zeroing debt", async () => {
		const { deps } = harness(() =>
			Response.json({
				accounts: [
					{
						account_id: "inv_brk_ok",
						name: "Brokerage",
						type: "investment",
						subtype: "brokerage",
						balances: {
							current: 1000.0,
							available: 200.0,
							iso_currency_code: "USD",
						},
					},
					{
						account_id: "cc_margin_null",
						name: "Rewards Card",
						type: "credit",
						subtype: "credit card",
						balances: {
							current: null,
							available: 8000.0,
							iso_currency_code: "USD",
						},
					},
				],
				securities: [],
				holdings: [],
			}),
		);
		const plaid = createPlaidProvider(deps);

		// Scoped to linked investment account: ignores unrequested credit account with current: null.
		const scoped = await plaid.fetchInvestmentsHoldings({
			credentials: storedCredentials,
			externalAccountIds: ["inv_brk_ok"],
		});
		expect(scoped.accounts.map((a) => a.externalAccountId)).toEqual([
			"inv_brk_ok",
		]);

		// Unscoped or targeting the credit account: rejects null current balance as a provider error.
		const error = await plaid
			.fetchInvestmentsHoldings({
				credentials: storedCredentials,
			})
			.catch((e) => e);
		expect(error).toBeInstanceOf(BankSyncProviderError);
		expect(error.kind).toBe("provider");
		expect(error.message).toMatch(/current balance/i);
	});
});
