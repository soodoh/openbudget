import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireInteractiveSession } from "@/lib/auth-middleware";
import { ledgerResponse } from "@/lib/services/payee-service";
import { PersonalAccessTokenService } from "@/lib/services/personal-access-token-service";

const tokens = new PersonalAccessTokenService(db);

// Session-only: a Personal Access Token can never list or mint tokens (ADR-0008).
export const Route = createFileRoute("/api/settings/personal-access-tokens/")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const { user } = await requireInteractiveSession(request);
				return Response.json(tokens.list(user.id));
			},
			POST: async ({ request }) => {
				const { user } = await requireInteractiveSession(request);
				const body = await request.json().catch(() => null);
				return ledgerResponse(() => tokens.create(user.id, body), 201);
			},
		},
	},
});
