/**
 * An HTTPS base URL with no query or fragment, returned without its trailing
 * slash. Whether its host is public is checked on every request (`safeFetch`).
 */
export function normalizeHttpsBaseUrl(raw: string): string | null {
	let parsed: URL;
	try {
		parsed = new URL(raw.trim());
	} catch {
		return null;
	}
	if (
		parsed.protocol !== "https:" ||
		parsed.username ||
		parsed.password ||
		parsed.search ||
		parsed.hash
	) {
		return null;
	}
	return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
}
