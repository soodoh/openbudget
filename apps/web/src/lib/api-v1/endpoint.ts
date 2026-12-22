import { z } from "zod";
import type { BudgetRole } from "@/lib/contracts/common";
import type { LedgerDb, ServiceError } from "@/lib/services/payee-service";
import type {
	AuthenticatedPersonalAccessToken,
	ReachableBudget,
} from "@/lib/services/personal-access-token-service";
import { apiV1Component } from "./components";

/**
 * Whether an endpoint only reads or also writes. `read` tokens, and token
 * owners whose live **Budget Role** is `Viewer`, can never call `write` ones.
 */
export type ApiV1Access = "read" | "write";

export const API_V1_METHODS = [
	"GET",
	"POST",
	"PATCH",
	"PUT",
	"DELETE",
] as const;

export type ApiV1Method = (typeof API_V1_METHODS)[number];

/** Descriptions of error responses, by HTTP status. */
export type ApiV1ErrorResponses = Partial<
	Record<400 | 403 | 404 | 409 | 410 | 422, string>
>;

/** The Budget a Budget-scoped request reached, as checked on this request. */
export interface ApiV1BudgetAccess {
	id: string;
	/** The token owner's live **Budget Role** in this Budget. */
	role: BudgetRole;
}

export interface ApiV1Context<Params, Query, Body, Budget> {
	db: LedgerDb;
	token: AuthenticatedPersonalAccessToken;
	params: Params;
	query: Query;
	body: Body;
	/** Set on Budget-scoped endpoints; `null` on user-scoped ones. */
	budget: Budget;
	/**
	 * Every Budget this token can reach right now: its scope intersected with
	 * the owner's current memberships, with live roles.
	 */
	accessibleBudgets(): ReachableBudget[];
}

type ZodObjectAny = z.ZodObject<z.ZodRawShape>;

interface EndpointFields<
	Params extends ZodObjectAny,
	Query extends ZodObjectAny,
	Body extends z.ZodType,
	Response extends z.ZodType,
> {
	method: ApiV1Method;
	/** OpenAPI path below `/api/v1`, with `{param}` placeholders. */
	path: string;
	operationId: string;
	summary: string;
	description?: string;
	tag: string;
	access: ApiV1Access;
	params?: Params;
	query?: Query;
	body?: Body;
	/** The whole JSON response body. Output is parsed through it. */
	response: Response;
	/** Defaults to `200`. */
	successStatus?: 200 | 201;
	/**
	 * Error responses the handler itself can return, by status, beyond those
	 * the guards add, so the OpenAPI document lists them.
	 */
	errors?: ApiV1ErrorResponses;
}

type Handler<
	Params extends ZodObjectAny,
	Query extends ZodObjectAny,
	Body extends z.ZodType,
	Response extends z.ZodType,
	Budget,
> = (
	context: ApiV1Context<
		z.output<Params>,
		z.output<Query>,
		z.output<Body>,
		Budget
	>,
) => z.input<Response> | Promise<z.input<Response>>;

/**
 * One `/api/v1` operation. Register it in `API_V1_ENDPOINTS` and it is routed,
 * guarded and listed in `/api/v1/openapi.json`.
 */
export interface ApiV1Endpoint {
	method: ApiV1Method;
	path: string;
	operationId: string;
	summary: string;
	description?: string;
	tag: string;
	access: ApiV1Access;
	/** `budget` endpoints have a `{budgetId}` path parameter. */
	scope: "user" | "budget";
	params?: ZodObjectAny;
	query?: ZodObjectAny;
	body?: z.ZodType;
	response: z.ZodType;
	successStatus: 200 | 201;
	errors?: ApiV1ErrorResponses;
	/** Matches a path below `/api/v1`, capturing each `{param}` by name. */
	pattern: RegExp;
	handler: (
		context: ApiV1Context<unknown, unknown, unknown, unknown>,
	) => unknown;
}

/** The `{param}` names in a path, and a pattern capturing each by name. */
function parsePath(path: string): { names: string[]; pattern: RegExp } {
	const names: string[] = [];
	const source = path
		.split(/\{([^}]+)\}/)
		.map((part, index) => {
			if (index % 2 === 0) return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
			names.push(part);
			return `(?<${part}>[^/]+)`;
		})
		.join("");
	return { names, pattern: new RegExp(`^${source}/?$`) };
}

function defineEndpoint(
	scope: ApiV1Endpoint["scope"],
	fields: EndpointFields<ZodObjectAny, ZodObjectAny, z.ZodType, z.ZodType>,
	handler: ApiV1Endpoint["handler"],
): ApiV1Endpoint {
	const declared = Object.keys(fields.params?.shape ?? {}).sort();
	const { names, pattern } = parsePath(fields.path);
	const inPath = [...names].sort();
	if (declared.join() !== inPath.join()) {
		throw new Error(
			`${fields.operationId}: params schema must declare exactly the path parameters ${inPath.join(", ") || "(none)"}`,
		);
	}
	if (fields.method !== "GET" && fields.access !== "write") {
		throw new Error(
			`${fields.operationId}: ${fields.method} endpoints change data, so they must declare access: "write"`,
		);
	}
	if (scope === "budget" && !fields.path.startsWith("/budgets/{budgetId}")) {
		throw new Error(
			`${fields.operationId}: Budget-scoped paths start with /budgets/{budgetId}`,
		);
	}
	return {
		...fields,
		scope,
		successStatus: fields.successStatus ?? 200,
		pattern,
		handler,
	};
}

const budgetIdParams = z.object({ budgetId: z.string().min(1) });

/** An endpoint that needs only an authenticated token, such as `GET /user`. */
export function defineUserEndpoint<
	Query extends ZodObjectAny = z.ZodObject<Record<never, never>>,
	Body extends z.ZodType = z.ZodUndefined,
	Response extends z.ZodType = z.ZodType,
>(
	fields: EndpointFields<
		z.ZodObject<Record<never, never>>,
		Query,
		Body,
		Response
	> & { params?: never },
	handler: Handler<
		z.ZodObject<Record<never, never>>,
		Query,
		Body,
		Response,
		null
	>,
): ApiV1Endpoint {
	return defineEndpoint(
		"user",
		fields as EndpointFields<ZodObjectAny, ZodObjectAny, z.ZodType, z.ZodType>,
		handler as ApiV1Endpoint["handler"],
	);
}

/**
 * An endpoint under `/budgets/{budgetId}`. Before `handler` runs, the request
 * is refused unless the Budget is in the token's scope and the owner is a
 * member right now; `write` endpoints also need a `read_write` token and a
 * live role of `Editor` or `Owner`.
 */
export function defineBudgetEndpoint<
	Params extends ZodObjectAny = typeof budgetIdParams,
	Query extends ZodObjectAny = z.ZodObject<Record<never, never>>,
	Body extends z.ZodType = z.ZodUndefined,
	Response extends z.ZodType = z.ZodType,
>(
	fields: EndpointFields<Params, Query, Body, Response>,
	handler: Handler<Params, Query, Body, Response, ApiV1BudgetAccess>,
): ApiV1Endpoint {
	return defineEndpoint(
		"budget",
		{
			...(fields as EndpointFields<
				ZodObjectAny,
				ZodObjectAny,
				z.ZodType,
				z.ZodType
			>),
			params: fields.params ?? budgetIdParams,
		},
		handler as ApiV1Endpoint["handler"],
	);
}

/**
 * The `.refine` arguments every PATCH body takes, so a request changing nothing
 * answers 400. Unknown keys are stripped before it runs, so they don't count;
 * neither do `controls`, the fields that only steer how a change is made.
 */
export function changesSomething(...controls: string[]) {
	return [
		(body: object) => Object.keys(body).some((key) => !controls.includes(key)),
		{ message: "send at least one field to change" },
	] as const;
}

/** Wraps a payload schema in the `{ data }` envelope v1 responses use. */
export function dataEnvelope<T extends z.ZodType>(data: T) {
	return z.object({ data });
}

export const apiV1ErrorSchema = apiV1Component(
	"Error",
	z.object({
		error: z
			.object({
				code: z.string().describe("Stable, machine-readable error code"),
				message: z.string().describe("Human-readable explanation"),
			})
			.catchall(z.unknown())
			.describe(
				"Some errors add fields that explain them, beside `code` and `message`",
			),
	}),
);

/** The v1 error `code` answering a service refusal with this status. */
export const SERVICE_ERROR_CODES: Record<ServiceError["status"], string> = {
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

/**
 * Thrown by endpoint handlers (and the guards) to answer with a v1 error.
 * `details` are extra fields inside `error`, beside `code` and `message`.
 */
export class ApiV1Error extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string,
		readonly headers?: Record<string, string>,
		readonly details?: Record<string, unknown>,
	) {
		super(message);
		this.name = "ApiV1Error";
	}

	toResponse(): Response {
		return Response.json(
			{ error: { ...this.details, code: this.code, message: this.message } },
			{ status: this.status, headers: this.headers },
		);
	}
}
