/**
 * The shared HTTP edge of `/api/v1`: CORS for allowlisted origins and the
 * per-token rate limit. Internal session routes never go through here, so they
 * get none of it.
 */
import type { ApiV1RateLimit } from "@/lib/api-v1/dispatch";
import type { AuthenticatedPersonalAccessToken } from "@/lib/services/personal-access-token-service";
import { getConfig } from "./config";
import { SlidingWindowLimiter } from "./sliding-window-limiter";

type RequestHandler = (request: Request) => Promise<Response>;
type RouteContext = { request: Request };

const HTTP_METHODS = ["GET", "POST", "PATCH", "PUT", "DELETE"] as const;
type HttpMethod = (typeof HTTP_METHODS)[number];

type ServerHandlers = Record<
	HttpMethod | "OPTIONS",
	(context: RouteContext) => Promise<Response>
>;

const PREFLIGHT_MAX_AGE_SECONDS = "600";
const EXPOSED_HEADERS =
	"RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, Retry-After";

const limiter = new SlidingWindowLimiter();

/** The request's `Origin` when the instance allowlists it; otherwise null. */
function allowedOrigin(request: Request): string | null {
	const origin = request.headers.get("origin");
	if (!origin) return null;
	return getConfig().apiCorsOrigins.includes(origin) ? origin : null;
}

function withHeaders(
	response: Response,
	headers: Record<string, string>,
	vary: boolean,
): Response {
	const merged = new Headers(response.headers);
	for (const [name, value] of Object.entries(headers)) merged.set(name, value);
	if (vary) merged.append("Vary", "Origin");
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers: merged,
	});
}

/**
 * Spends one request from the token's allowance under the instance's
 * `OPENBUDGET_API_RATE_LIMIT_PER_MIN` sliding window. A limit of 0 never
 * refuses and sends no headers.
 */
export function rateLimitApiV1Token(
	token: AuthenticatedPersonalAccessToken,
): ApiV1RateLimit {
	const limit = getConfig().apiRateLimitPerMin;
	if (limit === 0) return { headers: {}, refused: false };
	const result = limiter.take(token.tokenId, limit, Date.now());
	const headers: Record<string, string> = {
		"RateLimit-Limit": String(result.limit),
		"RateLimit-Remaining": String(result.remaining),
		"RateLimit-Reset": String(result.resetSeconds),
	};
	if (!result.allowed) headers["Retry-After"] = String(result.resetSeconds);
	return { headers, refused: !result.allowed };
}

async function withCors(
	handle: RequestHandler,
	request: Request,
): Promise<Response> {
	const response = await handle(request);
	const origin = allowedOrigin(request);
	const headers: Record<string, string> = {};
	if (origin) {
		headers["Access-Control-Allow-Origin"] = origin;
		// Only name the rate-limit headers when the limiter sends them.
		if (response.headers.has("RateLimit-Limit")) {
			headers["Access-Control-Expose-Headers"] = EXPOSED_HEADERS;
		}
	}
	return withHeaders(response, headers, getConfig().apiCorsOrigins.length > 0);
}

function preflight({ request }: RouteContext): Response {
	const origin = allowedOrigin(request);
	const response = new Response(null, { status: 204 });
	return withHeaders(
		response,
		origin
			? {
					"Access-Control-Allow-Origin": origin,
					"Access-Control-Allow-Methods": [...HTTP_METHODS, "OPTIONS"].join(
						", ",
					),
					"Access-Control-Allow-Headers": "Authorization, Content-Type",
					"Access-Control-Max-Age": PREFLIGHT_MAX_AGE_SECONDS,
				}
			: {},
		getConfig().apiCorsOrigins.length > 0,
	);
}

/**
 * The server handlers of the `/api/v1` route: every HTTP method goes to
 * `handle`, plus an unauthenticated `OPTIONS` preflight. Every response,
 * errors included, carries CORS headers for an allowlisted `Origin`.
 */
export function apiV1Handlers(handle: RequestHandler): ServerHandlers {
	const routes = {
		OPTIONS: async (context: RouteContext) => preflight(context),
	} as ServerHandlers;
	for (const method of HTTP_METHODS) {
		routes[method] = ({ request }) => withCors(handle, request);
	}
	return routes;
}
