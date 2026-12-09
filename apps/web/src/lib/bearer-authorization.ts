/**
 * What follows `Bearer` in the request's Authorization header (possibly empty
 * or malformed), or `null` when the request doesn't use the Bearer scheme.
 */
export function bearerAuthorization(request: Request): string | null {
	const match = /^Bearer(?:\s+(.*))?$/i.exec(
		request.headers.get("authorization")?.trim() ?? "",
	);
	return match ? (match[1] ?? "") : null;
}
