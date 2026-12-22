import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireSession } from "@/lib/auth-middleware";
import { createAvatarService } from "@/lib/services/avatar-service";
import { ledgerResponse } from "@/lib/services/payee-service";
import { getConfig } from "@/server/config";

/** A member's avatar image, for themselves and anyone who shares a Budget with them. */
export const Route = createFileRoute("/api/users/$userId/avatar")({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					const session = await requireSession(request);
					const { file, mimeType } = await createAvatarService(
						db,
						getConfig(),
					).openImage(session.user.id, params.userId);
					return new Response(file.body, {
						headers: {
							"Content-Type": mimeType,
							"Content-Length": String(file.sizeBytes),
							"X-Content-Type-Options": "nosniff",
							// The image can change; never serve a stale one from a cache.
							"Cache-Control": "private, no-cache",
							"Content-Security-Policy": "default-src 'none'; sandbox",
						},
					});
				}),
		},
	},
});
