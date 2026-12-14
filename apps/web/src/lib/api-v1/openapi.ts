import { z } from "zod";
import { apiV1Components } from "./components";
import { type ApiV1Endpoint, apiV1ErrorSchema } from "./endpoint";

type JsonSchema = Record<string, unknown>;

const COMPONENT_REF = "#/components/schemas/";
/** Registry ids for endpoint response schemas, inlined into their operation. */
const INLINE_PREFIX = "__inline_";

export function withoutSchemaHeader({
	$schema,
	$id,
	...schema
}: JsonSchema): JsonSchema {
	return schema;
}

function inputSchema(schema: z.ZodType): JsonSchema {
	return withoutSchemaHeader(
		z.toJSONSchema(schema, { io: "input", unrepresentable: "throw" }),
	);
}

function acceptsUndefined(schema: z.ZodType): boolean {
	return schema.safeParse(undefined).success;
}

/**
 * Converts every response schema at once, so a schema registered with
 * `apiV1Component` becomes a `$ref` wherever it appears.
 */
function responseSchemas(endpoints: readonly ApiV1Endpoint[]) {
	const registry = z.registry<{ id: string }>();
	const idOf = new Map<z.ZodType, string>();
	// Endpoint modules register their components on import; the error envelope
	// is listed explicitly because every operation references it.
	for (const [id, schema] of [
		["Error", apiV1ErrorSchema] as const,
		...apiV1Components(),
	]) {
		registry.add(schema, { id });
		idOf.set(schema, id);
	}
	for (const { response, operationId } of endpoints) {
		if (idOf.has(response)) continue;
		const id = `${INLINE_PREFIX}${operationId}`;
		registry.add(response, { id });
		idOf.set(response, id);
	}
	const { schemas } = z.toJSONSchema(registry, {
		io: "output",
		unrepresentable: "throw",
		uri: (id) => `${COMPONENT_REF}${id}`,
	});
	const components: Record<string, JsonSchema> = {};
	const inline = new Map<string, JsonSchema>();
	for (const [id, schema] of Object.entries(schemas)) {
		if (id.startsWith(INLINE_PREFIX))
			inline.set(id, withoutSchemaHeader(schema));
		else components[id] = withoutSchemaHeader(schema);
	}
	const responseOf = (endpoint: ApiV1Endpoint): JsonSchema => {
		const id = idOf.get(endpoint.response) ?? "";
		return inline.get(id) ?? { $ref: `${COMPONENT_REF}${id}` };
	};
	return { components, responseOf };
}

function parameters(endpoint: ApiV1Endpoint) {
	const list: JsonSchema[] = [];
	for (const [name, field] of Object.entries(endpoint.params?.shape ?? {})) {
		list.push({
			name,
			in: "path",
			required: true,
			schema: inputSchema(field as z.ZodType),
		});
	}
	for (const [name, field] of Object.entries(endpoint.query?.shape ?? {})) {
		list.push({
			name,
			in: "query",
			required: !acceptsUndefined(field as z.ZodType),
			schema: inputSchema(field as z.ZodType),
		});
	}
	return list;
}

function errorResponse(description: string) {
	return {
		description,
		content: {
			"application/json": { schema: { $ref: `${COMPONENT_REF}Error` } },
		},
	};
}

function accessNote(endpoint: ApiV1Endpoint): string {
	if (endpoint.access === "write") {
		return endpoint.scope === "budget"
			? "Requires a `read_write` token whose owner is currently an Editor or Owner of the Budget."
			: "Requires a `read_write` token.";
	}
	return endpoint.scope === "budget"
		? "Requires a token scoped to the Budget whose owner is currently a member of it."
		: "Any token can call this.";
}

function operation(
	endpoint: ApiV1Endpoint,
	responseSchema: JsonSchema,
): JsonSchema {
	const responses: Record<string, unknown> = {
		[endpoint.successStatus]: {
			description: endpoint.successStatus === 201 ? "Created" : "OK",
			content: { "application/json": { schema: responseSchema } },
		},
	};
	const params = parameters(endpoint);
	if (params.length || endpoint.body) {
		responses[400] = errorResponse("The request doesn't match this schema");
	}
	responses[401] = errorResponse(
		"Missing, unknown, expired or revoked Personal Access Token",
	);
	if (endpoint.access === "write") {
		responses[403] = errorResponse(
			"The token is read-only, or its owner's Budget Role can't make changes",
		);
	}
	if (endpoint.scope === "budget") {
		responses[404] = errorResponse(
			"The Budget doesn't exist, is outside the token's scope, or its owner is no longer a member",
		);
	}
	for (const [status, description] of Object.entries(endpoint.errors ?? {})) {
		responses[status] ??= errorResponse(description);
	}
	responses[429] = errorResponse(
		"The token is over the instance's rate limit; retry after `Retry-After` seconds",
	);
	return {
		operationId: endpoint.operationId,
		summary: endpoint.summary,
		description: [endpoint.description, accessNote(endpoint)]
			.filter(Boolean)
			.join("\n\n"),
		tags: [endpoint.tag],
		...(params.length ? { parameters: params } : {}),
		...(endpoint.body
			? {
					requestBody: {
						required: !acceptsUndefined(endpoint.body),
						content: {
							"application/json": { schema: inputSchema(endpoint.body) },
						},
					},
				}
			: {}),
		responses,
	};
}

/**
 * The OpenAPI 3.1 document for `endpoints`, generated from their Zod schemas.
 * Served at `/api/v1/openapi.json`.
 */
export function buildOpenApiDocument(
	endpoints: readonly ApiV1Endpoint[],
): JsonSchema {
	const seen = new Set<string>();
	for (const { method, path, operationId } of endpoints) {
		for (const key of [`${method} ${path}`, operationId]) {
			if (seen.has(key)) throw new Error(`Duplicate /api/v1 endpoint: ${key}`);
			seen.add(key);
		}
	}

	const { components, responseOf } = responseSchemas(endpoints);
	const paths: Record<string, Record<string, JsonSchema>> = {};
	for (const endpoint of endpoints) {
		paths[endpoint.path] ??= {};
		paths[endpoint.path][endpoint.method.toLowerCase()] = operation(
			endpoint,
			responseOf(endpoint),
		);
	}

	return {
		openapi: "3.1.0",
		info: {
			title: "OpenBudget API",
			version: "1",
			description: [
				"The versioned Public REST API of an OpenBudget instance.",
				"Authenticate with `Authorization: Bearer ob_pat_…`, using a Personal Access Token created under Account Settings → Personal Access Tokens. A token reaches only the Budgets it is scoped to, and never more than its owner's current Budget Role allows.",
				"Amounts are integers in the currency's minor units (cents for USD, yen for JPY), never milliunits; responses carrying amounts include `currency` and `minor_unit_exponent`.",
			].join("\n\n"),
		},
		servers: [{ url: "/api/v1" }],
		security: [{ bearerAuth: [] }],
		tags: [...new Set(endpoints.map(({ tag }) => tag))].map((name) => ({
			name,
		})),
		paths,
		components: {
			securitySchemes: {
				bearerAuth: {
					type: "http",
					scheme: "bearer",
					description: "A Personal Access Token (`ob_pat_…`)",
				},
			},
			schemas: components,
		},
	};
}
