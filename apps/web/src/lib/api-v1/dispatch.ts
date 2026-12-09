import { eq } from "drizzle-orm";
import { z } from "zod";
import { budgetMember } from "@/db/schema";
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
import { type ApiV1Endpoint, ApiV1Error } from "./endpoint";

export const API_V1_PREFIX = "/api/v1";

const SERVICE_ERROR_CODES: Record<ServiceError["status"], string> = {
	400: "invalid_request",
	401: "unauthorized",
	403: "forbidden",
	404: "not_found",
	409: "conflict",
	413: "payload_too_large",
	422: "unprocessable_entity",
	429: "rate_limited",
	503: "service_unavailable",
};

/**
 * Every Budget the token can reach right now: its scope intersected with the
 * owner's current memberships, each with the owner's live **Budget Role**.
 * Read on every request, so removing a member takes effect immediately.
 */
export function accessibleBudgets(
	db: LedgerDb,
	token: AuthenticatedPersonalAccessToken,
): Array<{ budgetId: string; role: BudgetRole }> {
	const memberships = db
		.select({ budgetId: budgetMember.budgetId, role: budgetMember.role })
		.from(budgetMember)
		.where(eq(budgetMember.userId, token.userId))
		.all()
		.map(({ budgetId, role }) => ({ budgetId, role: role as BudgetRole }));
	if (token.scopeMode === "all_budgets") return memberships;
	const scoped = new Set(token.budgetIds);
	return memberships.filter(({ budgetId }) => scoped.has(budgetId));
}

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

function pathPattern(path: string): RegExp {
	const source = path
		.split(/(\{[^}]+\})/)
		.map((part) =>
			/^\{[^}]+\}$/.test(part)
				? `(?<${part.slice(1, -1)}>[^/]+)`
				: part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
		)
		.join("");
	return new RegExp(`^${source}/?$`);
}

function matchPath(
	endpoints: readonly ApiV1Endpoint[],
	path: string,
): { endpoints: ApiV1Endpoint[]; params: Record<string, string> } | null {
	for (const endpoint of endpoints) {
		const match = pathPattern(endpoint.path).exec(path);
		if (!match) continue;
		return {
			endpoints: endpoints.filter(({ path: other }) => other === endpoint.path),
			params: Object.fromEntries(
				Object.entries(match.groups ?? {}).map(([key, value]) => [
					key,
					decodeURIComponent(value),
				]),
			),
		};
	}
	return null;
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

async function run(
	db: LedgerDb,
	endpoints: readonly ApiV1Endpoint[],
	request: Request,
): Promise<Response> {
	const url = new URL(request.url);
	const path = url.pathname.slice(API_V1_PREFIX.length) || "/";
	const token = authenticate(db, request);

	const matched = matchPath(endpoints, path);
	if (!matched) {
		throw new ApiV1Error(404, "not_found", `No endpoint at ${path}`);
	}
	const endpoint = matched.endpoints.find(
		({ method }) => method === request.method,
	);
	if (!endpoint) {
		throw new ApiV1Error(
			405,
			"method_not_allowed",
			`${request.method} is not supported here`,
			{ Allow: matched.endpoints.map(({ method }) => method).join(", ") },
		);
	}

	const params = parseInput(
		endpoint.params ?? z.object({}),
		matched.params,
		"path",
	) as Record<string, unknown>;
	const reachable = () => accessibleBudgets(db, token);

	let budget: { id: string; role: BudgetRole } | null = null;
	if (endpoint.scope === "budget") {
		const budgetId = String(params.budgetId);
		const access = reachable().find((entry) => entry.budgetId === budgetId);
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
		accessibleBudgets: reachable,
	});
	return Response.json(endpoint.response.parse(result), {
		status: endpoint.successStatus,
	});
}

/**
 * Answers one `/api/v1` request from the registered endpoints: authenticates
 * the bearer **Personal Access Token**, routes, validates the request against
 * the endpoint's schemas, enforces Budget scope, capability and the owner's
 * live **Budget Role**, then validates the response.
 */
export async function handleApiV1Request(
	db: LedgerDb,
	endpoints: readonly ApiV1Endpoint[],
	request: Request,
): Promise<Response> {
	try {
		return await run(db, endpoints, request);
	} catch (error) {
		if (error instanceof ApiV1Error) return error.toResponse();
		if (error instanceof ServiceError) {
			return new ApiV1Error(
				error.status,
				SERVICE_ERROR_CODES[error.status],
				error.message,
				error.headers,
			).toResponse();
		}
		throw error;
	}
}
