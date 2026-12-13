import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireSession } from "@/lib/auth-middleware";
import { InviteService } from "@/lib/services/invite-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const service = new InviteService(db);

/**
 * Redeems a Shareable Invite Link for the signed-in user. The login and
 * registration pages call it after signing in, so a new user joins directly.
 */
export const Route = createFileRoute("/api/invites/redeem")({
	server: {
		handlers: {
			POST: ({ request }) =>
				ledgerResponse(async () => {
					const session = await requireSession(request);
					const body = (await readLedgerJson(request)) as { token?: unknown };
					return service.redeem(String(body?.token ?? ""), session.user.id);
				}),
		},
	},
});
