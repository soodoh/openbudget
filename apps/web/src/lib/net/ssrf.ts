/**
 * Outbound HTTP to user-supplied servers (Bank Sync providers such as custom
 * SimpleFIN bridges). Only public HTTPS hosts are reachable: every resolved
 * address of every hop is checked against private, loopback, link-local,
 * CGNAT, multicast, reserved and cloud-metadata ranges before a request is sent.
 *
 * The request then goes to one of exactly those checked addresses: the URL
 * carries the address, and the hostname travels only in the `Host` header and
 * as the TLS server name (SNI and certificate check, Bun's `tls.serverName`).
 * `fetch` never resolves the hostname again, so a DNS server that answers
 * differently on a second lookup (DNS rebinding) cannot redirect it.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

export interface LookupAddress {
	address: string;
	family: 4 | 6;
}

/** Resolves every A/AAAA record for a hostname. */
export type LookupFn = (hostname: string) => Promise<LookupAddress[]>;

export interface SafeFetchDeps {
	fetch?: (input: string, init: BunFetchRequestInit) => Promise<Response>;
	lookup?: LookupFn;
}

/** Messages name the host at most; they never carry credentials or paths. */
export class UnsafeUrlError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "UnsafeUrlError";
	}
}

const defaultLookup: LookupFn = async (hostname) =>
	(await dnsLookup(hostname, { all: true, verbatim: true })).map(
		({ address, family }) => ({ address, family: family === 6 ? 6 : 4 }),
	);

const MAX_REDIRECTS = 3;
const REQUEST_TIMEOUT_MS = 30_000;

// [network, prefix length] for IPv4 ranges that must never be reached.
const BLOCKED_IPV4: [string, number][] = [
	["0.0.0.0", 8], // "this" network
	["10.0.0.0", 8], // private
	["100.64.0.0", 10], // CGNAT (includes Alibaba metadata 100.100.100.200)
	["127.0.0.0", 8], // loopback
	["169.254.0.0", 16], // link-local (includes 169.254.169.254 metadata)
	["172.16.0.0", 12], // private
	["192.0.0.0", 24], // IETF protocol assignments
	["192.0.2.0", 24], // documentation
	["192.88.99.0", 24], // 6to4 relay anycast
	["192.168.0.0", 16], // private
	["198.18.0.0", 15], // benchmarking
	["198.51.100.0", 24], // documentation
	["203.0.113.0", 24], // documentation
	["224.0.0.0", 4], // multicast
	["240.0.0.0", 4], // reserved and broadcast
];

function ipv4ToInt(address: string): number {
	return address
		.split(".")
		.reduce((value, octet) => value * 256 + Number(octet), 0);
}

function isBlockedIpv4(address: string): boolean {
	const value = ipv4ToInt(address);
	return BLOCKED_IPV4.some(([network, prefix]) => {
		const size = 2 ** (32 - prefix);
		const start = ipv4ToInt(network);
		return value >= start && value < start + size;
	});
}

/** Expands an IPv6 address (optionally ending in dotted IPv4) to 8 groups. */
function ipv6Groups(address: string): number[] {
	let text = address.toLowerCase().split("%")[0];
	const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
	if (dotted) {
		const v4 = ipv4ToInt(dotted[1]);
		text = `${text.slice(0, -dotted[1].length)}${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`;
	}
	const [head, tail] = text.split("::");
	const parse = (part: string | undefined) =>
		part ? part.split(":").map((group) => Number.parseInt(group, 16)) : [];
	const left = parse(head);
	const right = parse(tail);
	const fill =
		tail === undefined ? [] : Array(8 - left.length - right.length).fill(0);
	return [...left, ...fill, ...right];
}

function embeddedIpv4(groups: number[]): string {
	return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff]
		.map(String)
		.join(".");
}

function isBlockedIpv6(address: string): boolean {
	const groups = ipv6Groups(address);
	const [first] = groups;
	const allZeroUntil = (end: number) =>
		groups.slice(0, end).every((group) => group === 0);
	if (allZeroUntil(7) && (groups[7] === 0 || groups[7] === 1)) return true; // :: and ::1
	if (allZeroUntil(5) && groups[5] === 0xffff) {
		return isBlockedIpv4(embeddedIpv4(groups)); // IPv4-mapped
	}
	if (allZeroUntil(6)) return isBlockedIpv4(embeddedIpv4(groups)); // IPv4-compatible
	if (first === 0x64 && groups[1] === 0xff9b) {
		return isBlockedIpv4(embeddedIpv4(groups)); // NAT64
	}
	if ((first & 0xfe00) === 0xfc00) return true; // unique-local (AWS fd00:ec2::254)
	if ((first & 0xffc0) === 0xfe80) return true; // link-local
	if ((first & 0xffc0) === 0xfec0) return true; // deprecated site-local
	if ((first & 0xff00) === 0xff00) return true; // multicast
	if (first === 0x2001 && groups[1] === 0x0db8) return true; // documentation
	if (first === 0x2002) {
		// 6to4 embeds an IPv4 address in groups 1-2.
		return isBlockedIpv4(
			[groups[1] >> 8, groups[1] & 0xff, groups[2] >> 8, groups[2] & 0xff].join(
				".",
			),
		);
	}
	return false;
}

/** True only for globally routable unicast addresses. */
export function isPublicIpAddress(address: string): boolean {
	const family = isIP(address);
	if (family === 4) return !isBlockedIpv4(address);
	if (family === 6) return !isBlockedIpv6(address);
	return false;
}

/**
 * Parses `url` and checks that it is HTTPS and that every address its host
 * resolves to is public. Returns the parsed URL (credentials included).
 */
export async function assertPublicHttpsUrl(
	url: string | URL,
	lookup: LookupFn = defaultLookup,
): Promise<URL> {
	return (await resolvePublicHttpsUrl(url, lookup)).url;
}

/**
 * `assertPublicHttpsUrl`, also returning the checked addresses to connect
 * to: none when the host is itself an IP address.
 */
async function resolvePublicHttpsUrl(
	url: string | URL,
	lookup: LookupFn,
): Promise<{ url: URL; addresses: string[] }> {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		throw new UnsafeUrlError("The server address is not a valid URL");
	}
	if (parsed.protocol !== "https:") {
		throw new UnsafeUrlError("The server address must use HTTPS");
	}
	const host = parsed.hostname.replace(/^\[|\]$/g, "");
	const notAllowed = () =>
		new UnsafeUrlError(
			`The server ${host} is on a private or reserved network and cannot be used`,
		);
	if (isIP(host)) {
		if (!isPublicIpAddress(host)) throw notAllowed();
		return { url: parsed, addresses: [] };
	}
	let addresses: LookupAddress[];
	try {
		addresses = await lookup(host);
	} catch {
		throw new UnsafeUrlError(`The server ${host} could not be found`);
	}
	if (addresses.length === 0) {
		throw new UnsafeUrlError(`The server ${host} could not be found`);
	}
	if (addresses.some(({ address }) => !isPublicIpAddress(address))) {
		throw notAllowed();
	}
	return { url: parsed, addresses: addresses.map(({ address }) => address) };
}

function withTimeout(signal: AbortSignal | null | undefined): AbortSignal {
	const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
	return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/**
 * Requests `target` from one of its checked `addresses`, in order, moving on
 * when one cannot be reached. The hostname (and a non-default port) goes in
 * `Host` and as the TLS server name; the environment's proxy is bypassed, as
 * it would be judged against the address rather than the hostname.
 */
async function fetchPinned(
	doFetch: NonNullable<SafeFetchDeps["fetch"]>,
	target: URL,
	addresses: readonly string[],
	init: BunFetchRequestInit,
): Promise<Response> {
	if (addresses.length === 0) return doFetch(target.toString(), init);
	let lastError: unknown;
	for (const address of addresses) {
		const pinned = new URL(target);
		pinned.hostname = isIP(address) === 6 ? `[${address}]` : address;
		const headers = new Headers(init.headers);
		headers.set("host", target.host);
		try {
			return await doFetch(pinned.toString(), {
				...init,
				headers,
				tls: { ...init.tls, serverName: target.hostname },
				proxy: false,
			});
		} catch (error) {
			if (init.signal?.aborted) throw error;
			lastError = error;
		}
	}
	throw lastError;
}

function stripClientTlsCredentials(
	tls: BunFetchRequestInit["tls"],
): BunFetchRequestInit["tls"] {
	if (!tls) return undefined;
	const { cert: _cert, key: _key, passphrase: _passphrase, ...rest } = tls;
	return Object.keys(rest).length > 0 ? rest : undefined;
}

/**
 * `fetch` for user-supplied servers. Moves `user:pass@` into a Basic
 * `Authorization` header (so the URL with credentials never reaches `fetch`),
 * connects only to addresses it checked, follows at most a few redirects
 * itself, re-validating and re-pinning each hop and dropping credentials
 * (`Authorization`, the caller's `secretHeaders` and mTLS client cert/key) once
 * the origin changes, and times out after 30 seconds.
 */
export async function safeFetch(
	url: string,
	init: BunFetchRequestInit,
	deps: SafeFetchDeps = {},
	{
		secretHeaders = [],
	}: {
		/** Other headers of `init` that carry a credential, such as an API key. */
		secretHeaders?: readonly string[];
	} = {},
): Promise<Response> {
	const doFetch = deps.fetch ?? fetch;
	const lookup = deps.lookup ?? defaultLookup;
	let { url: target, addresses } = await resolvePublicHttpsUrl(url, lookup);
	const origin = target.origin;
	const headers = new Headers(init.headers);
	if (target.username || target.password) {
		const credentials = `${decodeURIComponent(target.username)}:${decodeURIComponent(target.password)}`;
		headers.set(
			"authorization",
			`Basic ${Buffer.from(credentials).toString("base64")}`,
		);
	}
	let method = init.method ?? "GET";
	let body = init.body;
	let tls = init.tls;
	for (let hop = 0; ; hop++) {
		target.username = "";
		target.password = "";
		const response = await fetchPinned(doFetch, target, addresses, {
			...init,
			method,
			body,
			headers,
			tls,
			redirect: "manual",
			signal: withTimeout(init.signal),
		});
		const location = response.headers.get("location");
		if (response.status < 300 || response.status >= 400 || !location) {
			return response;
		}
		if (hop >= MAX_REDIRECTS) {
			throw new UnsafeUrlError("The server redirected too many times");
		}
		({ url: target, addresses } = await resolvePublicHttpsUrl(
			new URL(location, target),
			lookup,
		));
		if (
			response.status === 303 ||
			((response.status === 301 || response.status === 302) &&
				method.toUpperCase() === "POST")
		) {
			method = "GET";
			body = undefined;
			headers.delete("content-type");
			headers.delete("content-length");
		}
		if (target.origin !== origin) {
			if (body !== undefined && body !== null) {
				throw new UnsafeUrlError(
					"Refusing to forward a request body across a cross-origin redirect",
				);
			}
			headers.delete("authorization");
			for (const name of secretHeaders) headers.delete(name);
			tls = stripClientTlsCredentials(tls);
		}
	}
}
