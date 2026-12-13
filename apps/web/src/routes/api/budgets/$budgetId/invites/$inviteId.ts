import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { InviteService } from "@/lib/services/invite-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const service = new InviteService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/invites/$inviteId",
)({
	server: {
		handlers: {
			DELETE: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"owner",
					);
					service.revoke(params.budgetId, params.inviteId, access.budgetRole);
					return { ok: true };
				}),
		},
	},
});
