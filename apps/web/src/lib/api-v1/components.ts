import type { z } from "zod";

const components = new Map<string, z.ZodType>();

/**
 * Names a schema shared by several endpoints. Wherever it appears in a
 * registered endpoint, `/api/v1/openapi.json` references
 * `#/components/schemas/<id>` instead of inlining it.
 */
export function apiV1Component<T extends z.ZodType>(id: string, schema: T): T {
	const existing = components.get(id);
	if (existing && existing !== schema) {
		throw new Error(`Duplicate /api/v1 component schema id: ${id}`);
	}
	components.set(id, schema);
	return schema;
}

export function apiV1Components(): ReadonlyMap<string, z.ZodType> {
	return components;
}
