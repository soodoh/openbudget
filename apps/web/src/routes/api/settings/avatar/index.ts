import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireSession } from "@/lib/auth-middleware";
import { avatarAppearanceInput } from "@/lib/contracts/budget";
import { createAvatarService } from "@/lib/services/avatar-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";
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
					const input = ledgerInput(
						avatarAppearanceInput,
						await readLedgerJson(request),
					);
					await createAvatarService(db, getConfig()).setAppearance(
						user.id,
						input,
					);
					return { ok: true };
				}),
		},
	},
});
