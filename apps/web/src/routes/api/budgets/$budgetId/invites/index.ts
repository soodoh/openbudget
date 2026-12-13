import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { InviteRole } from "@/lib/contracts/common";
import { InviteService } from "@/lib/services/invite-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const service = new InviteService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/invites/")({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"owner",
					);
					return service.listPending(params.budgetId, access.budgetRole);
				}),
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"owner",
					);
					const body = (await readLedgerJson(request)) as {
						role: InviteRole;
					};
					return service.create(
						params.budgetId,
						access.user.id,
						access.budgetRole,
						body,
					);
				}, 201),
		},
	},
});
