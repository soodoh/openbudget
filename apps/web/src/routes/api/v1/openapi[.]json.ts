import { createFileRoute } from "@tanstack/react-router";
import { buildOpenApiDocument } from "@/lib/api-v1/openapi";
import { API_V1_ENDPOINTS } from "@/lib/api-v1/registry";

let document: ReturnType<typeof buildOpenApiDocument> | undefined;

export const Route = createFileRoute("/api/v1/openapi.json")({
	server: {
		handlers: {
			GET: () => {
				document ??= buildOpenApiDocument(API_V1_ENDPOINTS);
				return Response.json(document);
			},
		},
	},
});
