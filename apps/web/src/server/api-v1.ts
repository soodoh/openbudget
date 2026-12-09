/**
 * The shared edge of every `/api/v1` route: CORS for allowlisted origins,
 * Personal Access Token authentication, and the per-token rate limit. Internal
 * session routes never go through here, so they get none of it.
 */
import { requirePersonalAccessToken } from "@/lib/auth-middleware";
import type { AuthenticatedPersonalAccessToken } from "@/lib/services/personal-access-token-service";
import { getConfig } from "./config";
import { SlidingWindowLimiter } from "./sliding-window-limiter";

export interface ApiV1Context {
	request: Request;
	params: Record<string, string>;
	token: AuthenticatedPersonalAccessToken;
}

type ApiV1Handler = (context: ApiV1Context) => Response | Promise<Response>;
type RouteContext = Pick<ApiV1Context, "request" | "params">;

const HTTP_METHODS = ["GET", "POST", "PATCH", "PUT", "DELETE"] as const;
type HttpMethod = (typeof HTTP_METHODS)[number];

type ServerHandlers = Partial<
	Record<HttpMethod | "OPTIONS", (context: RouteContext) => Promise<Response>>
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

function rateLimit(token: AuthenticatedPersonalAccessToken): {
	headers: Record<string, string>;
	refused: boolean;
} {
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

async function handle(
	handler: ApiV1Handler,
	{ request, params }: RouteContext,
): Promise<Response> {
	let response: Response;
	let headers: Record<string, string> = {};
	try {
		const token = requirePersonalAccessToken(request);
		const limited = rateLimit(token);
		headers = limited.headers;
		response = limited.refused
			? Response.json({ error: "Too Many Requests" }, { status: 429 })
			: await handler({ request, params, token });
	} catch (thrown) {
		if (!(thrown instanceof Response)) throw thrown;
		response = thrown;
	}
	const origin = allowedOrigin(request);
	if (origin) {
		headers = { ...headers, "Access-Control-Allow-Origin": origin };
		// Only name the rate-limit headers when the limiter sends them.
		if (headers["RateLimit-Limit"]) {
			headers["Access-Control-Expose-Headers"] = EXPOSED_HEADERS;
		}
	}
	return withHeaders(response, headers, getConfig().apiCorsOrigins.length > 0);
}

function preflight(
	methods: readonly HttpMethod[],
	{ request }: RouteContext,
): Response {
	const origin = allowedOrigin(request);
	const response = new Response(null, { status: 204 });
	return withHeaders(
		response,
		origin
			? {
					"Access-Control-Allow-Origin": origin,
					"Access-Control-Allow-Methods": [...methods, "OPTIONS"].join(", "),
					"Access-Control-Allow-Headers": "Authorization, Content-Type",
					"Access-Control-Max-Age": PREFLIGHT_MAX_AGE_SECONDS,
				}
			: {},
		getConfig().apiCorsOrigins.length > 0,
	);
}

/**
 * The server handlers of an `/api/v1` route, one per HTTP method given, plus
 * the `OPTIONS` preflight. Each handler runs only for a valid Personal Access
 * Token that is within its rate limit; every response, errors included, carries
 * CORS headers for an allowlisted `Origin` and the token's `RateLimit-*` state.
 */
export function apiV1Handlers(
	handlers: Partial<Record<HttpMethod, ApiV1Handler>>,
): ServerHandlers {
	const methods = HTTP_METHODS.filter((method) => handlers[method]);
	const routes: ServerHandlers = {
		OPTIONS: async (context) => preflight(methods, context),
	};
	for (const method of methods) {
		const handler = handlers[method];
		if (handler) routes[method] = (context) => handle(handler, context);
	}
	return routes;
}
