import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireInteractiveSession } from "@/lib/auth-middleware";
import { ledgerResponse } from "@/lib/services/payee-service";
import { PersonalAccessTokenService } from "@/lib/services/personal-access-token-service";

const tokens = new PersonalAccessTokenService(db);

// Session-only: a Personal Access Token can never revoke tokens (ADR-0008).
export const Route = createFileRoute(
	"/api/settings/personal-access-tokens/$tokenId",
)({
	server: {
		handlers: {
			DELETE: async ({ request, params: { tokenId } }) => {
				const { user } = await requireInteractiveSession(request);
				return ledgerResponse(() => {
					tokens.revoke(user.id, tokenId);
					return { ok: true };
				});
			},
		},
	},
});
