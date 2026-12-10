import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { handleApiV1Request } from "@/lib/api-v1/dispatch";
import { API_V1_ENDPOINTS } from "@/lib/api-v1/registry";
import { apiV1Handlers, rateLimitApiV1Token } from "@/server/api-v1";

export const Route = createFileRoute("/api/v1/$")({
	server: {
		handlers: apiV1Handlers((request) =>
			handleApiV1Request(db, API_V1_ENDPOINTS, request, {
				rateLimit: rateLimitApiV1Token,
			}),
		),
	},
});
