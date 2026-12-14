import { describe, expect, it, vi } from "vitest";
import {
	getBankSyncProvider,
	isBankSyncProviderAvailable,
} from "@/lib/bank-sync/providers";
import { BankSyncProviderError } from "@/lib/bank-sync/types";
import type { LookupFn } from "@/lib/net/ssrf";

const CERTIFICATE = [
	"-----BEGIN CERTIFICATE-----",
	"MIIBszCCAVmgAwIBAgIUbXRscy10ZXN0LWNlcnRpZmljYXRlMA0GCSqGSIb3DQEB",
	"-----END CERTIFICATE-----",
].join("\n");

const PRIVATE_KEY = [
	"-----BEGIN PRIVATE KEY-----",
	"MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgN3ZhdWx0LXNlY3JldC1rZXk=",
	"-----END PRIVATE KEY-----",
].join("\n");

const ENCRYPTED_PRIVATE_KEY = [
	"-----BEGIN ENCRYPTED PRIVATE KEY-----",
	"MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgN3ZhdWx0LXNlY3JldC1rZXk=",
	"-----END ENCRYPTED PRIVATE KEY-----",
].join("\n");

const ACCESS_TOKEN = "token_live_s3cr3t_abc123";
const ENROLLMENT_ID = "enr_oiin624rqaojse22oe000";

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

function makeSetupInput(overrides: Record<string, unknown> = {}): string {
	return JSON.stringify({
		applicationId: "app_test123",
		accessToken: ACCESS_TOKEN,
		enrollmentId: ENROLLMENT_ID,
		environment: "development",
		certificate: CERTIFICATE,
		privateKey: PRIVATE_KEY,
		...overrides,
	});
}

function provider(
	respond: (
		url: URL,
		init: BunFetchRequestInit,
	) => Response | Promise<Response>,
	lookup: LookupFn = publicLookup,
) {
	const fetch = vi.fn(async (pinnedUrl: string, init: BunFetchRequestInit) => {
		const url = requestedUrl([pinnedUrl, init]);
		return respond(url, init);
	});
	return {
		fetch,
		teller: getBankSyncProvider("teller", { fetch, lookup }),
	};
}

const sampleAccounts = [
	{
		id: "acc_chk_1",
		enrollment_id: ENROLLMENT_ID,
		institution: { id: "chase", name: "Chase" },
		name: "Total Checking",
		type: "depository",
		subtype: "checking",
		currency: "USD",
		last_four: "1234",
		status: "open",
	},
	{
		id: "acc_cc_1",
		enrollment_id: ENROLLMENT_ID,
		institution: { id: "chase", name: "Chase" },
		name: "Sapphire Reserve",
		type: "credit",
		subtype: "credit_card",
		currency: "USD",
		last_four: "7857",
		status: "open",
	},
];

describe("Teller mTLS enrollment setup", () => {
	it("registers teller as an available Bank Sync provider", () => {
		expect(isBankSyncProviderAvailable("teller")).toBe(true);
	});

	it("verifies mTLS cert/key and access token in memory and returns vault credentials", async () => {
		const { teller, fetch } = provider(() => Response.json(sampleAccounts));

		const result = await teller.connect(makeSetupInput());

		expect(result.displayName).toBe("Teller (Chase)");
		expect(JSON.parse(result.credentials)).toEqual({
			applicationId: "app_test123",
			accessToken: ACCESS_TOKEN,
			enrollmentId: ENROLLMENT_ID,
			environment: "development",
			certificate: CERTIFICATE,
			privateKey: PRIVATE_KEY,
		});
		const call = fetch.mock.calls[0] as FetchCall;
		expect(requestedUrl(call).toString()).toBe(
			"https://api.teller.io/accounts",
		);
		expect(new Headers(call[1].headers).get("authorization")).toBe(
			`Basic ${Buffer.from(`${ACCESS_TOKEN}:`).toString("base64")}`,
		);
		expect(call[1].tls).toMatchObject({
			cert: CERTIFICATE,
			key: PRIVATE_KEY,
			serverName: "api.teller.io",
		});
	});

	it.each([
		["not JSON", "not-json"],
		[
			"missing PEM certificate header",
			makeSetupInput({ certificate: "not-a-pem-cert" }),
		],
		[
			"missing PEM private key header",
			makeSetupInput({ privateKey: "not-a-pem-key" }),
		],
		[
			"passphrase-encrypted PEM private key",
			makeSetupInput({ privateKey: ENCRYPTED_PRIVATE_KEY }),
		],
	])(
		"rejects %s as a setup error without calling the network or echoing secrets",
		async (_label, badInput) => {
			const { fetch, teller } = provider(() => Response.json(sampleAccounts));

			const error = await teller.connect(badInput).catch((e) => e);

			expect(error).toBeInstanceOf(BankSyncProviderError);
			expect(error.kind).toBe("setup");
			expect(error.message).not.toContain(PRIVATE_KEY);
			expect(error.message).not.toContain("N3ZhdWx0");
			expect(error.message).not.toContain(ACCESS_TOKEN);
			expect(fetch).not.toHaveBeenCalled();
		},
	);
});

describe("Teller mTLS accounts, balances, pagination, and disconnected errors", () => {
	const credentials = makeSetupInput();

	function responder({
		transactionsByAccount = {},
	}: {
		transactionsByAccount?: Record<
			string,
			(params: URLSearchParams) => unknown[]
		>;
	} = {}) {
		return (url: URL, init: BunFetchRequestInit): Response => {
			expect(init.tls).toMatchObject({
				cert: CERTIFICATE,
				key: PRIVATE_KEY,
				serverName: "api.teller.io",
			});
			expect(new Headers(init.headers).get("authorization")).toBe(
				`Basic ${Buffer.from(`${ACCESS_TOKEN}:`).toString("base64")}`,
			);
			if (url.pathname === "/accounts") {
				return Response.json(sampleAccounts);
			}
			if (url.pathname === "/accounts/acc_chk_1/balances") {
				return Response.json({
					account_id: "acc_chk_1",
					ledger: "2857.50",
					available: "2800.00",
				});
			}
			if (url.pathname === "/accounts/acc_cc_1/balances") {
				return Response.json({
					account_id: "acc_cc_1",
					ledger: "450.25",
					available: "9549.75",
				});
			}
			const txMatch = /^\/accounts\/([^/]+)\/transactions$/.exec(url.pathname);
			if (txMatch) {
				const fn = transactionsByAccount[txMatch[1]];
				return Response.json(fn ? fn(url.searchParams) : []);
			}
			return new Response("Not Found", { status: 404 });
		};
	}

	it("normalizes depository and credit card balances and transaction signs into minor units", async () => {
		const { teller } = provider(
			responder({
				transactionsByAccount: {
					acc_chk_1: () => [
						{
							id: "txn_chk_out",
							account_id: "acc_chk_1",
							amount: "-12.99",
							date: "2025-12-02",
							description: "COFFEE SHOP #12",
							status: "posted",
							type: "card_payment",
							details: {
								processing_status: "complete",
								category: "dining",
								counterparty: { name: "Coffee Shop", type: "organization" },
							},
						},
						{
							id: "txn_chk_in",
							account_id: "acc_chk_1",
							amount: "1500.00",
							date: "2025-12-01",
							description: "ACME PAYROLL",
							status: "posted",
							type: "deposit",
							details: {
								processing_status: "complete",
								category: "income",
								counterparty: { name: "Acme Corp", type: "organization" },
							},
						},
					],
					acc_cc_1: () => [
						{
							id: "txn_cc_purchase",
							account_id: "acc_cc_1",
							amount: "96.95",
							date: "2025-12-03",
							description: "WILLIAMS-SONOMA",
							status: "pending",
							type: "card_payment",
							details: {
								processing_status: "pending",
								category: "shopping",
								counterparty: { name: "Williams-Sonoma", type: "organization" },
							},
						},
						{
							id: "txn_cc_payment",
							account_id: "acc_cc_1",
							amount: "-200.00",
							date: "2025-12-01",
							description: "AUTOMATIC PAYMENT - THANK YOU",
							status: "posted",
							type: "transfer",
							details: null,
						},
					],
				},
			}),
		);

		const result = await teller.fetch({
			credentials,
			syncState: { watermark: 1 },
			window: { start: "2025-12-01", end: "2025-12-05" },
		});

		expect(result.accounts).toEqual([
			{
				externalAccountId: "acc_chk_1",
				name: "Total Checking",
				institution: "Chase",
				currency: "USD",
				balance: 285_750,
				availableBalance: 280_000,
				balanceDate: "2025-12-05",
			},
			{
				externalAccountId: "acc_cc_1",
				name: "Sapphire Reserve",
				institution: "Chase",
				currency: "USD",
				balance: -45_025,
				availableBalance: 954_975,
				balanceDate: "2025-12-05",
			},
		]);
		expect(result.transactions).toEqual([
			{
				externalTransactionId: "txn_chk_out",
				externalAccountId: "acc_chk_1",
				date: "2025-12-02",
				amount: -1_299,
				originalStatement: "COFFEE SHOP #12",
				payeeName: "Coffee Shop",
				memo: null,
				pending: false,
			},
			{
				externalTransactionId: "txn_chk_in",
				externalAccountId: "acc_chk_1",
				date: "2025-12-01",
				amount: 150_000,
				originalStatement: "ACME PAYROLL",
				payeeName: "Acme Corp",
				memo: null,
				pending: false,
			},
			{
				externalTransactionId: "txn_cc_purchase",
				externalAccountId: "acc_cc_1",
				date: "2025-12-03",
				amount: -9_695,
				originalStatement: "WILLIAMS-SONOMA",
				payeeName: "Williams-Sonoma",
				memo: null,
				pending: true,
			},
			{
				externalTransactionId: "txn_cc_payment",
				externalAccountId: "acc_cc_1",
				date: "2025-12-01",
				amount: 20_000,
				originalStatement: "AUTOMATIC PAYMENT - THANK YOU",
				payeeName: null,
				memo: null,
				pending: false,
			},
		]);
		expect(result.nextSyncState).toEqual({ watermark: 1 });
		expect(result.providerErrors).toEqual([]);
		expect(teller.maxWindowDays).toBe(90);
	});

	it("rejects a null ledger balance on a credit account instead of negating available credit limit into debt", async () => {
		const { teller } = provider((url) => {
			if (url.pathname === "/accounts") {
				return Response.json(sampleAccounts);
			}
			if (url.pathname === "/accounts/acc_chk_1/balances") {
				return Response.json({
					account_id: "acc_chk_1",
					ledger: null,
					available: "2800.00",
				});
			}
			if (url.pathname === "/accounts/acc_cc_1/balances") {
				return Response.json({
					account_id: "acc_cc_1",
					ledger: null,
					available: "9500.00",
				});
			}
			return Response.json([]);
		});

		// Depository account still falls back to available cash when scoped away from the unlinked credit card.
		const depositoryOnly = await teller.fetch({
			credentials,
			syncState: null,
			balancesOnly: true,
			externalAccountIds: ["acc_chk_1"],
			window: { start: "2025-12-01", end: "2025-12-05" },
		});
		expect(depositoryOnly.accounts).toEqual([
			{
				externalAccountId: "acc_chk_1",
				name: "Total Checking",
				institution: "Chase",
				currency: "USD",
				balance: 280_000,
				availableBalance: 280_000,
				balanceDate: "2025-12-05",
			},
		]);

		// Requesting the credit card with null ledger throws a provider error rather than -$9,500 debt.
		const error = await teller
			.fetch({
				credentials,
				syncState: null,
				balancesOnly: true,
			})
			.catch((e) => e);

		expect(error).toBeInstanceOf(BankSyncProviderError);
		expect(error.kind).toBe("provider");
		expect(error.message).toMatch(/ledger balance/i);
	});

	it("skips transaction endpoints when balancesOnly is requested", async () => {
		const { teller, fetch } = provider(responder());

		const result = await teller.fetch({
			credentials,
			syncState: null,
			balancesOnly: true,
		});

		expect(result.accounts).toHaveLength(2);
		expect(result.transactions).toEqual([]);
		const paths = fetch.mock.calls.map(
			(call) => requestedUrl(call as FetchCall).pathname,
		);
		expect(paths).toEqual([
			"/accounts",
			"/accounts/acc_chk_1/balances",
			"/accounts/acc_cc_1/balances",
		]);
	});

	it("paginates backward with from_id and count across full pages within the requested date window", async () => {
		const seenFromIds: (string | null)[] = [];
		const page1 = Array.from({ length: 250 }, (_, index) => ({
			id: `txn_p1_${index}`,
			account_id: "acc_chk_1",
			amount: "-1.00",
			date: "2025-12-04",
			description: `ITEM ${index}`,
			status: "posted",
		}));
		const page2 = [
			{
				id: "txn_p2_0",
				account_id: "acc_chk_1",
				amount: "-5.00",
				date: "2025-12-01",
				description: "OLDER IN WINDOW",
				status: "posted",
			},
			{
				id: "txn_p2_too_old",
				account_id: "acc_chk_1",
				amount: "-9.00",
				date: "2025-11-20",
				description: "BEFORE WINDOW",
				status: "posted",
			},
		];
		const { teller } = provider(
			responder({
				transactionsByAccount: {
					acc_chk_1: (params) => {
						expect(params.get("start_date")).toBe("2025-12-01");
						expect(params.get("end_date")).toBe("2025-12-05");
						expect(params.get("count")).toBe("250");
						const fromId = params.get("from_id");
						seenFromIds.push(fromId);
						return fromId === "txn_p1_249" ? page2 : page1;
					},
				},
			}),
		);

		const result = await teller.fetch({
			credentials,
			syncState: null,
			window: { start: "2025-12-01", end: "2025-12-05" },
			externalAccountIds: ["acc_chk_1"],
		});

		expect(seenFromIds).toEqual([null, "txn_p1_249"]);
		expect(result.transactions).toHaveLength(251);
		expect(result.transactions.at(-1)?.externalTransactionId).toBe("txn_p2_0");
	});

	it("continues paginating past a full page of newer transactions dated after an older backfill window.end", async () => {
		const seenFromIds: (string | null)[] = [];
		const newerPage = Array.from({ length: 250 }, (_, index) => ({
			id: `txn_newer_${index}`,
			account_id: "acc_chk_1",
			amount: "-2.00",
			date: "2025-12-10",
			description: `NEWER ${index}`,
			status: "posted",
		}));
		const olderWindowPage = [
			{
				id: "txn_in_older_window",
				account_id: "acc_chk_1",
				amount: "-19.99",
				date: "2025-08-15",
				description: "BACKFILL MATCH",
				status: "posted",
			},
			{
				id: "txn_before_older_window",
				account_id: "acc_chk_1",
				amount: "-4.00",
				date: "2025-05-01",
				description: "TOO OLD",
				status: "posted",
			},
		];
		const { teller } = provider(
			responder({
				transactionsByAccount: {
					acc_chk_1: (params) => {
						const fromId = params.get("from_id");
						seenFromIds.push(fromId);
						return fromId === "txn_newer_249" ? olderWindowPage : newerPage;
					},
				},
			}),
		);

		const result = await teller.fetch({
			credentials,
			syncState: null,
			window: { start: "2025-06-01", end: "2025-08-29" },
			transactionAccountIds: ["acc_chk_1"],
		});

		expect(seenFromIds).toEqual([null, "txn_newer_249"]);
		expect(result.accounts.map((a) => a.externalAccountId)).toEqual([
			"acc_chk_1",
			"acc_cc_1",
		]);
		expect(result.transactions.map((t) => t.externalTransactionId)).toEqual([
			"txn_in_older_window",
		]);
	});

	it.each([
		[
			"MFA required (enrollment.disconnected.user_action.mfa_required)",
			() =>
				Response.json(
					{
						error: {
							code: "enrollment.disconnected.user_action.mfa_required",
							message: "User MFA is required.",
						},
					},
					{ status: 404 },
				),
			/multi-factor authentication/i,
		],
		[
			"generic disconnected enrollment (enrollment.disconnected.credentials_invalid)",
			() =>
				Response.json(
					{
						error: {
							code: "enrollment.disconnected.credentials_invalid",
							message: "Invalid credentials.",
						},
					},
					{ status: 404 },
				),
			/disconnected.*Reconnect/i,
		],
		[
			"revoked token (HTTP 401)",
			() => new Response("", { status: 401 }),
			/Reconnect/i,
		],
	])(
		"flags %s as an auth failure (reconnect_required) without leaking secrets",
		async (_label, respond, expectedMessage) => {
			const { teller } = provider(respond);

			const error = await teller
				.fetch({ credentials, syncState: null })
				.catch((e) => e);

			expect(error).toBeInstanceOf(BankSyncProviderError);
			expect(error.kind).toBe("auth");
			expect(error.message).toMatch(expectedMessage);
			expect(error.message).not.toContain(ACCESS_TOKEN);
			expect(error.message).not.toContain("N3ZhdWx0");
		},
	);

	it.each([
		["rate limit (HTTP 429)", () => new Response("", { status: 429 })],
		["server outage (HTTP 503)", () => new Response("", { status: 503 })],
		[
			"network failure echoing secrets",
			() => {
				throw new TypeError(
					`TLS error with ${ACCESS_TOKEN} and ${PRIVATE_KEY}`,
				);
			},
		],
	])(
		"classifies %s as transient without echoing secrets",
		async (_label, respond) => {
			const { teller } = provider(respond);

			const error = await teller
				.fetch({ credentials, syncState: null })
				.catch((e) => e);

			expect(error).toBeInstanceOf(BankSyncProviderError);
			expect(error.kind).toBe("transient");
			expect(error.message).not.toContain(ACCESS_TOKEN);
			expect(error.message).not.toContain("N3ZhdWx0");
		},
	);

	it.each([
		[
			"expired client certificate (CERT_HAS_EXPIRED)",
			() => {
				const err = Object.assign(
					new Error(`certificate has expired for ${PRIVATE_KEY}`),
					{ code: "CERT_HAS_EXPIRED" },
				);
				throw err;
			},
		],
		[
			"cert/key mismatch wrapped in fetch cause",
			() => {
				const cause = Object.assign(
					new Error(
						`error:0B080074:x509 certificate routines:X509_check_private_key:key values mismatch ${ACCESS_TOKEN}`,
					),
					{ code: "ERR_SSL_KEY_VALUES_MISMATCH" },
				);
				throw new TypeError("fetch failed", { cause });
			},
		],
		[
			"TLS alert bad certificate",
			() => {
				throw new Error(
					`SSL routines:ssl3_read_bytes:sslv3 alert bad certificate (${ACCESS_TOKEN})`,
				);
			},
		],
	])(
		"classifies mTLS handshake failure (%s) as setup on connect and auth on fetch without leaking secrets",
		async (_label, respond) => {
			const { teller } = provider(respond);

			const setupError = await teller.connect(makeSetupInput()).catch((e) => e);
			expect(setupError).toBeInstanceOf(BankSyncProviderError);
			expect(setupError.kind).toBe("setup");
			expect(setupError.message).not.toContain(ACCESS_TOKEN);
			expect(setupError.message).not.toContain("N3ZhdWx0");

			const fetchError = await teller
				.fetch({ credentials, syncState: null })
				.catch((e) => e);
			expect(fetchError).toBeInstanceOf(BankSyncProviderError);
			expect(fetchError.kind).toBe("auth");
			expect(fetchError.message).not.toContain(ACCESS_TOKEN);
			expect(fetchError.message).not.toContain("N3ZhdWx0");
		},
	);

	it("throws a transient error instead of silently returning truncated history when TELLER_MAX_PAGES is exceeded", async () => {
		let pageCounter = 0;
		const { teller } = provider(
			responder({
				transactionsByAccount: {
					acc_chk_1: () => {
						const currentPage = pageCounter;
						pageCounter += 1;
						return Array.from({ length: 250 }, (_, index) => ({
							id: `txn_endless_${currentPage}_${index}`,
							account_id: "acc_chk_1",
							amount: "-1.00",
							date: "2025-12-03",
							description: "HIGH VOLUME",
							status: "posted",
						}));
					},
				},
			}),
		);

		const error = await teller
			.fetch({
				credentials,
				syncState: null,
				window: { start: "2025-12-01", end: "2025-12-05" },
				transactionAccountIds: ["acc_chk_1"],
			})
			.catch((e) => e);

		expect(error).toBeInstanceOf(BankSyncProviderError);
		expect(error.kind).toBe("transient");
		expect(pageCounter).toBe(100);
	});
});
