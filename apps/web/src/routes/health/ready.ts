import { createFileRoute } from "@tanstack/react-router";
import { handleReadinessProbe, isDatabaseReady } from "@/server/health";

export const Route = createFileRoute("/health/ready")({
	server: {
		handlers: {
			GET: ({ request }) =>
				handleReadinessProbe(isDatabaseReady, request.method),
			HEAD: ({ request }) =>
				handleReadinessProbe(isDatabaseReady, request.method),
		},
	},
});
