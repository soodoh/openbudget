import { vi } from "vitest";
import type { LookupFn } from "@/lib/net/ssrf";

export const publicLookup: LookupFn = async () => [
	{ address: "93.184.215.14", family: 4 },
];

export interface FakeRequest {
	url: URL;
	headers: Headers;
}

type Respond = (request: FakeRequest) => Response | Promise<Response>;

/** `safeFetch` connects to a checked address, so read the real host from `Host`. */
function toRequest(pinnedUrl: string, init: RequestInit): FakeRequest {
	const url = new URL(pinnedUrl);
	const headers = new Headers(init.headers);
	url.host = headers.get("host") ?? url.host;
	return { url, headers };
}

/** A fake internet for `SafeFetchDeps`, recording every request it gets. */
export function fakeInternet(respond: Respond) {
	const requests: FakeRequest[] = [];
	const fetch = vi.fn(async (pinnedUrl: string, init: RequestInit) => {
		const request = toRequest(pinnedUrl, init);
		requests.push(request);
		return respond(request);
	});
	return { requests, deps: { fetch, lookup: publicLookup } };
}

/** Tiingo's latest EOD answer: a list with one daily bar. */
export function tiingoBar(close: number, date = "2026-06-12") {
	return Response.json([
		{
			date: `${date}T00:00:00.000Z`,
			close,
			high: close,
			low: close,
			open: close,
			volume: 1_000,
			adjClose: close,
			divCash: 0,
			splitFactor: 1,
		},
	]);
}

export function tiingoNotFound() {
	return Response.json({ detail: "Not found." }, { status: 404 });
}

export function twelveDataEod(
	symbol: string,
	close: string,
	currency = "USD",
	datetime = "2026-06-12",
) {
	return {
		symbol,
		exchange: "NASDAQ",
		mic_code: "XNGS",
		currency,
		datetime,
		close,
	};
}

export function coinGeckoCoin(symbol: string, current_price: number | null) {
	return {
		id: `${symbol}-coin`,
		symbol,
		name: symbol,
		current_price,
		last_updated: "2026-06-15T11:58:00.000Z",
	};
}
