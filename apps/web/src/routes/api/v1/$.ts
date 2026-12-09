import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { handleApiV1Request } from "@/lib/api-v1/dispatch";
import { API_V1_ENDPOINTS } from "@/lib/api-v1/registry";

const handle = ({ request }: { request: Request }) =>
	handleApiV1Request(db, API_V1_ENDPOINTS, request);

export const Route = createFileRoute("/api/v1/$")({
	server: {
		handlers: {
			GET: handle,
			POST: handle,
			PATCH: handle,
			PUT: handle,
			DELETE: handle,
		},
	},
});
