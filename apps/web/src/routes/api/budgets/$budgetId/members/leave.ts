import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { MemberService } from "@/lib/services/member-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const service = new MemberService(db);

/** Leave Budget: any member, except the sole Owner. */
export const Route = createFileRoute("/api/budgets/$budgetId/members/leave")({
	server: {
		handlers: {
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"viewer",
					);
					service.leave(params.budgetId, access.user.id);
					return { ok: true };
				}),
		},
	},
});
