import { describe, expect, it, vi } from "vitest";
import {
	assertPublicHttpsUrl,
	type LookupFn,
	safeFetch,
	UnsafeUrlError,
} from "@/lib/net/ssrf";

const PUBLIC_IP = "93.184.215.14";

function resolvesTo(...addresses: string[]): LookupFn {
	return vi.fn(async () =>
		addresses.map((address) => ({
			address,
			family: address.includes(":") ? (6 as const) : (4 as const),
		})),
	);
}

describe("assertPublicHttpsUrl", () => {
	it("accepts a public HTTPS custom bridge", async () => {
		const lookup = resolvesTo(PUBLIC_IP);

		const url = await assertPublicHttpsUrl(
			"https://bridge.example.com/simplefin",
			lookup,
		);

		expect(url.hostname).toBe("bridge.example.com");
		expect(lookup).toHaveBeenCalledWith("bridge.example.com");
	});

	it.each([
		"https://8.8.8.8/simplefin",
		"https://[2606:4700:4700::1111]/simplefin",
	])("accepts the public address %s", async (url) => {
		await expect(
			assertPublicHttpsUrl(url, resolvesTo(PUBLIC_IP)),
		).resolves.toBeInstanceOf(URL);
	});

	it.each([
		"http://bridge.example.com/simplefin",
		"ftp://bridge.example.com/simplefin",
		"file:///etc/passwd",
		"not a url",
	])("rejects %s because it is not HTTPS", async (url) => {
		await expect(
			assertPublicHttpsUrl(url, resolvesTo(PUBLIC_IP)),
		).rejects.toBeInstanceOf(UnsafeUrlError);
	});

	it.each([
		"https://127.0.0.1/",
		"https://10.1.2.3/",
		"https://172.16.0.1/",
		"https://192.168.1.10/",
		"https://169.254.169.254/latest/meta-data",
		"https://100.100.100.200/",
		"https://0.0.0.0/",
		"https://[::1]/",
		"https://[fe80::1]/",
		"https://[fd00:ec2::254]/",
		"https://[::ffff:127.0.0.1]/",
		"https://2130706433/",
	])(
		"rejects the private, loopback, link-local or metadata address %s",
		async (url) => {
			const lookup = resolvesTo(PUBLIC_IP);

			await expect(assertPublicHttpsUrl(url, lookup)).rejects.toBeInstanceOf(
				UnsafeUrlError,
			);
		},
	);

	it.each([
		["loopback", "127.0.0.1"],
		["private", "10.0.0.5"],
		["link-local", "169.254.1.1"],
		["cloud metadata", "169.254.169.254"],
		["IPv6 loopback", "::1"],
		["IPv6 unique-local", "fc00::1"],
	])(
		"rejects a hostname that resolves to a %s address",
		async (_label, address) => {
			await expect(
				assertPublicHttpsUrl(
					"https://bridge.example.com/simplefin",
					resolvesTo(address),
				),
			).rejects.toBeInstanceOf(UnsafeUrlError);
		},
	);

	it("rejects a hostname when any one of its addresses is private", async () => {
		await expect(
			assertPublicHttpsUrl(
				"https://bridge.example.com/",
				resolvesTo(PUBLIC_IP, "192.168.0.1"),
			),
		).rejects.toBeInstanceOf(UnsafeUrlError);
	});

	it("rejects a hostname that does not resolve", async () => {
		await expect(
			assertPublicHttpsUrl("https://bridge.example.com/", async () => {
				throw new Error("ENOTFOUND bridge.example.com");
			}),
		).rejects.toBeInstanceOf(UnsafeUrlError);
	});
});

describe("safeFetch", () => {
	it("sends Basic Auth from the URL as a header, never in the URL", async () => {
		const fetch = vi.fn(async () => new Response("ok"));

		await safeFetch(
			"https://user:p%40ss@bridge.example.com/simplefin/accounts",
			{ method: "GET" },
			{ fetch, lookup: resolvesTo(PUBLIC_IP) },
		);

		const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe("https://bridge.example.com/simplefin/accounts");
		expect(new Headers(init.headers).get("authorization")).toBe(
			`Basic ${Buffer.from("user:p@ss").toString("base64")}`,
		);
		expect(init.redirect).toBe("manual");
	});

	it("validates every redirect hop and refuses one into a private network", async () => {
		const fetch = vi.fn(
			async () =>
				new Response(null, {
					status: 302,
					headers: { location: "https://internal.example.com/" },
				}),
		);
		const lookup: LookupFn = vi.fn(async (host: string) => [
			{
				address: host === "internal.example.com" ? "10.0.0.1" : PUBLIC_IP,
				family: 4 as const,
			},
		]);

		await expect(
			safeFetch("https://bridge.example.com/", {}, { fetch, lookup }),
		).rejects.toBeInstanceOf(UnsafeUrlError);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it("drops credentials when a redirect leaves the original origin", async () => {
		const fetch = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(null, {
					status: 307,
					headers: { location: "https://other.example.com/next" },
				}),
			)
			.mockResolvedValueOnce(new Response("done"));

		const response = await safeFetch(
			"https://user:secret@bridge.example.com/",
			{},
			{ fetch, lookup: resolvesTo(PUBLIC_IP) },
		);

		expect(await response.text()).toBe("done");
		const [url, init] = fetch.mock.calls[1] as [string, RequestInit];
		expect(url).toBe("https://other.example.com/next");
		expect(new Headers(init.headers).has("authorization")).toBe(false);
	});

	it("never calls fetch for a rejected URL", async () => {
		const fetch = vi.fn();

		await expect(
			safeFetch(
				"http://bridge.example.com/",
				{},
				{
					fetch,
					lookup: resolvesTo(PUBLIC_IP),
				},
			),
		).rejects.toBeInstanceOf(UnsafeUrlError);
		expect(fetch).not.toHaveBeenCalled();
	});

	it("keeps credentials out of the error message", async () => {
		const error = await safeFetch(
			"http://user:topsecret@bridge.example.com/",
			{},
			{ fetch: vi.fn(), lookup: resolvesTo(PUBLIC_IP) },
		).catch((e: unknown) => e);

		expect(String((error as Error).message)).not.toContain("topsecret");
	});
});
