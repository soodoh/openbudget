import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireSession } from "@/lib/auth-middleware";
import {
	createAvatarService,
	DEFAULT_AVATAR_LIMITS,
} from "@/lib/services/avatar-service";
import { ledgerResponse, ServiceError } from "@/lib/services/payee-service";
import { getConfig } from "@/server/config";

/** Uploads the signed-in user's avatar image as the raw request body. */
export const Route = createFileRoute("/api/settings/avatar/image")({
	server: {
		handlers: {
			PUT: ({ request }) =>
				ledgerResponse(async () => {
					const { user } = await requireSession(request);
					const { maxBytes } = DEFAULT_AVATAR_LIMITS;
					const declared = Number(request.headers.get("content-length"));
					if (Number.isFinite(declared) && declared > maxBytes)
						throw new ServiceError(413, "The avatar image is too large.", {
							maxBytes,
						});
					const bytes = new Uint8Array(await request.arrayBuffer());
					await createAvatarService(db, getConfig()).uploadImage(
						user.id,
						bytes,
					);
					return { ok: true };
				}),
		},
	},
});
