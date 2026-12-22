import { describe, expect, it, vi } from "vitest";
import { getBankSyncProvider } from "@/lib/bank-sync/providers";
import { BankSyncProviderError } from "@/lib/bank-sync/types";
import type { LookupFn } from "@/lib/net/ssrf";

const ACCESS_URL = "https://demo:s3cret@bridge.example.com/simplefin";
const CLAIM_URL = "https://bridge.example.com/simplefin/claim/DEMO-TOKEN";
const SETUP_TOKEN = Buffer.from(CLAIM_URL).toString("base64");

const publicLookup: LookupFn = async () => [
	{ address: "93.184.215.14", family: 4 },
];

type FetchCall = [string, RequestInit];

/** The URL a request asked for: it dials the checked address, naming the host in Host. */
function requestedUrl([pinnedUrl, init]: FetchCall): URL {
	const url = new URL(pinnedUrl);
	expect(url.hostname).toBe("93.184.215.14");
	url.host = new Headers(init.headers).get("host") ?? url.host;
	return url;
}

function provider(
	respond: (url: string, init: RequestInit) => Response | Promise<Response>,
	lookup: LookupFn = publicLookup,
) {
	const fetch = vi.fn(async (url: string, init: RequestInit) =>
		respond(url, init),
	);
	return {
		fetch,
		simplefin: getBankSyncProvider("simplefin", { fetch, lookup }),
	};
}

const accountSet = {
	errlist: [
		{
			code: "con.auth",
			msg: "First Bank needs you to sign in again.",
			conn_id: "CON-1",
		},
		{
			code: "act.missingdata",
			msg: "Some transactions may be missing.",
			account_id: "ACT-1",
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
			"available-balance": "1200.00",
			"balance-date": 1764547200, // 2025-12-01T00:00:00Z
			transactions: [
				{
					id: "TX-1",
					posted: 1764460800, // 2025-11-30T00:00:00Z
					amount: "-33.29",
					description: "COFFEE SHOP #12",
					payee: "Coffee Shop",
					memo: "latte",
				},
				{
					id: "TX-2",
					posted: 0,
					transacted_at: 1764590400, // 2025-12-01T12:00:00Z
					amount: "12.00",
					description: "REFUND PENDING",
					pending: true,
				},
			],
		},
		{
			id: "ACT-2",
			name: "Yen Savings",
			conn_id: "CON-1",
			currency: "JPY",
			balance: "50000",
			"balance-date": 1764547200,
		},
	],
};

describe("SimpleFIN Setup Token exchange", () => {
	it("claims the Setup Token with a POST and returns the Access URL as credentials", async () => {
		const { simplefin, fetch } = provider(() => new Response(ACCESS_URL));

		const result = await simplefin.connect(SETUP_TOKEN);

		expect(result.credentials).toBe(ACCESS_URL);
		expect(result.displayName).toBe("SimpleFIN (bridge.example.com)");
		const call = fetch.mock.calls[0] as FetchCall;
		expect(requestedUrl(call).toString()).toBe(CLAIM_URL);
		expect(call[1].method).toBe("POST");
	});

	it("accepts a token with surrounding whitespace", async () => {
		const { simplefin } = provider(() => new Response(`${ACCESS_URL}\n`));

		const result = await simplefin.connect(`  ${SETUP_TOKEN}\n`);

		expect(result.credentials).toBe(ACCESS_URL);
	});

	it.each([
		["not base64", "%%%not-a-token%%%"],
		["base64 that is not a URL", Buffer.from("hello").toString("base64")],
	])(
		"rejects a Setup Token that is %s without calling the network",
		async (_label, token) => {
			const { simplefin, fetch } = provider(() => new Response(ACCESS_URL));

			await expect(simplefin.connect(token)).rejects.toMatchObject({
				kind: "setup",
			});
			expect(fetch).not.toHaveBeenCalled();
		},
	);

	it("explains that a 403 claim means the token was already used", async () => {
		const { simplefin } = provider(() => new Response("", { status: 403 }));

		const error = await simplefin.connect(SETUP_TOKEN).catch((e) => e);

		expect(error).toBeInstanceOf(BankSyncProviderError);
		expect(error.kind).toBe("setup");
		expect(error.message).toMatch(/already been used|invalid/i);
	});

	it("refuses a claim URL on a private network", async () => {
		const { simplefin, fetch } = provider(
			() => new Response(ACCESS_URL),
			async () => [{ address: "10.0.0.8", family: 4 }],
		);

		await expect(simplefin.connect(SETUP_TOKEN)).rejects.toMatchObject({
			kind: "setup",
		});
		expect(fetch).not.toHaveBeenCalled();
	});

	it("refuses an HTTP claim URL", async () => {
		const { simplefin, fetch } = provider(() => new Response(ACCESS_URL));
		const token = Buffer.from(CLAIM_URL.replace("https:", "http:")).toString(
			"base64",
		);

		await expect(simplefin.connect(token)).rejects.toMatchObject({
			kind: "setup",
		});
		expect(fetch).not.toHaveBeenCalled();
	});

	it("refuses an Access URL that is not HTTPS with credentials, without echoing it", async () => {
		const { simplefin } = provider(
			() => new Response("http://demo:s3cret@bridge.example.com/simplefin"),
		);

		const error = await simplefin.connect(SETUP_TOKEN).catch((e) => e);

		expect(error).toBeInstanceOf(BankSyncProviderError);
		expect(error.message).not.toContain("s3cret");
	});

	it("treats a bridge outage during the claim as transient", async () => {
		const { simplefin } = provider(() => new Response("", { status: 503 }));

		await expect(simplefin.connect(SETUP_TOKEN)).rejects.toMatchObject({
			kind: "transient",
		});
	});
});

describe("SimpleFIN v2 accounts fetch", () => {
	it("requests /accounts with version=2, a date window and pending rows, using Basic Auth", async () => {
		const { simplefin, fetch } = provider(() => Response.json(accountSet));

		await simplefin.fetch({
			credentials: ACCESS_URL,
			syncState: null,
			window: { start: "2025-11-01", end: "2025-11-30" },
			externalAccountIds: ["ACT-1", "ACT-2"],
		});

		const call = fetch.mock.calls[0] as FetchCall;
		const [, init] = call;
		const url = requestedUrl(call);
		expect(`${url.origin}${url.pathname}`).toBe(
			"https://bridge.example.com/simplefin/accounts",
		);
		expect(url.username).toBe("");
		expect(url.searchParams.get("version")).toBe("2");
		expect(url.searchParams.get("start-date")).toBe("1761955200"); // 2025-11-01Z
		expect(url.searchParams.get("end-date")).toBe("1764547200"); // 2025-12-01Z (exclusive)
		expect(url.searchParams.get("pending")).toBe("1");
		expect(url.searchParams.getAll("account")).toEqual(["ACT-1", "ACT-2"]);
		expect(new Headers(init.headers).get("authorization")).toBe(
			`Basic ${Buffer.from("demo:s3cret").toString("base64")}`,
		);
	});

	it("keeps balance-scope accounts unfiltered when only transactionAccountIds is set", async () => {
		const { simplefin, fetch } = provider(() =>
			Response.json({
				...accountSet,
				accounts: [
					accountSet.accounts[0],
					{
						...accountSet.accounts[1],
						transactions: [
							{
								id: "TX-JPY-1",
								posted: 1764460800,
								amount: "-500",
								description: "CONVENIENCE STORE",
							},
						],
					},
				],
			}),
		);

		const result = await simplefin.fetch({
			credentials: ACCESS_URL,
			syncState: null,
			window: { start: "2025-11-01", end: "2025-11-30" },
			transactionAccountIds: ["ACT-1"],
		});

		const url = requestedUrl(fetch.mock.calls[0] as FetchCall);
		expect(url.searchParams.getAll("account")).toEqual([]);
		expect(result.accounts.map((a) => a.externalAccountId)).toEqual([
			"ACT-1",
			"ACT-2",
		]);
		expect(
			result.transactions.every((tx) => tx.externalAccountId === "ACT-1"),
		).toBe(true);
	});

	it("requests balances only without transactions", async () => {
		const { simplefin, fetch } = provider(() => Response.json(accountSet));

		await simplefin.fetch({
			credentials: ACCESS_URL,
			syncState: null,
			balancesOnly: true,
		});

		const url = new URL((fetch.mock.calls[0] as FetchCall)[0]);
		expect(url.searchParams.get("balances-only")).toBe("1");
		expect(url.searchParams.has("pending")).toBe(false);
		expect(url.searchParams.has("start-date")).toBe(false);
	});

	it("maps accounts, connections and transactions into minor units and UTC days", async () => {
		const { simplefin } = provider(() => Response.json(accountSet));

		const result = await simplefin.fetch({
			credentials: ACCESS_URL,
			syncState: null,
		});

		expect(result.accounts).toEqual([
			{
				externalAccountId: "ACT-1",
				name: "Everyday Checking",
				institution: "First Bank",
				currency: "USD",
				balance: 123456,
				availableBalance: 120000,
				balanceDate: "2025-12-01",
			},
			{
				externalAccountId: "ACT-2",
				name: "Yen Savings",
				institution: "First Bank",
				currency: "JPY",
				balance: 50000,
				availableBalance: null,
				balanceDate: "2025-12-01",
			},
		]);
		expect(result.transactions).toEqual([
			{
				externalTransactionId: "TX-1",
				externalAccountId: "ACT-1",
				date: "2025-11-30",
				amount: -3329,
				originalStatement: "COFFEE SHOP #12",
				payeeName: "Coffee Shop",
				memo: "latte",
				pending: false,
			},
			{
				externalTransactionId: "TX-2",
				externalAccountId: "ACT-1",
				date: "2025-12-01",
				amount: 1200,
				originalStatement: "REFUND PENDING",
				payeeName: null,
				memo: null,
				pending: true,
			},
		]);
	});

	it("reports errlist entries as provider errors without failing the fetch", async () => {
		const { simplefin } = provider(() => Response.json(accountSet));

		const result = await simplefin.fetch({
			credentials: ACCESS_URL,
			syncState: null,
		});

		expect(result.providerErrors).toEqual([
			{ code: "con.auth", message: "First Bank needs you to sign in again." },
			{
				code: "act.missingdata",
				message: "Some transactions may be missing.",
				externalAccountId: "ACT-1",
			},
		]);
	});

	it("passes the opaque sync state through unchanged (date-window provider)", async () => {
		const { simplefin } = provider(() => Response.json(accountSet));

		const result = await simplefin.fetch({
			credentials: ACCESS_URL,
			syncState: { untouched: true },
		});

		expect(result.nextSyncState).toEqual({ untouched: true });
		expect(simplefin.maxWindowDays).toBe(90);
	});

	it.each([
		["a 403 response", () => new Response("", { status: 403 })],
		[
			"a gen.auth errlist entry",
			() =>
				Response.json({
					errlist: [{ code: "gen.auth", msg: "Access revoked" }],
					connections: [],
					accounts: [],
				}),
		],
	])("raises an auth failure on %s", async (_label, respond) => {
		const { simplefin } = provider(respond);

		await expect(
			simplefin.fetch({ credentials: ACCESS_URL, syncState: null }),
		).rejects.toMatchObject({ kind: "auth" });
	});

	it.each([
		["a 500 response", () => new Response("", { status: 500 })],
		["a 429 response", () => new Response("", { status: 429 })],
		[
			"a network failure",
			() => {
				throw new TypeError(`fetch failed for ${ACCESS_URL}`);
			},
		],
	])(
		"raises a transient failure on %s without leaking the Access URL",
		async (_label, respond) => {
			const { simplefin } = provider(respond);

			const error = await simplefin
				.fetch({ credentials: ACCESS_URL, syncState: null })
				.catch((e) => e);

			expect(error).toBeInstanceOf(BankSyncProviderError);
			expect(error.kind).toBe("transient");
			expect(error.message).not.toContain("s3cret");
		},
	);

	it("rejects a malformed account set", async () => {
		const { simplefin } = provider(() => Response.json({ accounts: "nope" }));

		await expect(
			simplefin.fetch({ credentials: ACCESS_URL, syncState: null }),
		).rejects.toMatchObject({ kind: "provider" });
	});

	it("refuses stored credentials that now resolve to a private network", async () => {
		const { simplefin, fetch } = provider(
			() => Response.json(accountSet),
			async () => [{ address: "169.254.169.254", family: 4 }],
		);

		await expect(
			simplefin.fetch({ credentials: ACCESS_URL, syncState: null }),
		).rejects.toMatchObject({ kind: "provider" });
		expect(fetch).not.toHaveBeenCalled();
	});
});
