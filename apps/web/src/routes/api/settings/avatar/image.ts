import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { formatBytes } from "@/lib/attachments/limits";
import { readBoundedBody } from "@/lib/attachments/upload-request";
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
					const bytes = await readBoundedBody(
						request,
						maxBytes,
						() =>
							new ServiceError(
								413,
								`Avatar images can be at most ${formatBytes(maxBytes)}.`,
								{ maxBytes },
							),
					);
					await createAvatarService(db, getConfig()).uploadImage(
						user.id,
						bytes,
					);
					return { ok: true };
				}),
		},
	},
});
