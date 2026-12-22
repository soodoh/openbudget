import { z } from "zod";
import { bearerAuthorization } from "@/lib/bearer-authorization";
import type { BudgetRole } from "@/lib/contracts/common";
import {
	type LedgerDb,
	requireWriteRole,
	ServiceError,
} from "@/lib/services/payee-service";
import {
	type AuthenticatedPersonalAccessToken,
	PersonalAccessTokenService,
} from "@/lib/services/personal-access-token-service";
import {
	type ApiV1BudgetAccess,
	type ApiV1Endpoint,
	ApiV1Error,
} from "./endpoint";

export const API_V1_PREFIX = "/api/v1";

const SERVICE_ERROR_CODES: Record<ServiceError["status"], string> = {
	400: "invalid_request",
	401: "unauthorized",
	403: "forbidden",
	404: "not_found",
	409: "conflict",
	410: "gone",
	413: "payload_too_large",
	415: "unsupported_media_type",
	422: "unprocessable_entity",
	429: "rate_limited",
	503: "service_unavailable",
};

function authenticate(
	db: LedgerDb,
	request: Request,
): AuthenticatedPersonalAccessToken {
	const secret = bearerAuthorization(request);
	const token =
		secret && !/\s/.test(secret)
			? new PersonalAccessTokenService(db).authenticate(secret)
			: null;
	if (!token) {
		throw new ApiV1Error(
			401,
			"unauthorized",
			"A valid Personal Access Token is required",
			{ "WWW-Authenticate": "Bearer" },
		);
	}
	return token;
}

function decodeParam(value: string): string {
	try {
		return decodeURIComponent(value);
	} catch {
		throw new ApiV1Error(400, "invalid_request", "path: malformed encoding");
	}
}

/**
 * The endpoint for this method and path. Where several path templates match,
 * the one with the fewest parameters wins, so `/budgets/{budgetId}/months/current`
 * beats `/budgets/{budgetId}/months/{month}` whatever the registration order.
 */
function route(
	endpoints: readonly ApiV1Endpoint[],
	method: string,
	path: string,
): { endpoint: ApiV1Endpoint; params: Record<string, string> } {
	const matches = endpoints
		.flatMap((endpoint) => {
			const match = endpoint.pattern.exec(path);
			return match ? [{ endpoint, groups: match.groups ?? {} }] : [];
		})
		.sort(
			(a, b) => Object.keys(a.groups).length - Object.keys(b.groups).length,
		);
	if (!matches.length) {
		throw new ApiV1Error(404, "not_found", `No endpoint at ${path}`);
	}
	const match = matches.find(({ endpoint }) => endpoint.method === method);
	if (!match) {
		const allowed = [
			...new Set(matches.map(({ endpoint }) => endpoint.method)),
		];
		throw new ApiV1Error(
			405,
			"method_not_allowed",
			`${method} is not supported here`,
			{ Allow: allowed.join(", ") },
		);
	}
	return {
		endpoint: match.endpoint,
		params: Object.fromEntries(
			Object.entries(match.groups).map(([key, value]) => [
				key,
				decodeParam(value),
			]),
		),
	};
}

function parseInput<T>(schema: z.ZodType<T>, value: unknown, where: string): T {
	const result = schema.safeParse(value);
	if (result.success) return result.data;
	const issue = result.error.issues[0];
	const at = [where, ...issue.path.map(String)].join(".");
	throw new ApiV1Error(400, "invalid_request", `${at}: ${issue.message}`);
}

function queryObject(url: URL): Record<string, string> {
	return Object.fromEntries(url.searchParams.entries());
}

async function readBody(
	endpoint: ApiV1Endpoint,
	request: Request,
): Promise<unknown> {
	if (!endpoint.body) return undefined;
	const text = await request.text();
	if (!text) return parseInput(endpoint.body, undefined, "body");
	let json: unknown;
	try {
		json = JSON.parse(text);
	} catch {
		throw new ApiV1Error(400, "invalid_request", "body: invalid JSON");
	}
	return parseInput(endpoint.body, json, "body");
}

function authorizeWrite(
	endpoint: ApiV1Endpoint,
	token: AuthenticatedPersonalAccessToken,
	role: BudgetRole | null,
): void {
	if (endpoint.access !== "write") return;
	if (token.capability !== "read_write") {
		throw new ApiV1Error(
			403,
			"insufficient_scope",
			"This Personal Access Token is read-only",
		);
	}
	if (role !== null) {
		requireWriteRole(
			role,
			"Your Budget Role can't make changes to this Budget",
			(message) => new ApiV1Error(403, "forbidden", message),
		);
	}
}

async function dispatch(
	db: LedgerDb,
	endpoints: readonly ApiV1Endpoint[],
	request: Request,
	token: AuthenticatedPersonalAccessToken,
): Promise<Response> {
	const url = new URL(request.url);
	const path = url.pathname.slice(API_V1_PREFIX.length) || "/";

	const matched = route(endpoints, request.method, path);
	const endpoint = matched.endpoint;

	const params = parseInput(
		endpoint.params ?? z.object({}),
		matched.params,
		"path",
	) as Record<string, unknown>;
	const loadAccessibleBudgets = () =>
		new PersonalAccessTokenService(db).reachableBudgets(token);

	let budget: ApiV1BudgetAccess | null = null;
	if (endpoint.scope === "budget") {
		const budgetId = String(params.budgetId);
		const access = loadAccessibleBudgets().find(
			(entry) => entry.budgetId === budgetId,
		);
		// Out of scope, not a member (any more) or nonexistent look the same.
		if (!access) throw new ApiV1Error(404, "not_found", "Budget not found");
		budget = { id: budgetId, role: access.role };
	}
	authorizeWrite(endpoint, token, budget?.role ?? null);

	const query = parseInput(
		endpoint.query ?? z.object({}),
		queryObject(url),
		"query",
	);
	const body = await readBody(endpoint, request);

	const result = await endpoint.handler({
		db,
		token,
		params,
		query,
		body,
		budget,
		accessibleBudgets: loadAccessibleBudgets,
	});
	return Response.json(endpoint.response.parse(result), {
		status: endpoint.successStatus,
	});
}

/** A token's rate-limit state for one request. */
export interface ApiV1RateLimit {
	/** `RateLimit-*` (and, when refused, `Retry-After`) headers to send. */
	headers: Record<string, string>;
	refused: boolean;
}

export interface ApiV1RequestOptions {
	/**
	 * Spends one request from the token's allowance. Runs only once the token
	 * has authenticated, so bad credentials never spend a real token's budget.
	 */
	rateLimit?: (token: AuthenticatedPersonalAccessToken) => ApiV1RateLimit;
}

function toResponse(error: unknown): Response {
	if (error instanceof ApiV1Error) return error.toResponse();
	if (error instanceof ServiceError) {
		return new ApiV1Error(
			error.status,
			SERVICE_ERROR_CODES[error.status],
			error.message,
			error.headers,
			error.details,
		).toResponse();
	}
	// A bug or an outage, such as a response that fails its own schema or a
	// database error: answer in the v1 envelope so the caller still gets the
	// rate-limit and CORS headers, and keep the cause out of the body.
	console.error("Unexpected /api/v1 error", error);
	return new ApiV1Error(
		500,
		"internal_error",
		"Something went wrong on the server",
	).toResponse();
}

/**
 * Answers one `/api/v1` request from the registered endpoints: authenticates
 * the bearer **Personal Access Token**, spends its rate limit, routes,
 * validates the request against the endpoint's schemas, enforces Budget scope,
 * capability and the owner's live **Budget Role**, then validates the
 * response. Every response after authentication carries the rate-limit
 * headers, errors included.
 */
export async function handleApiV1Request(
	db: LedgerDb,
	endpoints: readonly ApiV1Endpoint[],
	request: Request,
	options: ApiV1RequestOptions = {},
): Promise<Response> {
	let limitHeaders: Record<string, string> = {};
	let response: Response;
	try {
		const token = authenticate(db, request);
		const limit = options.rateLimit?.(token);
		if (limit) limitHeaders = limit.headers;
		if (limit?.refused) {
			throw new ApiV1Error(
				429,
				"rate_limited",
				"This Personal Access Token has made too many requests; retry after Retry-After seconds",
			);
		}
		response = await dispatch(db, endpoints, request, token);
	} catch (error) {
		response = toResponse(error);
	}
	for (const [name, value] of Object.entries(limitHeaders)) {
		response.headers.set(name, value);
	}
	return response;
}
