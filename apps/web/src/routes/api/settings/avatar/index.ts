import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireSession } from "@/lib/auth-middleware";
import {
	type AvatarAppearanceInput,
	createAvatarService,
} from "@/lib/services/avatar-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";
import { getConfig } from "@/server/config";

/** Sets how the signed-in user's Member Avatar looks: initials, an emoji, or the uploaded image. */
export const Route = createFileRoute("/api/settings/avatar/")({
	server: {
		handlers: {
			GET: ({ request }) =>
				ledgerResponse(async () => {
					const { user } = await requireSession(request);
					return createAvatarService(db, getConfig()).getProfile(user.id);
				}),
			PUT: ({ request }) =>
				ledgerResponse(async () => {
					const { user } = await requireSession(request);
					const input = (await readLedgerJson(
						request,
					)) as AvatarAppearanceInput;
					await createAvatarService(db, getConfig()).setAppearance(
						user.id,
						input,
					);
					return { ok: true };
				}),
		},
	},
});
